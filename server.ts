import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import type { RawData } from 'ws';
import Stripe from 'stripe';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type {
  AdminAuditCategory,
  AdminAuditEvent,
  AdminOverviewSnapshot,
  AdminSessionSnapshot,
  AdminUserAction,
  BillingItemId,
  ClientToServerMessage,
  HostSourceKind,
  MonitorInfo,
  PeerRole,
  PlanTier,
  RemoteDeviceInfo,
  RemoteFileEntry,
  RemoteFileRoot,
  RemoteProcessInfo,
  ScheduledMachineAction,
  ServerToClientMessage,
  SessionQuotaInfo,
  SessionSummary,
  TelemetrySample,
} from './src/types/protocol.ts';
import {
  AUDIO_PACKET_TYPE,
  FRAME_HEADER_BYTES,
  FRAME_PACKET_TYPE,
  WEBCAM_PACKET_TYPE,
} from './src/types/protocol.ts';
import { NodeHostEngine } from './src/server/nodeHostEngine.ts';
import {
  BILLING_CATALOG,
  FREE_LOCKED_FEATURES,
  StandaloneAccountStore,
  getRelayPlanConfig,
  type StoredUserDoc,
} from './src/server/accountStore.ts';
import {
  getLastMailtrapStatus,
  getMailtrapConfig,
  sendVerificationCodeEmail,
} from './src/server/mailtrap.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface ClientSocketMeta {
  id: string;
  ws: WebSocket;
  sessionId: string | null;
  role: PeerRole | null;
  userId: string | null;
  ipKey: string;
  viewerPin?: string;
}

interface RoomState {
  sessionId: string;
  pin: string;
  host: ClientSocketMeta | null;
  hostUserId: string | null;
  hostLabel: string;
  hostKind: HostSourceKind;
  remoteControlCapable: boolean;
  audioCapable: boolean;
  audioEnabled: boolean;
  audioOnly: boolean;
  monitors: MonitorInfo[];
  activeMonitorIndex: number;
  viewers: Map<string, ClientSocketMeta>;
  framesRelayed: number;
  bytesRelayed: number;
  inputEventsRelayed: number;
  width: number;
  height: number;
  createdAt: number;
  // Plan & Relay metering
  ownerUserId: string | null;
  anonIpKey: string;
  tier: PlanTier;
  lockedFeatures: string[];
  maxFps: number;
  maxViewers: number;
  sessionSecondsUsed: number;
  sessionLimitSec: number | null;
  dailyRemainingBaseSec: number | null;
  packSecondsBase: number;
  packBytesBase: number;
  pendingUsageSec: number;
  pendingUsageBytes: number;
  lastVideoFrameSentAt: number;
  tickCounter: number;
}

const rooms = new Map<string, RoomState>();
const anonIpDailyMap = new Map<string, { day: string; secondsUsed: number }>();

function getAnonDailyRemaining(ipKey: string): number {
  const cfg = getRelayPlanConfig();
  const today = new Date().toISOString().slice(0, 10);
  const existing = anonIpDailyMap.get(ipKey);
  if (!existing || existing.day !== today) {
    anonIpDailyMap.set(ipKey, { day: today, secondsUsed: 0 });
    return cfg.freeDailyLimitSec;
  }
  return Math.max(0, cfg.freeDailyLimitSec - existing.secondsUsed);
}

function addAnonDailyUsage(ipKey: string, deltaSec: number): void {
  if (deltaSec <= 0) return;
  const today = new Date().toISOString().slice(0, 10);
  const existing = anonIpDailyMap.get(ipKey);
  if (!existing || existing.day !== today) {
    anonIpDailyMap.set(ipKey, { day: today, secondsUsed: deltaSec });
  } else {
    existing.secondsUsed += deltaSec;
  }
}

function getClientIp(req: http.IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function sendJson(ws: WebSocket, payload: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function buildRoomQuota(room: RoomState): SessionQuotaInfo {
  const sessionRemainingSec =
    room.sessionLimitSec === null ? null : Math.max(0, room.sessionLimitSec - room.sessionSecondsUsed);
  const dailyRemainingSec =
    room.tier === 'free' && room.dailyRemainingBaseSec !== null
      ? Math.max(0, room.dailyRemainingBaseSec - room.pendingUsageSec)
      : room.dailyRemainingBaseSec;
  const packSecondsRemaining =
    room.tier === 'pack'
      ? Math.max(0, room.packSecondsBase - room.pendingUsageSec)
      : room.packSecondsBase;
  const packBytesRemaining =
    room.tier === 'pack'
      ? Math.max(0, room.packBytesBase - room.pendingUsageBytes)
      : room.packBytesBase;

  return {
    planTier: room.tier,
    source: 'cloud-relay',
    sessionRemainingSec,
    dailyRemainingSec,
    packSecondsRemaining,
    packBytesRemaining,
    maxFps: room.maxFps,
    maxViewers: room.maxViewers,
    lockedFeatures: [...room.lockedFeatures],
    bytesUsedThisSession: room.bytesRelayed,
  };
}

function broadcastRoomState(room: RoomState): void {
  const stateMsg: ServerToClientMessage = {
    type: 'session:state',
    sessionId: room.sessionId,
    hostConnected: room.host !== null,
    viewerCount: room.viewers.size,
    hostLabel: room.hostLabel,
    hostKind: room.hostKind,
    remoteControlCapable: room.remoteControlCapable,
    audioCapable: room.audioCapable,
    audioEnabled: room.audioEnabled,
    audioOnly: room.audioOnly,
    monitors: room.monitors,
    activeMonitorIndex: room.activeMonitorIndex,
    framesRelayed: room.framesRelayed,
    bytesRelayed: room.bytesRelayed,
    quota: buildRoomQuota(room),
  };
  if (room.host) {
    sendJson(room.host.ws, stateMsg);
  }
  for (const viewer of room.viewers.values()) {
    sendJson(viewer.ws, stateMsg);
  }
}

function broadcastRoomQuota(room: RoomState): void {
  const quotaMsg: ServerToClientMessage = {
    type: 'session:quota',
    quota: buildRoomQuota(room),
  };
  if (room.host) sendJson(room.host.ws, quotaMsg);
  for (const viewer of room.viewers.values()) {
    sendJson(viewer.ws, quotaMsg);
  }
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

function createOsStatsSampler() {
  let prevIdle = 0;
  let prevTotal = 0;
  let initialized = false;

  return (): Extract<ServerToClientMessage, { type: 'host:stats' }> => {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      const t = cpu.times;
      idle += t.idle;
      total += t.user + t.nice + t.sys + t.idle + t.irq;
    }

    const loadAvg1m = Number((os.loadavg()[0] ?? 0).toFixed(2));
    let cpuPercent = 0;
    if (initialized && total > prevTotal) {
      const idleDelta = idle - prevIdle;
      const totalDelta = total - prevTotal;
      cpuPercent = Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 1000) / 10));
    } else if (cpus.length > 0) {
      cpuPercent = Math.max(0, Math.min(100, Math.round((loadAvg1m / cpus.length) * 1000) / 10));
    }
    prevIdle = idle;
    prevTotal = total;
    initialized = true;

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = Math.max(0, totalMem - freeMem);
    const memTotalMb = Math.round(totalMem / (1024 * 1024));
    const memUsedMb = Math.round(usedMem / (1024 * 1024));
    const memPercent = totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0;

    return {
      type: 'host:stats',
      cpuPercent,
      loadAvg1m,
      cpuCores: cpus.length,
      cpuModel: (cpus[0]?.model ?? os.arch()).trim(),
      memTotalMb,
      memUsedMb,
      memPercent,
      processRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      uptimeSec: Math.round(os.uptime()),
      platform: `${os.platform()} ${os.arch()}`,
      hostname: os.hostname(),
      ts: Date.now(),
    };
  };
}

function createDirectSandboxFileSystem(publicDir: string) {
  const sandboxRoot = path.resolve(os.tmpdir(), 'sub-remote-files-sandbox');
  const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
  const CHUNK_BYTES = 192 * 1024;

  try {
    fs.mkdirSync(sandboxRoot, { recursive: true });
    for (const dir of ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Logs']) {
      fs.mkdirSync(path.join(sandboxRoot, dir), { recursive: true });
    }
    const ensureFile = (relPath: string, content: string) => {
      const target = path.join(sandboxRoot, relPath);
      if (!fs.existsSync(target)) {
        fs.writeFileSync(target, content, 'utf8');
      }
    };
    ensureFile(
      'Desktop/welcome.txt',
      'sub Remote File System (Loopback Sandbox)\nConnect a real PC with agent-nat.mjs or desktop-host.mjs to browse its local drives.\n',
    );
    ensureFile(
      'Documents/protocol-notes.md',
      '# sub Binary & Control Protocol\n\n- 0x01: JPEG Video Frame\n- 0x02: 48 kHz Stereo PCM Audio\n- 0x03: MJPEG Webcam Stream\n- host:files-list / host:file-download: Chunked remote file navigation & download\n',
    );
    ensureFile(
      'Documents/session-checklist.txt',
      '1. Start desktop-host.mjs on LAN or agent-nat.mjs across NAT.\n2. Open Remote Desktop or Files tab.\n3. Navigate folders and click Download to fetch files.\n',
    );
    ensureFile(
      'Downloads/relay-profile.json',
      JSON.stringify(
        {
          app: 'sub',
          version: '1.1.0',
          transport: 'websocket-chunked',
          chunkBytes: CHUNK_BYTES,
          maxDownloadMb: 50,
        },
        null,
        2,
      ) + '\n',
    );
    ensureFile(
      'Logs/relay-sample.log',
      `[${new Date().toISOString()}] loopback direct-node file sandbox initialized\n`,
    );
    const iconSrc = path.join(publicDir, 'sub-icon.jpg');
    const iconDst = path.join(sandboxRoot, 'Pictures', 'sub-icon.jpg');
    if (fs.existsSync(iconSrc) && !fs.existsSync(iconDst)) {
      fs.copyFileSync(iconSrc, iconDst);
    }
  } catch {
    // Ignore transient temp seeding errors
  }

  const roots: RemoteFileRoot[] = [
    { label: 'Sandbox Home', path: '/' },
    { label: 'Desktop', path: '/Desktop' },
    { label: 'Documents', path: '/Documents' },
    { label: 'Downloads', path: '/Downloads' },
    { label: 'Pictures', path: '/Pictures' },
    { label: 'Logs', path: '/Logs' },
  ];

  const isInside = (resolved: string): boolean =>
    resolved === sandboxRoot || resolved.startsWith(sandboxRoot + path.sep);

  const toVirtualPath = (resolved: string): string => {
    const rel = path.relative(sandboxRoot, resolved).split(path.sep).join('/');
    return rel ? `/${rel}` : '/';
  };

  const resolveVirtualPath = (rawPath?: string): string | null => {
    if (rawPath !== undefined && (typeof rawPath !== 'string' || rawPath.includes('\0'))) {
      return null;
    }
    const cleaned = (rawPath || '/').trim().replace(/^[/\\]+/, '');
    const resolved = path.resolve(sandboxRoot, cleaned);
    if (!isInside(resolved)) return null;
    try {
      const real = fs.realpathSync(resolved);
      if (!isInside(real)) return null;
      return real;
    } catch {
      return resolved;
    }
  };

  const inferMime = (fileName: string): string => {
    const ext = path.extname(fileName).toLowerCase();
    const map: Record<string, string> = {
      '.txt': 'text/plain; charset=utf-8',
      '.log': 'text/plain; charset=utf-8',
      '.md': 'text/markdown; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
    };
    return map[ext] || 'application/octet-stream';
  };

  const listDirectory = (rawPath?: string): Extract<ServerToClientMessage, { type: 'host:files-list' }> => {
    const targetDir = resolveVirtualPath(rawPath);
    if (!targetDir) {
      return {
        type: 'host:files-list',
        currentPath: '/',
        parentPath: null,
        roots,
        entries: [],
        totalCount: 0,
        platform: `${os.platform()} ${os.arch()} (loopback sandbox)`,
        error: 'Path is outside the loopback sandbox root.',
        ts: Date.now(),
      };
    }

    try {
      const dirents = fs.readdirSync(targetDir, { withFileTypes: true });
      const entries: RemoteFileEntry[] = [];
      for (const d of dirents) {
        const full = path.join(targetDir, d.name);
        if (!isInside(full)) continue;
        let kind: RemoteFileEntry['kind'] = d.isDirectory() ? 'dir' : d.isSymbolicLink() ? 'symlink' : 'file';
        let size = 0;
        let mtimeMs = 0;
        try {
          const st = fs.statSync(full);
          if (st.isDirectory()) kind = 'dir';
          size = st.isDirectory() ? 0 : st.size;
          mtimeMs = st.mtimeMs;
        } catch {
          // ignore unreadable entry
        }
        entries.push({
          name: d.name,
          path: toVirtualPath(full),
          kind,
          size,
          mtimeMs,
        });
      }
      entries.sort((a, b) => {
        if (a.kind === 'dir' && b.kind !== 'dir') return -1;
        if (a.kind !== 'dir' && b.kind === 'dir') return 1;
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      });

      const currentVirtual = toVirtualPath(targetDir);
      const parentRaw = path.dirname(targetDir);
      const parentPath = currentVirtual !== '/' && isInside(parentRaw) ? toVirtualPath(parentRaw) : null;

      return {
        type: 'host:files-list',
        currentPath: currentVirtual,
        parentPath,
        roots,
        entries,
        totalCount: entries.length,
        platform: `${os.platform()} ${os.arch()} (loopback sandbox)`,
        ts: Date.now(),
      };
    } catch (err) {
      return {
        type: 'host:files-list',
        currentPath: toVirtualPath(targetDir),
        parentPath: '/',
        roots,
        entries: [],
        totalCount: 0,
        platform: `${os.platform()} ${os.arch()} (loopback sandbox)`,
        error: (err as Error).message || 'Unable to list directory.',
        ts: Date.now(),
      };
    }
  };

  const streamFile = (
    rawPath: string,
    requestId: string,
    emitChunk: (chunk: Extract<ServerToClientMessage, { type: 'host:file-download' }>) => void,
  ) => {
    const resolved = resolveVirtualPath(rawPath);
    const fail = (error: string) => {
      emitChunk({
        type: 'host:file-download',
        requestId,
        path: rawPath,
        fileName: path.basename(rawPath || 'file'),
        mimeType: 'application/octet-stream',
        totalSize: 0,
        chunkIndex: 0,
        totalChunks: 0,
        dataBase64: '',
        done: true,
        error,
      });
    };

    if (!resolved) {
      fail('Access denied: path outside loopback sandbox.');
      return;
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
    } catch (err) {
      fail((err as Error).message || 'File not found.');
      return;
    }

    if (!stat.isFile()) {
      fail('Selected entry is not a regular file.');
      return;
    }
    if (stat.size > MAX_DOWNLOAD_BYTES) {
      fail('File exceeds 25 MB sandbox transfer limit.');
      return;
    }

    const fileName = path.basename(resolved);
    const mimeType = inferMime(fileName);
    const virtualPath = toVirtualPath(resolved);
    const totalSize = stat.size;
    if (totalSize === 0) {
      emitChunk({
        type: 'host:file-download',
        requestId,
        path: virtualPath,
        fileName,
        mimeType,
        totalSize: 0,
        chunkIndex: 0,
        totalChunks: 1,
        dataBase64: '',
        done: true,
      });
      return;
    }

    const totalChunks = Math.ceil(totalSize / CHUNK_BYTES);
    let fd: number;
    try {
      fd = fs.openSync(resolved, 'r');
    } catch (err) {
      fail((err as Error).message || 'Unable to open file.');
      return;
    }

    let chunkIndex = 0;
    let offset = 0;
    const sendNext = () => {
      try {
        const toRead = Math.min(CHUNK_BYTES, totalSize - offset);
        const buf = Buffer.allocUnsafe(toRead);
        const bytesRead = fs.readSync(fd, buf, 0, toRead, offset);
        offset += bytesRead;
        const done = offset >= totalSize || chunkIndex + 1 >= totalChunks;
        emitChunk({
          type: 'host:file-download',
          requestId,
          path: virtualPath,
          fileName,
          mimeType,
          totalSize,
          chunkIndex,
          totalChunks,
          dataBase64: buf.subarray(0, bytesRead).toString('base64'),
          done,
        });
        chunkIndex += 1;
        if (done) {
          try {
            fs.closeSync(fd);
          } catch {
            // ignore
          }
        } else {
          setImmediate(sendNext);
        }
      } catch (err) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
        fail((err as Error).message || 'Read error during transfer.');
      }
    };
    sendNext();
  };

  return { listDirectory, streamFile };
}

function tierRank(t: PlanTier): number {
  return t === 'pro' ? 2 : t === 'pack' ? 1 : 0;
}

async function startServer(): Promise<void> {
  const accountStore = new StandaloneAccountStore();
  await accountStore.init();

  function cleanSecretEnv(raw: string | undefined): string {
    return (raw?.trim() || '').replace(/^['"]+|['"]+$/g, '').trim();
  }

  const stripeSecret = cleanSecretEnv(process.env.STRIPE_SECRET_KEY);
  const stripeWebhookSecret = cleanSecretEnv(process.env.STRIPE_WEBHOOK_SECRET);
  const stripe = stripeSecret ? new Stripe(stripeSecret) : null;
  const devSandboxAllowed =
    process.env.NODE_ENV !== 'production' ||
    process.env.ALLOW_DEV_BILLING_SANDBOX?.trim().toLowerCase() === 'true';

  interface ResolvedCatalogItem {
    id: BillingItemId;
    name: string;
    kind: 'subscription' | 'pack';
    priceUsd: number;
    amountCents: number;
    currency: string;
    priceFormatted: string;
    intervalLabel: string;
    shortInterval: string;
    summary: string;
    addSeconds: number;
    addBytes: number;
    stripePriceConfigured: boolean;
    priceSource: 'stripe' | 'env-amount' | 'fallback';
    priceError?: string;
    resolvedPriceId?: string;
  }

  function parseNumericPriceCents(raw: string): number | null {
    const cleaned = raw.replace(/[$€£,\s]/g, '');
    if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
    const val = Number(cleaned);
    if (!Number.isFinite(val) || val <= 0) return null;
    return Math.round(val * 100);
  }

  function formatMoneyFromCents(amountCents: number, currency: string): string {
    const upper = (currency || 'usd').toUpperCase();
    const whole = amountCents % 100 === 0;
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: upper,
        minimumFractionDigits: whole ? 0 : 2,
        maximumFractionDigits: 2,
      }).format(amountCents / 100);
    } catch {
      return `${upper} ${(amountCents / 100).toFixed(whole ? 0 : 2)}`;
    }
  }

  function formatStripeInterval(
    price: Stripe.Price,
    fallbackKind: 'subscription' | 'pack',
    fallbackIntervalLabel: string,
  ): { intervalLabel: string; shortInterval: string } {
    if (price.recurring) {
      const count = Math.max(1, price.recurring.interval_count || 1);
      const unit = price.recurring.interval;
      const intervalLabel = count === 1 ? `per ${unit}` : `every ${count} ${unit}s`;
      const unitShort =
        unit === 'month' ? 'mo' : unit === 'year' ? 'yr' : unit === 'week' ? 'wk' : 'd';
      const shortInterval = count === 1 ? `/${unitShort}` : `/${count}${unitShort}`;
      return { intervalLabel, shortInterval };
    }
    return {
      intervalLabel: fallbackKind === 'pack' ? 'one-time' : fallbackIntervalLabel,
      shortInterval: '',
    };
  }

  let catalogCache: { expiresAt: number; items: ResolvedCatalogItem[] } | null = null;

  async function getLiveCatalog(): Promise<ResolvedCatalogItem[]> {
    const now = Date.now();
    if (catalogCache && now < catalogCache.expiresAt) {
      return catalogCache.items;
    }

    const entries = Object.values(BILLING_CATALOG);
    const defaultCurrency = (cleanSecretEnv(process.env.STRIPE_CURRENCY) || 'usd').toLowerCase();
    const resolved = await Promise.all(
      entries.map(async (entry): Promise<ResolvedCatalogItem> => {
        const priceId = cleanSecretEnv(process.env[entry.stripePriceEnvKey]);
        const stripePriceConfigured = Boolean(priceId);
        let priceError: string | undefined;

        const literalCents = priceId ? parseNumericPriceCents(priceId) : null;
        if (literalCents !== null) {
          return {
            id: entry.id,
            name: entry.name,
            kind: entry.kind,
            priceUsd: literalCents / 100,
            amountCents: literalCents,
            currency: defaultCurrency,
            priceFormatted: formatMoneyFromCents(literalCents, defaultCurrency),
            intervalLabel: entry.intervalLabel,
            shortInterval: entry.kind === 'subscription' ? '/mo' : '',
            summary: entry.summary,
            addSeconds: entry.addSeconds,
            addBytes: entry.addBytes,
            stripePriceConfigured: true,
            priceSource: 'env-amount',
          };
        }

        if (stripe && priceId) {
          try {
            let price: Stripe.Price | null = null;
            let productObj: Stripe.Product | null = null;

            if (priceId.startsWith('prod_')) {
              const product = await stripe.products.retrieve(priceId, { expand: ['default_price'] });
              if (!('deleted' in product && product.deleted)) {
                productObj = product;
                if (typeof product.default_price === 'object' && product.default_price) {
                  price = product.default_price;
                } else if (typeof product.default_price === 'string') {
                  price = await stripe.prices.retrieve(product.default_price);
                } else {
                  const listed = await stripe.prices.list({ product: product.id, active: true, limit: 1 });
                  price = listed.data[0] ?? null;
                }
              }
            } else {
              price = await stripe.prices.retrieve(priceId, { expand: ['product'] });
              if (
                typeof price.product === 'object' &&
                price.product &&
                !('deleted' in price.product && price.product.deleted)
              ) {
                productObj = price.product as Stripe.Product;
              }
            }

            if (price) {
              const amountCents =
                typeof price.unit_amount === 'number' ? price.unit_amount : entry.amountCents;
              const currency = (price.currency || defaultCurrency).toLowerCase();
              const name = productObj?.name?.trim() || entry.name;
              const summary = productObj?.description?.trim() || entry.summary;
              const { intervalLabel, shortInterval } = formatStripeInterval(
                price,
                entry.kind,
                entry.intervalLabel,
              );
              return {
                id: entry.id,
                name,
                kind: price.recurring ? 'subscription' : 'pack',
                priceUsd: amountCents / 100,
                amountCents,
                currency,
                priceFormatted: formatMoneyFromCents(amountCents, currency),
                intervalLabel,
                shortInterval,
                summary,
                addSeconds: entry.addSeconds,
                addBytes: entry.addBytes,
                stripePriceConfigured,
                priceSource: 'stripe',
                resolvedPriceId: price.id,
              };
            }
            priceError = 'No active Stripe Price found for configured ID.';
          } catch (err) {
            const rawMsg = err instanceof Error ? err.message : String(err);
            priceError = rawMsg
              .replace(/(sk|rk|pk|whsec|acct)_[A-Za-z0-9_]+/g, '$1_***')
              .slice(0, 160);
            console.warn(
              `[stripe catalog] Failed to retrieve ${entry.stripePriceEnvKey}:`,
              priceError,
            );
          }
        }

        return {
          id: entry.id,
          name: entry.name,
          kind: entry.kind,
          priceUsd: entry.priceUsd,
          amountCents: entry.amountCents,
          currency: defaultCurrency,
          priceFormatted: formatMoneyFromCents(entry.amountCents, defaultCurrency),
          intervalLabel: entry.intervalLabel,
          shortInterval: entry.kind === 'subscription' ? '/mo' : '',
          summary: entry.summary,
          addSeconds: entry.addSeconds,
          addBytes: entry.addBytes,
          stripePriceConfigured,
          priceSource: 'fallback',
          ...(priceError ? { priceError } : {}),
        };
      }),
    );

    const anyLive = resolved.some((r) => r.priceSource === 'stripe' || r.priceSource === 'env-amount');
    if (anyLive || !stripe) {
      catalogCache = {
        expiresAt: now + 5 * 60 * 1000,
        items: resolved,
      };
    }
    return resolved;
  }

  const app = express();
  app.set('trust proxy', 1);
  const loopDelayMonitor = monitorEventLoopDelay({ resolution: 20 });
  loopDelayMonitor.enable();

  const sampleHostStats = createOsStatsSampler();
  const directClients = new Set<WebSocket>();
  const authedAdminSockets = new Set<WebSocket>();
  const telemetryHistory: TelemetrySample[] = [];
  const auditLog: AdminAuditEvent[] = [];

  function recordAudit(category: AdminAuditCategory, action: string, detail: string): void {
    auditLog.unshift({
      id: crypto.randomUUID().slice(0, 12),
      ts: Date.now(),
      category,
      action,
      detail: detail.slice(0, 280),
    });
    if (auditLog.length > 150) {
      auditLog.length = 150;
    }
  }

  recordAudit('system', 'server:start', `sub relay booted (${accountStore.getStorageInfo().storageBackend})`);

  // Stripe Webhook MUST receive raw Buffer body before express.json() parses it
  app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    if (!stripe || !stripeWebhookSecret) {
      res.status(503).json({ error: 'Stripe webhook is not configured.' });
      return;
    }
    const sig = req.headers['stripe-signature'];
    if (typeof sig !== 'string') {
      res.status(400).send('Missing stripe-signature header');
      return;
    }

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(req.body as Buffer, sig, stripeWebhookSecret);
    } catch (err) {
      res.status(400).send(`Webhook signature failed: ${err instanceof Error ? err.message : 'invalid'}`);
      return;
    }

    try {
      if (event.type === 'checkout.session.completed') {
        const session = event.data.object as Stripe.Checkout.Session;
        const userId = session.metadata?.userId;
        const itemId = session.metadata?.itemId as BillingItemId | undefined;
        if (userId && itemId && BILLING_CATALOG[itemId]) {
          await accountStore.applyBillingOrder({
            orderId: session.id,
            userId,
            itemId,
            provider: 'stripe',
            amountCents: typeof session.amount_total === 'number' ? session.amount_total : null,
            currency: typeof session.currency === 'string' ? session.currency : null,
            stripeCustomerId: typeof session.customer === 'string' ? session.customer : null,
            stripeSubscriptionId:
              typeof session.subscription === 'string' ? session.subscription : null,
          });
          recordAudit('billing', 'stripe:order', `Stripe checkout completed: ${itemId} for user ${userId}`);
        }
      } else if (event.type === 'customer.subscription.deleted') {
        const sub = event.data.object as Stripe.Subscription;
        if (sub.id) {
          await accountStore.deactivateProSubscription(sub.id);
          recordAudit('billing', 'stripe:sub-ended', `Stripe subscription cancelled: ${sub.id}`);
        }
      }
      res.json({ received: true });
    } catch (err) {
      console.error('[stripe webhook error]', err);
      res.status(500).json({ error: 'Webhook processing error' });
    }
  });

  app.use(express.json({ limit: '256kb' }));

  interface AuthedRequest extends Request {
    authUser?: StoredUserDoc;
  }

  const requireAuth = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const user = await accountStore.verifyAuthToken(token);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired session token.' });
      return;
    }
    req.authUser = user;
    next();
  };

  const requireAdmin = async (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Admin authentication required.' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const valid = await accountStore.verifyAdminToken(token);
    if (!valid) {
      res.status(401).json({ error: 'Invalid or expired admin token.' });
      return;
    }
    next();
  };

  const stripeMode: 'live' | 'test' | null = stripeSecret
    ? stripeSecret.startsWith('sk_live_') || stripeSecret.startsWith('rk_live_')
      ? 'live'
      : 'test'
    : null;

  app.get('/api/health', (_req, res) => {
    const mailtrap = getMailtrapConfig();
    res.json({
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      activeSessions: rooms.size,
      ...accountStore.getStorageInfo(),
      stripeConfigured: Boolean(stripe),
      stripeMode,
      mailtrapConfigured: mailtrap.configured,
      mailtrapMode: mailtrap.mode,
      mailtrapInboxStatus: mailtrap.inboxStatus,
      mailtrapFromEmail: mailtrap.fromEmail,
      lastMailtrapStatus: getLastMailtrapStatus(),
    });
  });

  app.get('/api/plans', async (_req, res) => {
    const cfg = getRelayPlanConfig();
    const mailtrap = getMailtrapConfig();
    const catalog = (await getLiveCatalog()).map(({ resolvedPriceId: _omit, ...rest }) => rest);
    res.json({
      freeConfig: {
        sessionLimitSec: cfg.freeSessionLimitSec,
        dailyLimitSec: cfg.freeDailyLimitSec,
        maxFps: cfg.freeMaxFps,
        maxViewers: 1,
        lockedFeatures: [...FREE_LOCKED_FEATURES],
      },
      catalog,
      stripeConfigured: Boolean(stripe),
      stripeMode,
      devSandboxAllowed,
      mailtrapConfigured: mailtrap.configured,
      mailtrapMode: mailtrap.mode,
      ...accountStore.getStorageInfo(),
    });
  });

  app.post('/api/auth/register', async (req, res) => {
    const { email, password, displayName } = (req.body ?? {}) as Record<string, unknown>;
    const mailtrap = getMailtrapConfig();
    const result = await accountStore.registerUser(email, password, displayName, {
      requireEmailVerification: mailtrap.configured,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    let verificationSent = false;
    let verificationError: string | null = null;
    let verificationFromEmail: string | null = null;
    let verificationMessageIds: string[] = [];
    if (mailtrap.configured && result.verificationCode) {
      const sent = await sendVerificationCodeEmail({
        toEmail: result.user.email,
        toName: result.user.displayName,
        code: result.verificationCode,
        expiresMinutes: 15,
      });
      if (sent.ok) {
        verificationSent = true;
        verificationFromEmail = sent.fromEmail;
        verificationMessageIds = sent.messageIds;
        recordAudit(
          'auth',
          'user:email-code-sent',
          `Sent verification code to ${result.user.email} (${sent.mode})`,
        );
      } else {
        verificationError = sent.error;
        recordAudit(
          'auth',
          'user:email-code-failed',
          `Mailtrap delivery failed for ${result.user.email}: ${sent.error}`,
        );
      }
    }

    recordAudit('auth', 'user:register', `Registered account ${result.user.email}`);
    res.status(201).json({
      token: result.token,
      user: accountStore.toPublicProfile(result.user),
      orders: [],
      mailtrapConfigured: mailtrap.configured,
      mailtrapMode: mailtrap.mode,
      verificationSent,
      verificationError,
      verificationFromEmail,
      verificationMessageIds,
      ...accountStore.getStorageInfo(),
    });
  });

  app.post('/api/auth/login', async (req, res) => {
    const { email, password } = (req.body ?? {}) as Record<string, unknown>;
    const mailtrap = getMailtrapConfig();
    const result = await accountStore.loginUser(email, password);
    if (!result.ok) {
      res.status(401).json({ error: result.error });
      return;
    }
    recordAudit('auth', 'user:login', `Signed in ${result.user.email}`);
    const orders = await accountStore.listOrdersForUser(result.user.id);
    res.json({
      token: result.token,
      user: accountStore.toPublicProfile(result.user),
      orders,
      mailtrapConfigured: mailtrap.configured,
      mailtrapMode: mailtrap.mode,
      ...accountStore.getStorageInfo(),
    });
  });

  app.post('/api/auth/verify-email', requireAuth, async (req: AuthedRequest, res) => {
    const { code } = (req.body ?? {}) as { code?: unknown };
    const result = await accountStore.verifyEmailCode(req.authUser!.id, code);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    recordAudit('auth', 'user:email-verified', `Verified email ${result.user.email}`);
    const orders = await accountStore.listOrdersForUser(result.user.id);
    res.json({
      ok: true,
      user: accountStore.toPublicProfile(result.user),
      orders,
    });
  });

  app.post('/api/auth/resend-verification', requireAuth, async (req: AuthedRequest, res) => {
    const mailtrap = getMailtrapConfig();
    if (!mailtrap.configured) {
      res.status(503).json({ error: 'Mailtrap email verification is not configured on this server.' });
      return;
    }
    const issued = await accountStore.issueEmailVerificationCode(req.authUser!.id);
    if (!issued.ok) {
      res.status(issued.status).json({ error: issued.error });
      return;
    }
    const sent = await sendVerificationCodeEmail({
      toEmail: issued.user.email,
      toName: issued.user.displayName,
      code: issued.code,
      expiresMinutes: issued.expiresMinutes,
    });
    if (!sent.ok) {
      recordAudit(
        'auth',
        'user:email-code-failed',
        `Mailtrap resend failed for ${issued.user.email}: ${sent.error}`,
      );
      res.status(502).json({ error: `Mailtrap send failed: ${sent.error}` });
      return;
    }
    recordAudit('auth', 'user:email-code-sent', `Resent verification code to ${issued.user.email} (${sent.mode})`);
    res.json({
      ok: true,
      mode: sent.mode,
      fromEmail: sent.fromEmail,
      messageIds: sent.messageIds,
      expiresMinutes: issued.expiresMinutes,
      user: accountStore.toPublicProfile(issued.user),
    });
  });

  app.post('/api/auth/logout', requireAuth, async (req: AuthedRequest, res) => {
    if (req.authUser) {
      await accountStore.revokeTokens(req.authUser.id);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const mailtrap = getMailtrapConfig();
    const orders = await accountStore.listOrdersForUser(user.id);
    res.json({
      user: accountStore.toPublicProfile(user),
      orders,
      mailtrapConfigured: mailtrap.configured,
      mailtrapMode: mailtrap.mode,
      ...accountStore.getStorageInfo(),
    });
  });

  app.post('/api/auth/rotate-host-key', requireAuth, async (req: AuthedRequest, res) => {
    const mailtrap = getMailtrapConfig();
    if (mailtrap.configured && req.authUser!.emailVerified === false) {
      res.status(403).json({ error: 'Verify your email confirmation code before rotating your Host Key.' });
      return;
    }
    const updated = await accountStore.rotateHostKey(req.authUser!.id);
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ user: accountStore.toPublicProfile(updated) });
  });

  app.put('/api/auth/session-name', requireAuth, async (req: AuthedRequest, res) => {
    const { sessionId } = (req.body ?? {}) as { sessionId?: unknown };
    const result = await accountStore.updateDefaultSessionId(req.authUser!.id, sessionId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    recordAudit(
      'auth',
      'user:session-renamed',
      `Saved session "${result.sessionId}" for ${result.user.email}`,
    );
    res.json({
      ok: true,
      sessionId: result.sessionId,
      user: accountStore.toPublicProfile(result.user),
    });
  });

  app.post('/api/billing/checkout', requireAuth, async (req: AuthedRequest, res) => {
    const mailtrap = getMailtrapConfig();
    if (mailtrap.configured && req.authUser!.emailVerified === false) {
      res.status(403).json({ error: 'Verify your email confirmation code before purchasing a plan.' });
      return;
    }
    const rawItemId = (req.body as { itemId?: unknown } | undefined)?.itemId;
    if (typeof rawItemId !== 'string' || !(rawItemId in BILLING_CATALOG)) {
      res.status(400).json({ error: 'Unknown billing item.' });
      return;
    }
    const itemId = rawItemId as BillingItemId;
    const entry = BILLING_CATALOG[itemId];
    const liveCatalog = await getLiveCatalog();
    const liveEntry = liveCatalog.find((c) => c.id === itemId);
    const rawPriceValue = cleanSecretEnv(process.env[entry.stripePriceEnvKey]);
    const literalCents = rawPriceValue ? parseNumericPriceCents(rawPriceValue) : null;
    const priceId = liveEntry?.resolvedPriceId || (literalCents === null ? rawPriceValue : '');
    const user = req.authUser!;

    if (!stripe || (!priceId && literalCents === null)) {
      res.status(503).json({
        error: `Stripe checkout is not configured yet. Set STRIPE_SECRET_KEY and ${entry.stripePriceEnvKey} in .env.`,
        devSandboxAllowed,
      });
      return;
    }

    const rawAppUrl = cleanSecretEnv(process.env.APP_URL);
    const baseUrl =
      rawAppUrl && /^https?:\/\//i.test(rawAppUrl)
        ? rawAppUrl.replace(/\/+$/, '')
        : `${req.protocol}://${req.get('host')}`;

    try {
      const checkoutKind = liveEntry?.kind ?? entry.kind;
      const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = priceId
        ? [{ price: priceId, quantity: 1 }]
        : [
            {
              price_data: {
                currency: liveEntry?.currency || 'usd',
                unit_amount: literalCents!,
                product_data: {
                  name: liveEntry?.name || entry.name,
                  description: liveEntry?.summary || entry.summary,
                },
                ...(checkoutKind === 'subscription' ? { recurring: { interval: 'month' } } : {}),
              },
              quantity: 1,
            },
          ];

      const session = await stripe.checkout.sessions.create({
        mode: checkoutKind === 'subscription' ? 'subscription' : 'payment',
        customer_email: user.email,
        line_items: lineItems,
        metadata: {
          userId: user.id,
          itemId: entry.id,
        },
        success_url: `${baseUrl}/?view=account&checkout=success`,
        cancel_url: `${baseUrl}/?view=account&checkout=cancelled`,
      });
      res.json({ mode: 'stripe', checkoutUrl: session.url, sessionId: session.id });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create Stripe checkout session.',
      });
    }
  });

  app.post('/api/billing/sandbox-apply', requireAuth, async (req: AuthedRequest, res) => {
    if (!devSandboxAllowed) {
      res.status(403).json({ error: 'Dev sandbox billing is disabled in production.' });
      return;
    }
    const mailtrap = getMailtrapConfig();
    if (mailtrap.configured && req.authUser!.emailVerified === false) {
      res.status(403).json({ error: 'Verify your email confirmation code first.' });
      return;
    }
    const rawItemId = (req.body as { itemId?: unknown } | undefined)?.itemId;
    if (typeof rawItemId !== 'string' || !(rawItemId in BILLING_CATALOG)) {
      res.status(400).json({ error: 'Unknown billing item.' });
      return;
    }
    const itemId = rawItemId as BillingItemId;
    const user = req.authUser!;
    const liveCatalog = await getLiveCatalog();
    const liveEntry = liveCatalog.find((c) => c.id === itemId);
    const orderId = `sandbox_${crypto.randomUUID()}`;
    const result = await accountStore.applyBillingOrder({
      orderId,
      userId: user.id,
      itemId,
      provider: 'sandbox',
      amountCents: liveEntry?.amountCents ?? null,
      currency: liveEntry?.currency ?? null,
    });
    if (!result.user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const orders = await accountStore.listOrdersForUser(user.id);
    recordAudit('billing', 'sandbox:order', `Sandbox ${itemId} applied to ${user.email}`);
    res.json({
      ok: true,
      user: accountStore.toPublicProfile(result.user),
      orders,
    });
  });

  app.get('/api/sessions', (_req, res) => {
    const list: SessionSummary[] = [];
    for (const room of rooms.values()) {
      list.push({
        sessionId: room.sessionId,
        hostConnected: room.host !== null,
        hostLabel: room.hostLabel,
        hostKind: room.hostKind,
        remoteControlCapable: room.remoteControlCapable,
        audioCapable: room.audioCapable,
        audioEnabled: room.audioEnabled,
        audioOnly: room.audioOnly,
        monitors: room.monitors,
        activeMonitorIndex: room.activeMonitorIndex,
        viewerCount: room.viewers.size,
        hasPin: room.pin.length > 0,
        framesRelayed: room.framesRelayed,
        bytesRelayed: room.bytesRelayed,
        inputEventsRelayed: room.inputEventsRelayed,
        width: room.width,
        height: room.height,
        createdAt: room.createdAt,
      });
    }
    res.json({ sessions: list });
  });

  app.get('/api/ice-servers', (_req, res) => {
    const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
      { urls: 'stun:stun.l.google.com:19302' },
    ];
    if (process.env.TURN_URL) {
      iceServers.push({
        urls: process.env.TURN_URL,
        ...(process.env.TURN_USERNAME ? { username: process.env.TURN_USERNAME } : {}),
        ...(process.env.TURN_CREDENTIAL ? { credential: process.env.TURN_CREDENTIAL } : {}),
      });
    }
    res.json({ iceServers, wssBridgePath: '/ws' });
  });

  async function refreshRoomEntitlement(room: RoomState): Promise<void> {
    const cfg = getRelayPlanConfig();
    let bestUser: StoredUserDoc | null = null;
    if (room.hostUserId) {
      bestUser = await accountStore.findById(room.hostUserId);
    }
    let bestTier: PlanTier = bestUser ? accountStore.resolveEffectiveTier(bestUser) : 'free';
    for (const viewer of room.viewers.values()) {
      if (!viewer.userId) continue;
      const vUser = await accountStore.findById(viewer.userId);
      if (!vUser) continue;
      const vTier = accountStore.resolveEffectiveTier(vUser);
      if (!bestUser || tierRank(vTier) > tierRank(bestTier)) {
        bestUser = vUser;
        bestTier = vTier;
      }
    }

    if (bestUser) {
      room.ownerUserId = bestUser.id;
      room.tier = bestTier;
      if (bestTier === 'pro') {
        room.lockedFeatures = [];
        room.maxFps = 60;
        room.maxViewers = 8;
        room.sessionLimitSec = null;
        room.dailyRemainingBaseSec = null;
        room.packSecondsBase = bestUser.packSecondsRemaining;
        room.packBytesBase = bestUser.packBytesRemaining;
      } else if (bestTier === 'pack') {
        room.lockedFeatures = [];
        room.maxFps = 60;
        room.maxViewers = 4;
        room.sessionLimitSec = null;
        room.dailyRemainingBaseSec = null;
        room.packSecondsBase = bestUser.packSecondsRemaining;
        room.packBytesBase = bestUser.packBytesRemaining;
      } else {
        room.lockedFeatures = [...FREE_LOCKED_FEATURES];
        room.maxFps = cfg.freeMaxFps;
        room.maxViewers = 1;
        room.sessionLimitSec = cfg.freeSessionLimitSec;
        room.dailyRemainingBaseSec = Math.max(0, cfg.freeDailyLimitSec - bestUser.dailySecondsUsed);
        room.packSecondsBase = 0;
        room.packBytesBase = 0;
      }
      return;
    }

    room.ownerUserId = null;
    room.tier = 'free';
    room.lockedFeatures = [...FREE_LOCKED_FEATURES];
    room.maxFps = cfg.freeMaxFps;
    room.maxViewers = 1;
    room.sessionLimitSec = cfg.freeSessionLimitSec;
    room.dailyRemainingBaseSec = getAnonDailyRemaining(room.anonIpKey);
    room.packSecondsBase = 0;
    room.packBytesBase = 0;
  }

  async function flushRoomUsage(room: RoomState): Promise<void> {
    const sec = room.pendingUsageSec;
    const bytes = room.pendingUsageBytes;
    if (sec <= 0 && bytes <= 0) return;
    room.pendingUsageSec = 0;
    room.pendingUsageBytes = 0;

    if (room.ownerUserId) {
      await accountStore.recordRelayUsage(room.ownerUserId, sec, bytes, room.tier);
    } else if (sec > 0) {
      addAnonDailyUsage(room.anonIpKey, sec);
    }
    await refreshRoomEntitlement(room);
  }

  async function detachClient(meta: ClientSocketMeta): Promise<void> {
    if (!meta.sessionId) return;
    const room = rooms.get(meta.sessionId);
    if (!room) {
      meta.sessionId = null;
      meta.role = null;
      return;
    }

    if (meta.role === 'host' && room.host?.id === meta.id) {
      room.host = null;
      room.hostUserId = null;
    } else if (meta.role === 'viewer') {
      room.viewers.delete(meta.id);
    }

    meta.sessionId = null;
    meta.role = null;

    await flushRoomUsage(room);

    if (!room.host && room.viewers.size === 0) {
      rooms.delete(room.sessionId);
    } else {
      await refreshRoomEntitlement(room);
      broadcastRoomState(room);
    }
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  const directWss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  const adminWss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  const nodeEngine = new NodeHostEngine();

  function sampleCurrentStatsSnapshot() {
    const base = sampleHostStats();
    const mem = process.memoryUsage();
    const lagMs = Math.max(0, Math.round((loopDelayMonitor.mean / 1_000_000) * 10) / 10);
    loopDelayMonitor.reset();
    return {
      ...base,
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      eventLoopLagMs: Number.isFinite(lagMs) ? lagMs : 0,
    };
  }

  async function buildAdminOverview(): Promise<AdminOverviewSnapshot> {
    const host = sampleCurrentStatsSnapshot();
    const adminStatus = await accountStore.getAdminStatus();
    const accounts = await accountStore.getAdminAccountsAndOrdersSnapshot();

    const sessions: AdminSessionSnapshot[] = [];
    let totalRelayViewers = 0;
    let totalBytesRelayed = 0;
    let totalFramesRelayed = 0;
    let totalInputEventsRelayed = 0;

    for (const room of rooms.values()) {
      const q = buildRoomQuota(room);
      totalRelayViewers += room.viewers.size;
      totalBytesRelayed += room.bytesRelayed;
      totalFramesRelayed += room.framesRelayed;
      totalInputEventsRelayed += room.inputEventsRelayed;
      sessions.push({
        sessionId: room.sessionId,
        hostConnected: room.host !== null,
        hostLabel: room.hostLabel,
        hostKind: room.hostKind,
        tier: room.tier,
        viewerCount: room.viewers.size,
        maxViewers: room.maxViewers,
        maxFps: room.maxFps,
        hasPin: room.pin.length > 0,
        framesRelayed: room.framesRelayed,
        bytesRelayed: room.bytesRelayed,
        inputEventsRelayed: room.inputEventsRelayed,
        width: room.width,
        height: room.height,
        sessionSecondsUsed: room.sessionSecondsUsed,
        sessionLimitSec: room.sessionLimitSec,
        dailyRemainingSec: q.dailyRemainingSec,
        packSecondsRemaining: q.packSecondsRemaining,
        createdAt: room.createdAt,
      });
    }

    sessions.sort((a, b) => b.createdAt - a.createdAt);

    return {
      ts: Date.now(),
      server: {
        uptimeSec: Math.round(process.uptime()),
        nodeVersion: process.version,
        platform: host.platform,
        hostname: host.hostname,
        cpuCores: host.cpuCores,
        cpuModel: host.cpuModel,
        cpuPercent: host.cpuPercent,
        loadAvg1m: host.loadAvg1m,
        memTotalMb: host.memTotalMb,
        memUsedMb: host.memUsedMb,
        memPercent: host.memPercent,
        processRssMb: host.processRssMb,
        heapUsedMb: host.heapUsedMb,
        eventLoopLagMs: host.eventLoopLagMs,
        ...accountStore.getStorageInfo(),
        stripeConfigured: Boolean(stripe),
        turnConfigured: Boolean(process.env.TURN_URL?.trim()),
        mailtrapConfigured: getMailtrapConfig().configured,
        mailtrapMode: getMailtrapConfig().mode,
        envPasscodeActive: adminStatus.envPasscodeActive,
      },
      relay: {
        activeRooms: rooms.size,
        totalRelayViewers,
        directClients: directClients.size,
        directAudioEnabled: nodeEngine.isAudioEnabled(),
        totalBytesRelayed,
        totalFramesRelayed,
        totalInputEventsRelayed,
        sessions,
      },
      accounts,
      telemetry: [...telemetryHistory],
      auditLog: [...auditLog],
    };
  }

  let prevSampleBytes = 0;
  let prevSampleFrames = 0;
  let prevSampleAt = Date.now();

  setInterval(() => {
    const now = Date.now();
    const dtSec = Math.max(0.5, (now - prevSampleAt) / 1000);
    let curBytes = 0;
    let curFrames = 0;
    let curViewers = 0;
    for (const room of rooms.values()) {
      curBytes += room.bytesRelayed;
      curFrames += room.framesRelayed;
      curViewers += room.viewers.size;
    }
    const deltaBytes = Math.max(0, curBytes - prevSampleBytes);
    const deltaFrames = Math.max(0, curFrames - prevSampleFrames);
    prevSampleBytes = curBytes;
    prevSampleFrames = curFrames;
    prevSampleAt = now;

    const host = sampleCurrentStatsSnapshot();
    telemetryHistory.push({
      ts: now,
      cpuPercent: host.cpuPercent,
      memPercent: host.memPercent,
      processRssMb: host.processRssMb,
      heapUsedMb: host.heapUsedMb,
      eventLoopLagMs: host.eventLoopLagMs,
      activeRooms: rooms.size,
      activeViewers: curViewers,
      directClients: directClients.size,
      relayBytesPerSec: Math.round(deltaBytes / dtSec),
      relayFramesPerSec: Math.round((deltaFrames / dtSec) * 10) / 10,
    });
    if (telemetryHistory.length > 60) {
      telemetryHistory.shift();
    }

    if (authedAdminSockets.size > 0) {
      void buildAdminOverview().then((overview) => {
        const msg = JSON.stringify({ type: 'admin:overview', overview });
        for (const adminWs of authedAdminSockets) {
          if (adminWs.readyState === WebSocket.OPEN && adminWs.bufferedAmount < 512 * 1024) {
            adminWs.send(msg);
          }
        }
      });
    }
  }, 2000);

  // Admin Console & Real-Time Monitoring REST API
  app.get('/api/admin/status', async (req, res) => {
    const status = await accountStore.getAdminStatus();
    const authHeader = req.headers.authorization;
    let unlocked = false;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      unlocked = await accountStore.verifyAdminToken(authHeader.slice(7).trim());
    }
    res.json({ ...status, unlocked });
  });

  app.post('/api/admin/claim', async (req, res) => {
    const { passcode } = (req.body ?? {}) as { passcode?: unknown };
    const result = await accountStore.claimAdminPasscode(passcode);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    recordAudit('admin', 'admin:claimed', 'Initial admin passcode claimed & hashed on server');
    res.status(201).json({ ok: true, token: result.token });
  });

  app.post('/api/admin/login', async (req, res) => {
    const { passcode } = (req.body ?? {}) as { passcode?: unknown };
    const result = await accountStore.loginAdmin(passcode);
    if (!result.ok) {
      recordAudit('admin', 'admin:login-failed', 'Rejected invalid admin sign-in attempt');
      res.status(result.status).json({ error: result.error });
      return;
    }
    recordAudit('admin', 'admin:login', 'Admin console unlocked');
    res.json({ ok: true, token: result.token });
  });

  app.post('/api/admin/logout', requireAdmin, async (_req, res) => {
    await accountStore.revokeAdminTokens();
    for (const adminWs of authedAdminSockets) {
      adminWs.close(4000, 'Admin logged out');
    }
    authedAdminSockets.clear();
    recordAudit('admin', 'admin:logout', 'Admin console locked and tokens revoked');
    res.json({ ok: true });
  });

  app.get('/api/admin/overview', requireAdmin, async (_req, res) => {
    const overview = await buildAdminOverview();
    res.json(overview);
  });

  app.post('/api/admin/sessions/:sessionId/terminate', requireAdmin, async (req, res) => {
    const rawId = typeof req.params.sessionId === 'string' ? req.params.sessionId.trim().toLowerCase() : '';
    const room = rooms.get(rawId);
    if (!room) {
      res.status(404).json({ error: 'Relay session not found.' });
      return;
    }

    await flushRoomUsage(room);
    const termMsg: ServerToClientMessage = {
      type: 'session:error',
      code: 'ADMIN_TERMINATED',
      message: 'Session terminated by server administrator.',
    };
    if (room.host) {
      sendJson(room.host.ws, termMsg);
      room.host.sessionId = null;
      room.host.role = null;
      room.host.ws.close(4008, 'Terminated by admin');
    }
    for (const viewer of room.viewers.values()) {
      sendJson(viewer.ws, termMsg);
      viewer.sessionId = null;
      viewer.role = null;
      viewer.ws.close(4008, 'Terminated by admin');
    }
    rooms.delete(rawId);
    recordAudit('admin', 'session:terminated', `Admin terminated Cloud Relay session "${rawId}"`);
    const overview = await buildAdminOverview();
    res.json({ ok: true, overview });
  });

  app.post('/api/admin/direct/disconnect', requireAdmin, async (_req, res) => {
    let closedCount = 0;
    for (const client of directClients) {
      closedCount += 1;
      client.close(4008, 'Disconnected by admin');
    }
    directClients.clear();
    nodeEngine.setAudioEnabled(false);
    recordAudit('admin', 'direct:disconnect', `Disconnected ${closedCount} Direct Loopback client(s)`);
    const overview = await buildAdminOverview();
    res.json({ ok: true, closedCount, overview });
  });

  app.post('/api/admin/users/:userId/action', requireAdmin, async (req, res) => {
    const userId = typeof req.params.userId === 'string' ? req.params.userId.trim() : '';
    const action = (req.body as { action?: unknown } | undefined)?.action;
    const validActions = new Set<AdminUserAction>([
      'grant_pro',
      'revoke_pro',
      'add_pack_10h',
      'reset_daily',
      'rotate_host_key',
      'revoke_sessions',
    ]);
    if (!userId || typeof action !== 'string' || !validActions.has(action as AdminUserAction)) {
      res.status(400).json({ error: 'Invalid user ID or admin action.' });
      return;
    }

    const result = await accountStore.adminUpdateUser(userId, action as AdminUserAction);
    if (!result.ok) {
      res.status(404).json({ error: result.error });
      return;
    }

    for (const room of rooms.values()) {
      if (room.ownerUserId === userId || room.hostUserId === userId) {
        await refreshRoomEntitlement(room);
        broadcastRoomQuota(room);
        broadcastRoomState(room);
      }
    }

    recordAudit('admin', `user:${action}`, result.detail);
    const overview = await buildAdminOverview();
    res.json({ ok: true, detail: result.detail, overview });
  });

  app.delete('/api/admin/users/:userId', requireAdmin, async (req, res) => {
    const userId = typeof req.params.userId === 'string' ? req.params.userId.trim() : '';
    if (!userId) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }

    const result = await accountStore.deleteUserById(userId);
    if (!result.ok) {
      res.status(404).json({ error: result.error });
      return;
    }

    for (const room of rooms.values()) {
      if (room.ownerUserId === userId || room.hostUserId === userId) {
        if (room.hostUserId === userId) room.hostUserId = null;
        await refreshRoomEntitlement(room);
        broadcastRoomQuota(room);
        broadcastRoomState(room);
      }
    }

    const detail = `Deleted normal user account ${result.email}`;
    recordAudit('admin', 'user:deleted', detail);
    const overview = await buildAdminOverview();
    res.json({ ok: true, detail, overview });
  });

  app.post('/api/admin/mailtrap/test', requireAdmin, async (req, res) => {
    const mailtrap = getMailtrapConfig();
    if (!mailtrap.configured) {
      res.status(503).json({ error: 'MAILTRAP_API_TOKEN is not configured on this server.' });
      return;
    }
    const rawEmail = (req.body as { email?: unknown } | undefined)?.email;
    const toEmail = typeof rawEmail === 'string' ? rawEmail.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
      res.status(400).json({ error: 'Enter a valid recipient email address.' });
      return;
    }
    const testCode = String(Math.floor(100000 + Math.random() * 900000));
    const sent = await sendVerificationCodeEmail({
      toEmail,
      toName: toEmail.split('@')[0] || 'Test User',
      code: testCode,
      expiresMinutes: 15,
    });
    if (!sent.ok) {
      recordAudit('auth', 'mailtrap:test-failed', `Confirmation email test failed for ${toEmail}: ${sent.error}`);
      res.status(502).json({ error: `Mailtrap send failed: ${sent.error}` });
      return;
    }
    recordAudit('auth', 'mailtrap:test-sent', `Sent test confirmation email to ${toEmail} (${sent.mode})`);
    res.json({
      ok: true,
      mode: sent.mode,
      fromEmail: sent.fromEmail,
      messageIds: sent.messageIds,
      toEmail,
    });
  });

  adminWss.on('connection', (ws: WebSocket) => {
    let authenticated = false;

    ws.on('message', async (raw: RawData, isBinary: boolean) => {
      if (isBinary) return;
      let msg: { type?: string; token?: string };
      try {
        msg = JSON.parse(rawDataToBuffer(raw).toString('utf8')) as { type?: string; token?: string };
      } catch {
        return;
      }
      if (msg.type === 'admin:auth') {
        const valid = await accountStore.verifyAdminToken(msg.token);
        if (!valid) {
          ws.send(JSON.stringify({ type: 'admin:error', error: 'Invalid admin token' }));
          ws.close(4001, 'Unauthorized');
          return;
        }
        authenticated = true;
        authedAdminSockets.add(ws);
        const overview = await buildAdminOverview();
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'admin:overview', overview }));
        }
        return;
      }
      if (!authenticated) {
        ws.close(4001, 'Unauthorized');
        return;
      }
      if (msg.type === 'admin:refresh') {
        const overview = await buildAdminOverview();
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'admin:overview', overview }));
        }
      }
    });

    ws.on('close', () => {
      authedAdminSockets.delete(ws);
    });
    ws.on('error', () => {
      authedAdminSockets.delete(ws);
    });
  });

  // Cloud Relay 1s quota metering & time-limit enforcement loop
  setInterval(() => {
    for (const room of rooms.values()) {
      if (!room.host || room.viewers.size === 0) continue;

      room.sessionSecondsUsed += 1;
      room.pendingUsageSec += 1;
      room.tickCounter += 1;

      const currentQuota = buildRoomQuota(room);
      const freeExpired =
        room.tier === 'free' &&
        ((currentQuota.sessionRemainingSec !== null && currentQuota.sessionRemainingSec <= 0) ||
          (currentQuota.dailyRemainingSec !== null && currentQuota.dailyRemainingSec <= 0));
      const packDepleted =
        room.tier === 'pack' &&
        (currentQuota.packSecondsRemaining <= 0 || currentQuota.packBytesRemaining <= 0);

      if (freeExpired) {
        recordAudit('relay', 'quota:exceeded', `Free limit reached on Cloud Relay session "${room.sessionId}"`);
        void (async () => {
          await flushRoomUsage(room);
          const msg: ServerToClientMessage = {
            type: 'session:error',
            code: 'QUOTA_EXCEEDED',
            message:
              'Free Cloud Relay session or daily limit reached. Upgrade to Pro or add a Top-Up Pack, or use Direct LAN (always free).',
          };
          for (const viewer of room.viewers.values()) {
            sendJson(viewer.ws, msg);
            viewer.ws.close(4003, 'Quota exceeded');
          }
          if (room.host) {
            sendJson(room.host.ws, msg);
          }
        })();
        continue;
      }

      if (packDepleted) {
        void (async () => {
          await flushRoomUsage(room);
          broadcastRoomQuota(room);
          broadcastRoomState(room);
        })();
        continue;
      }

      if (room.tickCounter % 10 === 0) {
        void (async () => {
          await flushRoomUsage(room);
          broadcastRoomQuota(room);
        })();
      } else if (
        room.tickCounter % 5 === 0 ||
        (currentQuota.sessionRemainingSec !== null && currentQuota.sessionRemainingSec <= 30)
      ) {
        broadcastRoomQuota(room);
      }
    }
  }, 1000);

  // Direct Node.js -> Remote Browser loopback broadcast loop (always free & unlimited)
  setInterval(() => {
    if (directClients.size === 0 || !nodeEngine.isDirty()) return;
    const packet = nodeEngine.encodeNextPacket();
    for (const client of directClients) {
      if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 2 * 1024 * 1024) {
        client.send(packet, { binary: true });
      }
    }
  }, 50);

  setInterval(() => {
    if (directClients.size > 0) {
      nodeEngine.markDirty();
    }
  }, 1000);

  setInterval(() => {
    if (directClients.size === 0 || !nodeEngine.isAudioEnabled()) return;
    const packet = nodeEngine.encodeAudioPacket(48000, 2, 40);
    for (const client of directClients) {
      if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 512 * 1024) {
        client.send(packet, { binary: true });
      }
    }
  }, 40);

  directWss.on('connection', (ws: WebSocket) => {
    const directFileSandbox = createDirectSandboxFileSystem(path.resolve(__dirname, 'public'));
    directClients.add(ws);
    nodeEngine.markDirty();

    sendJson(ws, {
      type: 'session:joined',
      sessionId: 'direct-node',
      role: 'viewer',
      peerId: crypto.randomUUID().slice(0, 8),
      hostConnected: true,
      viewerCount: directClients.size,
      hostLabel: `Direct Node.js ${process.version} (${process.platform})`,
      hostKind: 'nodejs-native',
      remoteControlCapable: true,
      audioCapable: true,
      audioEnabled: nodeEngine.isAudioEnabled(),
      audioOnly: false,
      quota: {
        planTier: 'pro',
        source: 'direct-lan',
        sessionRemainingSec: null,
        dailyRemainingSec: null,
        packSecondsRemaining: 0,
        packBytesRemaining: 0,
        maxFps: 60,
        maxViewers: 8,
        lockedFeatures: [],
        bytesUsedThisSession: 0,
      },
    });

    ws.send(nodeEngine.encodeNextPacket(), { binary: true });

    let directScheduleTimer: NodeJS.Timeout | null = null;
    let directScheduleTick: NodeJS.Timeout | null = null;
    let directScheduleAction: ScheduledMachineAction | null = null;
    let directScheduleEndAt = 0;
    let directWebcamTimer: NodeJS.Timeout | null = null;
    let directWebcamSeq = 0;

    const clearDirectWebcam = () => {
      if (directWebcamTimer) {
        clearInterval(directWebcamTimer);
        directWebcamTimer = null;
      }
    };

    const clearDirectSchedule = () => {
      if (directScheduleTimer) {
        clearTimeout(directScheduleTimer);
        directScheduleTimer = null;
      }
      if (directScheduleTick) {
        clearInterval(directScheduleTick);
        directScheduleTick = null;
      }
      directScheduleAction = null;
      directScheduleEndAt = 0;
    };

    const emitDirectScheduleState = (active: boolean, detail: string) => {
      const remainingSec = active ? Math.max(0, Math.ceil((directScheduleEndAt - Date.now()) / 1000)) : 0;
      sendJson(ws, {
        type: 'host:schedule-state',
        active,
        action: active ? directScheduleAction : null,
        remainingSec,
        detail,
      });
    };

    ws.on('message', (raw: RawData, isBinary: boolean) => {
      if (isBinary) return;
      let msg: ClientToServerMessage;
      try {
        msg = JSON.parse(rawDataToBuffer(raw).toString('utf8')) as ClientToServerMessage;
      } catch {
        return;
      }
      if (msg.type === 'ping') {
        sendJson(ws, { type: 'pong', ts: msg.ts, serverTs: Date.now() });
      } else if (msg.type === 'audio:toggle') {
        nodeEngine.setAudioEnabled(Boolean(msg.enabled));
        for (const client of directClients) {
          sendJson(client, {
            type: 'audio:state',
            streaming: nodeEngine.isAudioEnabled(),
            sampleRate: 48000,
            channels: 2,
            bitsPerSample: 16,
            sourceLabel: 'Node.js Loopback Synth (48 kHz Stereo)',
          });
        }
      } else if (msg.type === 'host:stats-request') {
        sendJson(ws, sampleHostStats());
      } else if (msg.type === 'host:processes-request') {
        execFile('ps', ['-eo', 'pid=,rss=,comm='], { timeout: 3000 }, (err, stdout) => {
          if (err || !stdout) {
            sendJson(ws, {
              type: 'host:processes',
              processes: [
                { pid: process.pid, name: 'node (relay)', memMb: Math.round(process.memoryUsage().rss / 1048576) },
              ],
              totalCount: 1,
              platform: `${os.platform()} ${os.arch()}`,
              ts: Date.now(),
            });
            return;
          }
          const processes: RemoteProcessInfo[] = stdout
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => {
              const match = line.match(/^(\d+)\s+(\d+)\s+(.+)$/);
              if (!match) return null;
              return {
                pid: Number(match[1]),
                memMb: Math.round((Number(match[2]) / 1024) * 10) / 10,
                name: match[3].trim(),
              };
            })
            .filter((item): item is RemoteProcessInfo => item !== null && item.pid > 0)
            .sort((a, b) => b.memMb - a.memMb);
          sendJson(ws, {
            type: 'host:processes',
            processes: processes.slice(0, 120),
            totalCount: processes.length,
            platform: `${os.platform()} ${os.arch()}`,
            ts: Date.now(),
          });
        });
      } else if (msg.type === 'host:process-kill') {
        sendJson(ws, {
          type: 'host:command-result',
          command: 'win:lock',
          ok: false,
          detail: `Loopback sandbox: terminating PID ${msg.pid} is restricted to real Node.js host agents.`,
        });
      } else if (msg.type === 'host:schedule') {
        if (msg.action === 'power:abort') {
          clearDirectSchedule();
          emitDirectScheduleState(false, 'Loopback timer cancelled.');
          return;
        }
        clearDirectSchedule();
        const delaySec = Math.max(0, Math.min(86400, Math.round(msg.delaySec || 0)));
        if (delaySec === 0) {
          emitDirectScheduleState(
            false,
            `Loopback sandbox simulated "${msg.action}" immediately (real OS execution runs on host PC agents).`,
          );
          return;
        }
        directScheduleAction = msg.action;
        directScheduleEndAt = Date.now() + delaySec * 1000;
        emitDirectScheduleState(true, `Scheduled ${msg.action} in ${delaySec}s (loopback preview)`);
        directScheduleTick = setInterval(() => {
          emitDirectScheduleState(true, `Scheduled ${msg.action} countdown active (loopback preview)`);
        }, 1000);
        directScheduleTimer = setTimeout(() => {
          const ran = directScheduleAction;
          clearDirectSchedule();
          emitDirectScheduleState(
            false,
            `Loopback timer elapsed for "${ran}". Real OS execution occurs on agent-nat.mjs / desktop-host.mjs.`,
          );
        }, delaySec * 1000);
      } else if (msg.type === 'host:command') {
        sendJson(ws, {
          type: 'host:command-result',
          command: msg.command,
          ok: true,
          detail: `Loopback preview "${msg.command}" applied (OS Win32 calls run on host PC agents).`,
        });
      } else if (msg.type === 'host:prank') {
        const tag = msg.soundId || msg.gifId || msg.preset || '';
        sendJson(ws, {
          type: 'host:command-result',
          command: msg.action,
          ok: true,
          detail: `Loopback stage rendered "${msg.action}"${tag ? ` (${tag})` : ''}. Full target-PC execution runs on desktop-host / agent-nat.`,
        });
      } else if (msg.type === 'host:devices-request') {
        const devices: RemoteDeviceInfo[] = [];
        try {
          const v4l = fs.readdirSync('/dev').filter((n) => /^video\d+$/.test(n));
          for (const v of v4l) {
            let label = `Video Capture (${v})`;
            try {
              label = fs.readFileSync(`/sys/class/video4linux/${v}/name`, 'utf8').trim() || label;
            } catch {
              // ignore
            }
            devices.push({ id: `/dev/${v}`, name: label, kind: 'camera', detail: `/dev/${v}` });
          }
        } catch {
          // ignore
        }
        devices.push({
          id: 'loopback-cam',
          name: 'Loopback Sandbox Virtual Camera (320×240)',
          kind: 'camera',
          detail: 'Simulated test stream (real webcam runs on host PC agents)',
        });
        devices.push({
          id: 'loopback-audio',
          name: 'Node.js Loopback Audio Synth',
          kind: 'audio-out',
          detail: '48 kHz Stereo PCM',
        });
        execFile('df', ['-hP'], { timeout: 2500 }, (dfErr, dfOut) => {
          if (!dfErr && dfOut) {
            const lines = dfOut.split(/\r?\n/).slice(1).filter(Boolean);
            for (const line of lines.slice(0, 6)) {
              const parts = line.trim().split(/\s+/);
              if (parts.length >= 6) {
                devices.push({
                  id: parts[0],
                  name: `${parts[5]} (${parts[0]})`,
                  kind: 'disk',
                  detail: `${parts[3]} free / ${parts[1]} (${parts[4]} used)`,
                });
              }
            }
          }
          sendJson(ws, {
            type: 'host:devices',
            devices,
            platform: `${os.platform()} ${os.arch()} (loopback)`,
            ts: Date.now(),
          });
        });
      } else if (msg.type === 'host:webcam') {
        if (msg.action === 'stop') {
          clearDirectWebcam();
          sendJson(ws, { type: 'host:webcam-state', streaming: false });
          return;
        }
        if (msg.action === 'snapshot') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(nodeEngine.encodeWebcamPacket(++directWebcamSeq), { binary: true });
          }
          sendJson(ws, {
            type: 'host:webcam-state',
            streaming: Boolean(directWebcamTimer),
            deviceId: msg.deviceId || 'loopback-cam',
            deviceName: 'Loopback Sandbox Camera (Snapshot)',
          });
          return;
        }
        clearDirectWebcam();
        const fpsCam = Math.max(2, Math.min(15, Number(msg.fps) || 10));
        directWebcamTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 1024 * 1024) {
            ws.send(nodeEngine.encodeWebcamPacket(++directWebcamSeq), { binary: true });
          }
        }, Math.round(1000 / fpsCam));
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(nodeEngine.encodeWebcamPacket(++directWebcamSeq), { binary: true });
        }
        sendJson(ws, {
          type: 'host:webcam-state',
          streaming: true,
          deviceId: msg.deviceId || 'loopback-cam',
          deviceName: 'Loopback Sandbox Virtual Camera',
        });
      } else if (msg.type === 'host:files-list-request') {
        sendJson(ws, directFileSandbox.listDirectory(msg.path));
      } else if (msg.type === 'host:file-download-request') {
        directFileSandbox.streamFile(msg.path, msg.requestId, (chunk) => {
          sendJson(ws, chunk);
        });
      } else if (msg.type === 'input:pointer') {
        nodeEngine.handlePointer(msg);
      } else if (msg.type === 'input:key') {
        nodeEngine.handleKey(msg);
      }
    });

    ws.on('close', () => {
      clearDirectSchedule();
      clearDirectWebcam();
      directClients.delete(ws);
    });
    ws.on('error', () => {
      clearDirectSchedule();
      clearDirectWebcam();
      directClients.delete(ws);
    });
  });

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/ws/direct-node') {
      directWss.handleUpgrade(request, socket, head, (ws) => {
        directWss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/admin') {
      adminWss.handleUpgrade(request, socket, head, (ws) => {
        adminWss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (pathname !== '/vite-hmr') {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const meta: ClientSocketMeta = {
      id: crypto.randomUUID().slice(0, 8),
      ws,
      sessionId: null,
      role: null,
      userId: null,
      ipKey: getClientIp(req),
    };

    ws.on('message', async (raw: RawData, isBinary: boolean) => {
      if (isBinary) {
        if (!meta.sessionId || meta.role !== 'host') return;
        const room = rooms.get(meta.sessionId);
        if (!room) return;

        const buf = rawDataToBuffer(raw);
        let pktType = 0;
        if (buf.byteLength > FRAME_HEADER_BYTES) {
          pktType = buf.readUInt8(0);
          if (room.tier === 'free') {
            if (pktType === AUDIO_PACKET_TYPE || pktType === WEBCAM_PACKET_TYPE) {
              return;
            }
            if (pktType === FRAME_PACKET_TYPE) {
              const minIntervalMs = Math.floor((1000 / Math.max(1, room.maxFps)) * 0.85);
              const now = Date.now();
              if (now - room.lastVideoFrameSentAt < minIntervalMs) {
                return;
              }
              room.lastVideoFrameSentAt = now;
            }
          }
          if (pktType === FRAME_PACKET_TYPE) {
            room.width = buf.readUInt32BE(1);
            room.height = buf.readUInt32BE(5);
            room.framesRelayed += 1;
          } else if (pktType === AUDIO_PACKET_TYPE) {
            room.audioCapable = true;
          }
        }

        room.bytesRelayed += buf.byteLength;
        if (room.viewers.size > 0) {
          room.pendingUsageBytes += buf.byteLength;
        }

        for (const viewer of room.viewers.values()) {
          if (viewer.ws.readyState === WebSocket.OPEN && viewer.ws.bufferedAmount < 2 * 1024 * 1024) {
            viewer.ws.send(buf, { binary: true });
          }
        }
        return;
      }

      let msg: ClientToServerMessage;
      try {
        msg = JSON.parse(rawDataToBuffer(raw).toString('utf8')) as ClientToServerMessage;
      } catch {
        sendJson(ws, {
          type: 'session:error',
          code: 'INVALID_JSON',
          message: 'Malformed JSON control packet.',
        });
        return;
      }

      if (msg.type === 'ping') {
        sendJson(ws, {
          type: 'pong',
          ts: msg.ts,
          serverTs: Date.now(),
        });
        return;
      }

      if (msg.type === 'session:join') {
        const cleanId = msg.sessionId.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '');
        if (cleanId.length < 3) {
          sendJson(ws, {
            type: 'session:error',
            code: 'INVALID_SESSION_ID',
            message: 'Unique Session Name must be at least 3 characters (letters, numbers, hyphens, or underscores).',
          });
          return;
        }

        const cleanPin = (msg.pin ?? '').trim();
        if (cleanPin.length < 4) {
          sendJson(ws, {
            type: 'session:error',
            code: 'PIN_REQUIRED',
            message: 'A Session PIN (at least 4 characters) is required for security.',
          });
          return;
        }

        await detachClient(meta);

        let authedUser: StoredUserDoc | null = null;
        if (msg.role === 'host' && msg.hostKey) {
          authedUser = await accountStore.findByHostKey(msg.hostKey);
        } else if (msg.authToken) {
          authedUser = await accountStore.verifyAuthToken(msg.authToken);
        }
        if (getMailtrapConfig().configured && authedUser && authedUser.emailVerified === false) {
          authedUser = null;
        }
        meta.userId = authedUser?.id ?? null;

        const cfg = getRelayPlanConfig();
        let room = rooms.get(cleanId);
        if (!room) {
          room = {
            sessionId: cleanId,
            pin: cleanPin,
            host: null,
            hostUserId: null,
            hostLabel: msg.hostLabel?.trim() || 'Desktop Host',
            hostKind: msg.hostKind ?? 'browser-display',
            remoteControlCapable: Boolean(msg.remoteControlCapable),
            audioCapable: Boolean(msg.audioCapable),
            audioEnabled: Boolean(msg.audioEnabled),
            audioOnly: Boolean(msg.audioOnly),
            monitors: Array.isArray(msg.monitors) ? msg.monitors : [],
            activeMonitorIndex: typeof msg.activeMonitorIndex === 'number' ? msg.activeMonitorIndex : 0,
            viewers: new Map(),
            framesRelayed: 0,
            bytesRelayed: 0,
            inputEventsRelayed: 0,
            width: 0,
            height: 0,
            createdAt: Date.now(),
            ownerUserId: authedUser?.id ?? null,
            anonIpKey: meta.ipKey,
            tier: 'free',
            lockedFeatures: [...FREE_LOCKED_FEATURES],
            maxFps: cfg.freeMaxFps,
            maxViewers: 1,
            sessionSecondsUsed: 0,
            sessionLimitSec: cfg.freeSessionLimitSec,
            dailyRemainingBaseSec: cfg.freeDailyLimitSec,
            packSecondsBase: 0,
            packBytesBase: 0,
            pendingUsageSec: 0,
            pendingUsageBytes: 0,
            lastVideoFrameSentAt: 0,
            tickCounter: 0,
          };
          rooms.set(cleanId, room);
          recordAudit('relay', 'room:created', `Relay room "${cleanId}" created (${msg.role}, PIN-protected)`);
        }

        if (msg.role === 'host') {
          if (room.host && room.host.ws !== ws) {
            sendJson(room.host.ws, {
              type: 'session:error',
              code: 'HOST_REPLACED',
              message: 'Another host connected to this session.',
            });
            room.host.ws.close(4001, 'Host replaced');
          }
          room.host = meta;
          room.hostUserId = authedUser?.id ?? null;
          room.anonIpKey = meta.ipKey;
          room.hostLabel = msg.hostLabel?.trim() || room.hostLabel;
          room.hostKind = msg.hostKind ?? room.hostKind;
          room.remoteControlCapable =
            msg.remoteControlCapable ?? (room.hostKind === 'nodejs-native' || room.hostKind === 'sandbox');
          room.audioCapable = Boolean(msg.audioCapable);
          room.audioEnabled = Boolean(msg.audioEnabled);
          room.audioOnly = Boolean(msg.audioOnly);
          if (Array.isArray(msg.monitors)) {
            room.monitors = msg.monitors;
          }
          if (typeof msg.activeMonitorIndex === 'number') {
            room.activeMonitorIndex = msg.activeMonitorIndex;
          }

          // PIN protection is enforced on every tier (Free, Pack, Pro)
          room.pin = cleanPin;
          await refreshRoomEntitlement(room);

          // Disconnect any pre-joined viewers whose PIN does not match the host PIN
          for (const [viewerId, viewerMeta] of room.viewers.entries()) {
            if ((viewerMeta.viewerPin ?? '') !== room.pin) {
              room.viewers.delete(viewerId);
              viewerMeta.sessionId = null;
              viewerMeta.role = null;
              sendJson(viewerMeta.ws, {
                type: 'session:error',
                code: 'INVALID_PIN',
                message: 'Incorrect session PIN for this host.',
              });
              viewerMeta.ws.close(4003, 'Invalid PIN');
            }
          }
        } else {
          if (room.pin.length > 0 && cleanPin !== room.pin) {
            sendJson(ws, {
              type: 'session:error',
              code: 'INVALID_PIN',
              message: 'Incorrect session PIN.',
            });
            return;
          }
          meta.viewerPin = cleanPin;
          room.viewers.set(meta.id, meta);
          await refreshRoomEntitlement(room);

          if (room.viewers.size > room.maxViewers) {
            room.viewers.delete(meta.id);
            await refreshRoomEntitlement(room);
            sendJson(ws, {
              type: 'session:error',
              code: 'VIEWER_LIMIT_REACHED',
              message: `Free Cloud Relay allows ${room.maxViewers} viewer per session. Upgrade to Pro or buy a Top-Up Pack for multi-viewer access.`,
            });
            return;
          }

          if (room.tier === 'free' && (room.dailyRemainingBaseSec ?? 0) <= 0) {
            room.viewers.delete(meta.id);
            await refreshRoomEntitlement(room);
            sendJson(ws, {
              type: 'session:error',
              code: 'QUOTA_EXCEEDED',
              message:
                'Free Cloud Relay daily limit reached. Upgrade to Pro, add a Top-Up Pack, or switch to Direct LAN mode.',
            });
            return;
          }
        }

        meta.sessionId = cleanId;
        meta.role = msg.role;

        sendJson(ws, {
          type: 'session:joined',
          sessionId: room.sessionId,
          role: msg.role,
          peerId: meta.id,
          hostConnected: room.host !== null,
          viewerCount: room.viewers.size,
          hostLabel: room.hostLabel,
          hostKind: room.hostKind,
          remoteControlCapable: room.remoteControlCapable,
          audioCapable: room.audioCapable,
          audioEnabled: room.audioEnabled,
          audioOnly: room.audioOnly,
          monitors: room.monitors,
          activeMonitorIndex: room.activeMonitorIndex,
          quota: buildRoomQuota(room),
        });

        broadcastRoomState(room);
        return;
      }

      if (!meta.sessionId) return;
      const room = rooms.get(meta.sessionId);
      if (!room) return;

      if (msg.type === 'session:capabilities') {
        if (meta.role !== 'host') return;
        room.remoteControlCapable = Boolean(msg.remoteControlCapable);
        if (typeof msg.audioCapable === 'boolean') room.audioCapable = msg.audioCapable;
        if (typeof msg.audioEnabled === 'boolean') room.audioEnabled = msg.audioEnabled;
        if (typeof msg.audioOnly === 'boolean') room.audioOnly = msg.audioOnly;
        if (msg.hostLabel?.trim()) {
          room.hostLabel = msg.hostLabel.trim();
        }
        if (Array.isArray(msg.monitors)) {
          room.monitors = msg.monitors;
        }
        if (typeof msg.activeMonitorIndex === 'number') {
          room.activeMonitorIndex = msg.activeMonitorIndex;
        }
        broadcastRoomState(room);
        return;
      }

      if (
        msg.type === 'input:pointer' ||
        msg.type === 'input:key' ||
        msg.type === 'monitor:select' ||
        msg.type === 'audio:toggle' ||
        msg.type === 'host:command' ||
        msg.type === 'host:prank' ||
        msg.type === 'host:stats-request' ||
        msg.type === 'host:processes-request' ||
        msg.type === 'host:process-kill' ||
        msg.type === 'host:devices-request' ||
        msg.type === 'host:files-list-request' ||
        msg.type === 'host:file-download-request' ||
        msg.type === 'host:webcam' ||
        msg.type === 'host:schedule'
      ) {
        if (meta.role !== 'viewer' || !room.host) return;

        if (room.tier === 'free') {
          let blockedFeature: string | null = null;
          if (msg.type === 'audio:toggle' && msg.enabled) blockedFeature = 'System Audio';
          else if (msg.type === 'host:webcam' && msg.action !== 'stop') blockedFeature = 'Remote Webcam';
          else if (msg.type === 'monitor:select') blockedFeature = 'Multi-Monitor Switch';
          else if (msg.type === 'host:process-kill') blockedFeature = 'Process Termination';
          else if (msg.type === 'host:schedule' && msg.action !== 'power:abort')
            blockedFeature = 'Time Interval Scheduler';
          else if (msg.type === 'host:command') blockedFeature = 'Funny / OS API FX';
          else if (msg.type === 'host:prank') blockedFeature = 'Pranks';

          if (blockedFeature) {
            sendJson(ws, {
              type: 'session:error',
              code: 'PRO_FEATURE_LOCKED',
              message: `${blockedFeature} requires Pro Monthly or a Top-Up Pack on Cloud Relay (or use Direct LAN for free).`,
            });
            return;
          }
        }

        if (msg.type === 'input:pointer' || msg.type === 'input:key') {
          room.inputEventsRelayed += 1;
        }
        sendJson(room.host.ws, {
          ...msg,
          viewerId: meta.id,
        });
        return;
      }

      if (
        (msg.type === 'host:files-list' || msg.type === 'host:file-download') &&
        meta.role === 'host'
      ) {
        if (msg.type === 'host:file-download' && msg.dataBase64) {
          const approxBytes = Math.floor((msg.dataBase64.length * 3) / 4);
          room.bytesRelayed += approxBytes;
          if (room.viewers.size > 0) {
            room.pendingUsageBytes += approxBytes;
          }
        }
        const targetViewer = msg.viewerId ? room.viewers.get(msg.viewerId) : undefined;
        if (targetViewer) {
          sendJson(targetViewer.ws, msg);
        } else {
          for (const viewer of room.viewers.values()) {
            sendJson(viewer.ws, msg);
          }
        }
        return;
      }

      if (
        (msg.type === 'host:command-result' ||
          msg.type === 'audio:state' ||
          msg.type === 'host:stats' ||
          msg.type === 'host:processes' ||
          msg.type === 'host:devices' ||
          msg.type === 'host:webcam-state' ||
          msg.type === 'host:schedule-state') &&
        meta.role === 'host'
      ) {
        if (msg.type === 'audio:state') {
          room.audioCapable = true;
          room.audioEnabled = msg.streaming;
        }
        for (const viewer of room.viewers.values()) {
          sendJson(viewer.ws, msg);
        }
        return;
      }

      if (msg.type === 'clipboard:text') {
        const textMsg: ServerToClientMessage = {
          type: 'clipboard:text',
          text: msg.text.slice(0, 16384),
          from: meta.role ?? 'viewer',
        };
        if (meta.role === 'viewer' && room.host) {
          sendJson(room.host.ws, textMsg);
        } else if (meta.role === 'host') {
          for (const viewer of room.viewers.values()) {
            sendJson(viewer.ws, textMsg);
          }
        }
        return;
      }

      if (msg.type === 'rtc:offer' || msg.type === 'rtc:answer' || msg.type === 'rtc:ice') {
        const routed: ServerToClientMessage = {
          ...msg,
          fromPeerId: meta.id,
        };
        if (meta.role === 'viewer') {
          if (room.host) {
            sendJson(room.host.ws, routed);
          }
        } else if (meta.role === 'host') {
          if (msg.toPeerId) {
            const target = room.viewers.get(msg.toPeerId);
            if (target) sendJson(target.ws, routed);
          } else {
            for (const viewer of room.viewers.values()) {
              sendJson(viewer.ws, routed);
            }
          }
        }
      }
    });

    ws.on('close', () => {
      void detachClient(meta);
    });

    ws.on('error', () => {
      void detachClient(meta);
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server, path: '/vite-hmr' },
        ...(hmrDisabled ? { hmr: false } : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        etag: true,
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          if (
            normalized.endsWith('/index.html') ||
            normalized.endsWith('/sw.js') ||
            normalized.endsWith('/registerSW.js') ||
            normalized.endsWith('/manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          } else if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`sub relay server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start sub server:', err);
  process.exit(1);
});
