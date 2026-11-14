import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import type { RawData } from 'ws';
import type {
  ClientToServerMessage,
  HostSourceKind,
  MonitorInfo,
  PeerRole,
  ServerToClientMessage,
  SessionSummary,
} from './src/types/protocol.ts';
import { FRAME_HEADER_BYTES, FRAME_PACKET_TYPE } from './src/types/protocol.ts';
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
    });

    // Push immediate initial frame
    ws.send(nodeEngine.encodeNextPacket(), { binary: true });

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
      } else if (msg.type === 'input:pointer') {
        nodeEngine.handlePointer(msg);
      } else if (msg.type === 'input:key') {
        nodeEngine.handleKey(msg);
      }
    });

    ws.on('close', () => {
      directClients.delete(ws);
    });
    ws.on('error', () => {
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
        if (buf.byteLength > FRAME_HEADER_BYTES && buf.readUInt8(0) === FRAME_PACKET_TYPE) {
          room.width = buf.readUInt32BE(1);
          room.height = buf.readUInt32BE(5);
        }

        room.framesRelayed += 1;
        room.bytesRelayed += buf.byteLength;

        for (const viewer of room.viewers.values()) {
          // Drop frame for congested viewers rather than queueing unbounded memory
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
        msg.type === 'host:command'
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

      if (msg.type === 'host:command-result' && meta.role === 'host') {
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
