import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  MousePointer,
  Play,
  RefreshCw,
  Server,
  Square,
} from 'lucide-react';
import {
  decodeFramePacket,
  type KeyInputMessage,
  type PeerRole,
  type PointerInputMessage,
  type ServerToClientMessage,
  type SessionSummary,
} from '../types/protocol.ts';

interface LiveStudioViewProps {
  initialRole?: PeerRole;
  initialSessionId: string;
  onSessionIdChange: (id: string) => void;
  onNavigateToAgents?: () => void;
}

type ConnectionMode = 'direct-node' | 'nat-relay';

export function LiveStudioView({
  initialSessionId,
  onSessionIdChange,
  onNavigateToAgents,
}: LiveStudioViewProps) {
  const defaultDirectWsUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'ws://localhost:3000/ws/direct-node';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws/direct-node`;
  }, []);

  const defaultRelayWsUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'ws://localhost:3000/ws';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }, []);

  const [mode, setMode] = useState<ConnectionMode>('direct-node');
  const [directWsUrl, setDirectWsUrl] = useState(defaultDirectWsUrl);
  const [sessionId, setSessionId] = useState(initialSessionId);
  const [pin, setPin] = useState('');
  const [wsState, setWsState] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Room discovery for NAT Relay mode
  const [activeSessions, setActiveSessions] = useState<SessionSummary[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  // Peer telemetry
  const [peerId, setPeerId] = useState<string | null>(null);
  const [hostConnected, setHostConnected] = useState(false);
  const [hostLabel, setHostLabel] = useState('Node.js Host');
  const [remoteControlCapable, setRemoteControlCapable] = useState(true);
  const [captureKeyboard, setCaptureKeyboard] = useState(false);
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [fpsActual, setFpsActual] = useState(0);
  const [kbpsActual, setKbpsActual] = useState(0);
  const [frameResolution, setFrameResolution] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [totalFrames, setTotalFrames] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const viewerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const decodingBusyRef = useRef(false);
  const lastMouseMoveSentRef = useRef(0);
  const frameCounterRef = useRef({ frames: 0, bytes: 0, windowStart: performance.now() });
  const pingIntervalRef = useRef<number | null>(null);

  const fetchSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await fetch('/api/sessions');
      if (res.ok) {
        const data = (await res.json()) as { sessions: SessionSummary[] };
        setActiveSessions(data.sessions);
      }
    } catch {
      // Ignore transient errors
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    void fetchSessions();
    const id = window.setInterval(() => {
      void fetchSessions();
    }, 5000);
    return () => window.clearInterval(id);
  }, [fetchSessions]);

  const disconnectWs = useCallback(() => {
    if (pingIntervalRef.current !== null) {
      window.clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setWsState('disconnected');
    setPeerId(null);
    setHostConnected(false);
    setRttMs(null);
    setFpsActual(0);
    setKbpsActual(0);
  }, []);

  useEffect(() => {
    return () => {
      disconnectWs();
    };
  }, [disconnectWs]);

  const updateThroughputStats = useCallback((bytesAdded: number) => {
    const now = performance.now();
    const bucket = frameCounterRef.current;
    bucket.frames += 1;
    bucket.bytes += bytesAdded;
    const elapsed = (now - bucket.windowStart) / 1000;
    if (elapsed >= 1) {
      setFpsActual(Math.round(bucket.frames / elapsed));
      setKbpsActual(Math.round(bucket.bytes / 1024 / elapsed));
      bucket.frames = 0;
      bucket.bytes = 0;
      bucket.windowStart = now;
    }
  }, []);

  const connectViewer = useCallback(
    (targetMode: ConnectionMode, targetUrlOrSession: string) => {
      disconnectWs();
      setErrorMsg(null);
      setTotalFrames(0);
      setFrameResolution({ w: 0, h: 0 });
      setWsState('connecting');

      const url = targetMode === 'direct-node' ? targetUrlOrSession.trim() : defaultRelayWsUrl;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        setWsState('disconnected');
        setErrorMsg(`Invalid WebSocket URL: ${url}`);
        return;
      }

      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        setWsState('connected');
        if (targetMode === 'nat-relay') {
          const cleanSession =
            targetUrlOrSession.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '') || 'desk-main';
          setSessionId(cleanSession);
          onSessionIdChange(cleanSession);
          ws.send(
            JSON.stringify({
              type: 'session:join',
              sessionId: cleanSession,
              role: 'viewer',
              pin: pin.trim(),
            }),
          );
        }

        pingIntervalRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
          }
        }, 2000);
        ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      };

      ws.onmessage = async (event) => {
        if (event.data instanceof ArrayBuffer) {
          const packet = decodeFramePacket(event.data);
          if (!packet) return;

          updateThroughputStats(event.data.byteLength);
          setFrameResolution({ w: packet.width, h: packet.height });
          setTotalFrames((n) => n + 1);

          if (decodingBusyRef.current) return;
          decodingBusyRef.current = true;
          try {
            const copy = new Uint8Array(packet.payload.byteLength);
            copy.set(packet.payload);
            const blob = new Blob([copy]);
            const bitmap = await createImageBitmap(blob);
            const canvas = viewerCanvasRef.current;
            if (canvas) {
              if (canvas.width !== packet.width || canvas.height !== packet.height) {
                canvas.width = packet.width;
                canvas.height = packet.height;
              }
              const ctx = canvas.getContext('2d');
              ctx?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            }
            bitmap.close();
          } catch {
            // Skip malformed frame
          } finally {
            decodingBusyRef.current = false;
          }
          return;
        }

        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerToClientMessage;
        } catch {
          return;
        }

        if (msg.type === 'pong') {
          setRttMs(Math.max(1, Date.now() - msg.ts));
        } else if (msg.type === 'session:joined') {
          setPeerId(msg.peerId);
          setHostConnected(msg.hostConnected);
          setHostLabel(msg.hostLabel);
          setRemoteControlCapable(msg.remoteControlCapable);
        } else if (msg.type === 'session:state') {
          setHostConnected(msg.hostConnected);
          setHostLabel(msg.hostLabel);
          setRemoteControlCapable(msg.remoteControlCapable);
        } else if (msg.type === 'session:error') {
          setErrorMsg(msg.message);
        }
      };

      ws.onclose = () => {
        setWsState('disconnected');
        setHostConnected(false);
      };

      ws.onerror = () => {
        setErrorMsg(
          targetMode === 'direct-node'
            ? `Failed to connect to ${url}. Ensure desktop-host.mjs is running (or test with the built-in Node.js Host Engine URL).`
            : 'WebSocket relay connection failed.',
        );
      };
    },
    [defaultRelayWsUrl, disconnectWs, onSessionIdChange, pin, updateThroughputStats],
  );

  // Auto-connect to the built-in Node.js Direct Host Engine on mount so Node -> Remote Browser works immediately
  useEffect(() => {
    connectViewer('direct-node', defaultDirectWsUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const emitPointer = (
    action: PointerInputMessage['action'],
    e: React.PointerEvent<HTMLCanvasElement> | React.WheelEvent<HTMLCanvasElement>,
  ) => {
    const ws = wsRef.current;
    const canvas = viewerCanvasRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !canvas) return;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

    if (action === 'move') {
      const now = performance.now();
      if (now - lastMouseMoveSentRef.current < 32) return;
      lastMouseMoveSentRef.current = now;
    }

    const payload: PointerInputMessage = {
      type: 'input:pointer',
      action,
      x,
      y,
      button: 'button' in e ? e.button : 0,
      deltaY: 'deltaY' in e ? e.deltaY : undefined,
    };
    ws.send(JSON.stringify(payload));
  };

  const emitKey = useCallback(
    (action: 'down' | 'up', key: string, code: string, mods?: { ctrl?: boolean; shift?: boolean; alt?: boolean }) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const msg: KeyInputMessage = {
        type: 'input:key',
        action,
        key,
        code,
        ctrlKey: mods?.ctrl,
        shiftKey: mods?.shift,
        altKey: mods?.alt,
      };
      ws.send(JSON.stringify(msg));
    },
    [],
  );

  useEffect(() => {
    if (!captureKeyboard || wsState !== 'connected') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      emitKey('down', e.key, e.code, { ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey });
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      emitKey('up', e.key, e.code, { ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey });
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [captureKeyboard, emitKey, wsState]);

  return (
    <div className="space-y-6">
      {/* Connection Bar */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          {/* Mode Switch */}
          <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('direct-node');
                connectViewer('direct-node', directWsUrl);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'direct-node' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Direct Node &rarr; Browser
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('nat-relay');
                disconnectWs();
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'nat-relay' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Signaling &amp; NAT Bridge
            </button>
          </div>

          {mode === 'direct-node' ? (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="direct-ws-url" className="text-xs text-slate-400 whitespace-nowrap">
                Node Host WS
              </label>
              <input
                id="direct-ws-url"
                type="text"
                value={directWsUrl}
                onChange={(e) => setDirectWsUrl(e.target.value)}
                className="w-64 sm:w-80 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              {directWsUrl !== defaultDirectWsUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setDirectWsUrl(defaultDirectWsUrl);
                    connectViewer('direct-node', defaultDirectWsUrl);
                  }}
                  className="text-xs text-sky-400 hover:text-sky-300 cursor-pointer whitespace-nowrap"
                >
                  Use Built-in Node Engine
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="relay-session-id" className="text-xs text-slate-400">
                Session
              </label>
              <input
                id="relay-session-id"
                type="text"
                value={sessionId}
                onChange={(e) => {
                  setSessionId(e.target.value);
                  onSessionIdChange(e.target.value);
                }}
                className="w-32 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              <label htmlFor="relay-pin" className="text-xs text-slate-400">
                PIN
              </label>
              <input
                id="relay-pin"
                type="password"
                value={pin}
                placeholder="Optional"
                onChange={(e) => setPin(e.target.value)}
                className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Live Telemetry & Connect Button */}
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  wsState === 'connected'
                    ? 'bg-emerald-500'
                    : wsState === 'connecting'
                      ? 'bg-amber-500'
                      : 'bg-slate-600'
                }`}
              />
              <span className="font-sans capitalize text-slate-200">{wsState}</span>
            </span>
            <span className="text-slate-600">·</span>
            <span>RTT {rttMs !== null ? `${rttMs} ms` : '—'}</span>
            <span className="text-slate-600">·</span>
            <span>{fpsActual} fps</span>
            <span className="text-slate-600">·</span>
            <span>{kbpsActual} KB/s</span>
          </div>

          {wsState === 'connected' ? (
            <button
              type="button"
              onClick={disconnectWs}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3.5 py-2 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-900/60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Disconnect</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => connectViewer(mode, mode === 'direct-node' ? directWsUrl : sessionId)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Connect</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-sm text-amber-100">
          {errorMsg}
        </div>
      )}

      {/* Main Viewport + Info Sidebar */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                <span>{hostConnected ? hostLabel : 'Waiting for Node.js Host'}</span>
                <span className="text-slate-600">·</span>
                <span className={hostConnected && remoteControlCapable ? 'text-emerald-400' : 'text-slate-400'}>
                  {hostConnected && remoteControlCapable ? 'OS Controls Ready' : 'Idle'}
                </span>
                <span className="text-slate-600">·</span>
                <span className="font-mono tabular-nums">
                  {frameResolution.w > 0 ? `${frameResolution.w}×${frameResolution.h}` : '—'}
                </span>
                <span className="text-slate-600">·</span>
                <span className="font-mono tabular-nums">Frames: {totalFrames}</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCaptureKeyboard((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    captureKeyboard
                      ? 'border-sky-500 bg-sky-600 text-white'
                      : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <Keyboard className="h-3.5 w-3.5" />
                  <span>{captureKeyboard ? 'Keyboard Captured' : 'Capture Keyboard'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    emitKey('down', 'Escape', 'Escape');
                    emitKey('up', 'Escape', 'Escape');
                  }}
                  disabled={wsState !== 'connected'}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  Esc
                </button>
                <button
                  type="button"
                  onClick={() => {
                    emitKey('down', 'Tab', 'Tab');
                    emitKey('up', 'Tab', 'Tab');
                  }}
                  disabled={wsState !== 'connected'}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  Tab
                </button>
                <button
                  type="button"
                  onClick={() => {
                    emitKey('down', 'Control', 'ControlLeft', { ctrl: true });
                    emitKey('down', 'c', 'KeyC', { ctrl: true });
                    emitKey('up', 'c', 'KeyC', { ctrl: true });
                    emitKey('up', 'Control', 'ControlLeft');
                  }}
                  disabled={wsState !== 'connected'}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  Ctrl+C
                </button>
                <button
                  type="button"
                  onClick={() => {
                    emitKey('down', 'Control', 'ControlLeft', { ctrl: true });
                    emitKey('down', 'v', 'KeyV', { ctrl: true });
                    emitKey('up', 'v', 'KeyV', { ctrl: true });
                    emitKey('up', 'Control', 'ControlLeft');
                  }}
                  disabled={wsState !== 'connected'}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  Ctrl+V
                </button>
              </div>
            </div>

            <div className="relative flex min-h-[380px] items-center justify-center bg-slate-950 p-3">
              <canvas
                ref={viewerCanvasRef}
                width={800}
                height={450}
                onPointerMove={(e) => emitPointer('move', e)}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  emitPointer('down', e);
                }}
                onPointerUp={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                  emitPointer('up', e);
                }}
                onWheel={(e) => emitPointer('wheel', e)}
                onContextMenu={(e) => e.preventDefault()}
                className="max-h-[580px] w-full cursor-crosshair rounded-lg border border-slate-800 bg-black object-contain touch-none"
              />

              {frameResolution.w === 0 && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                  <MousePointer className="h-6 w-6 text-slate-500" />
                  <p className="mt-2 text-sm font-medium text-slate-300">
                    {wsState === 'connected'
                      ? 'Connected to Node.js host — awaiting binary frame...'
                      : 'Click Connect to view a Node.js host stream.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Architecture Explanation + Active NAT Sessions */}
        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                {mode === 'direct-node' ? 'Active: Direct Node.js -> Browser' : 'Signaling & Strict-NAT Bridge'}
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-slate-300">
              {mode === 'direct-node'
                ? 'There is no Host browser tab here. Node.js on the server renders the RGBA framebuffer, encodes PNG frames using node:zlib, pushes binary WebSocket packets straight to this browser, and processes mouse drags, clicks, and keystrokes inside Node.js.'
                : 'For strict NAT / zero open ports: your PC connects outbound to this Signaling & Bridge Server over port 443 (WSS). Supports both WebRTC SDP/ICE signaling and WSS binary frame bridging.'}
            </p>
            <div className="border-t border-slate-800 pt-3 space-y-2 text-xs text-slate-400">
              <div className="flex justify-between gap-2">
                <span className="shrink-0">Bridge WS</span>
                <span className="font-mono text-sky-300 truncate">{defaultRelayWsUrl}</span>
              </div>
              <div className="flex justify-between">
                <span>Peer ID</span>
                <span className="font-mono text-slate-200">{peerId ?? '—'}</span>
              </div>
              <div className="flex justify-between">
                <span>Packet Format</span>
                <span className="font-mono text-slate-200">0x01 · 13B hdr + img</span>
              </div>
            </div>
            {onNavigateToAgents && (
              <button
                type="button"
                onClick={onNavigateToAgents}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-sky-400 hover:bg-slate-800 cursor-pointer"
              >
                {mode === 'direct-node'
                  ? 'Download desktop-host.mjs for Your PC →'
                  : 'Download agent-nat.mjs & signaling-bridge.mjs →'}
              </button>
            )}
          </div>

          {mode === 'nat-relay' && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-100">Active NAT Sessions</h2>
                <button
                  type="button"
                  onClick={() => void fetchSessions()}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingSessions ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {activeSessions.length === 0 ? (
                <p className="text-xs leading-relaxed text-slate-400 py-1">
                  No reverse-connected Node.js hosts on <code className="text-sky-300">/ws</code> yet. Run{' '}
                  <code className="text-sky-300">agent-nat.mjs</code> on your machine or switch to{' '}
                  <strong className="text-slate-200">Direct Node &rarr; Browser</strong>.
                </p>
              ) : (
                <div className="divide-y divide-slate-800/80">
                  {activeSessions.map((s) => (
                    <div key={s.sessionId} className="flex items-center justify-between py-2.5 gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 rounded-full shrink-0 ${
                              s.hostConnected ? 'bg-emerald-500' : 'bg-amber-500'
                            }`}
                          />
                          <span className="font-mono text-xs font-medium text-slate-100 truncate">
                            {s.sessionId}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400 truncate">
                          {s.hostLabel}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSessionId(s.sessionId);
                          connectViewer('nat-relay', s.sessionId);
                        }}
                        className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-sky-400 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Join
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
