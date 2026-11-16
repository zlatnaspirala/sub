import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import type { RawData } from 'ws';
import type {
  ClientToServerMessage,
  HostSourceKind,
  MonitorInfo,
  PeerRole,
  RemoteDeviceInfo,
  RemoteProcessInfo,
  ScheduledMachineAction,
  ServerToClientMessage,
  SessionSummary,
} from './src/types/protocol.ts';
import { AUDIO_PACKET_TYPE, FRAME_HEADER_BYTES, FRAME_PACKET_TYPE } from './src/types/protocol.ts';
import { NodeHostEngine } from './src/server/nodeHostEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface ClientSocketMeta {
  id: string;
  ws: WebSocket;
  sessionId: string | null;
  role: PeerRole | null;
}

interface RoomState {
  sessionId: string;
  pin: string;
  host: ClientSocketMeta | null;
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
}

const rooms = new Map<string, RoomState>();

function sendJson(ws: WebSocket, payload: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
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
  };
  if (room.host) {
    sendJson(room.host.ws, stateMsg);
  }
  for (const viewer of room.viewers.values()) {
    sendJson(viewer.ws, stateMsg);
  }
}

function detachClient(meta: ClientSocketMeta): void {
  if (!meta.sessionId) return;
  const room = rooms.get(meta.sessionId);
  if (!room) {
    meta.sessionId = null;
    meta.role = null;
    return;
  }

  if (meta.role === 'host' && room.host?.id === meta.id) {
    room.host = null;
  } else if (meta.role === 'viewer') {
    room.viewers.delete(meta.id);
  }

  meta.sessionId = null;
  meta.role = null;

  if (!room.host && room.viewers.size === 0) {
    rooms.delete(room.sessionId);
  } else {
    broadcastRoomState(room);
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

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      activeSessions: rooms.size,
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

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  const directWss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  const nodeEngine = new NodeHostEngine();
  const sampleHostStats = createOsStatsSampler();
  const directClients = new Set<WebSocket>();

  // Direct Node.js -> Remote Browser broadcast loop (dirty-frame driven + 1s clock tick)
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

  // Direct Node.js loopback PCM audio broadcast loop (40 ms chunks when enabled)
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
    });

    // Push immediate initial frame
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
        sendJson(ws, {
          type: 'host:command-result',
          command: msg.action,
          ok: true,
          detail: `Loopback sandbox received "${msg.action}"${msg.soundId ? ` (${msg.soundId})` : ''}. Full OS execution runs on desktop-host / agent-nat.`,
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
    } else if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket) => {
    const meta: ClientSocketMeta = {
      id: crypto.randomUUID().slice(0, 8),
      ws,
      sessionId: null,
      role: null,
    };

    ws.on('message', (raw: RawData, isBinary: boolean) => {
      if (isBinary) {
        if (!meta.sessionId || meta.role !== 'host') return;
        const room = rooms.get(meta.sessionId);
        if (!room) return;

        const buf = rawDataToBuffer(raw);
        if (buf.byteLength > FRAME_HEADER_BYTES) {
          const pktType = buf.readUInt8(0);
          if (pktType === FRAME_PACKET_TYPE) {
            room.width = buf.readUInt32BE(1);
            room.height = buf.readUInt32BE(5);
            room.framesRelayed += 1;
          } else if (pktType === AUDIO_PACKET_TYPE) {
            room.audioCapable = true;
          }
        }

        room.bytesRelayed += buf.byteLength;

        for (const viewer of room.viewers.values()) {
          // Drop frame/audio chunk for congested viewers rather than queueing unbounded memory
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
        if (!cleanId) {
          sendJson(ws, {
            type: 'session:error',
            code: 'INVALID_SESSION_ID',
            message: 'Session ID must contain letters, numbers, hyphens, or underscores.',
          });
          return;
        }

        detachClient(meta);

        let room = rooms.get(cleanId);
        if (!room) {
          room = {
            sessionId: cleanId,
            pin: (msg.pin ?? '').trim(),
            host: null,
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
          };
          rooms.set(cleanId, room);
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
          room.pin = (msg.pin ?? '').trim();
          room.host = meta;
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
        } else {
          if (room.pin.length > 0 && (msg.pin ?? '').trim() !== room.pin) {
            sendJson(ws, {
              type: 'session:error',
              code: 'INVALID_PIN',
              message: 'Incorrect session PIN.',
            });
            return;
          }
          room.viewers.set(meta.id, meta);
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
        msg.type === 'host:webcam' ||
        msg.type === 'host:schedule'
      ) {
        if (meta.role !== 'viewer' || !room.host) return;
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
      detachClient(meta);
    });

    ws.on('error', () => {
      detachClient(meta);
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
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
