import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Check,
  Circle,
  Copy,
  Disc,
  Download,
  ExternalLink,
  Keyboard,
  Lock,
  Maximize2,
  Minimize2,
  Monitor as MonitorIcon,
  MousePointer,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  Server,
  Square,
  VolumeX,
} from 'lucide-react';
import { AGENT_TEMPLATES } from '../data/architectures.ts';
import {
  decodeFramePacket,
  type HostCommandResultMessage,
  type KeyInputMessage,
  type MonitorInfo,
  type PeerRole,
  type PointerInputMessage,
  type ServerToClientMessage,
  type SessionSummary,
  type WinApiCommandId,
} from '../types/protocol.ts';

export type ConnectionMode = 'nat-relay' | 'direct-node';

interface LiveStudioViewProps {
  initialRole?: PeerRole;
  initialSessionId: string;
  initialMode?: ConnectionMode;
  initialWsUrl?: string;
  isStandaloneClient?: boolean;
  onSessionIdChange: (id: string) => void;
  onNavigateToAgents?: () => void;
}

export function LiveStudioView({
  initialSessionId,
  initialMode = 'nat-relay',
  initialWsUrl,
  isStandaloneClient = false,
  onSessionIdChange,
  onNavigateToAgents,
}: LiveStudioViewProps) {
  const defaultRelayWsUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'ws://localhost:3000/ws';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }, []);

  const defaultLoopbackWsUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'ws://localhost:3000/ws/direct-node';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws/direct-node`;
  }, []);

  const [mode, setMode] = useState<ConnectionMode>(initialMode);
  const [directWsUrl, setDirectWsUrl] = useState(initialWsUrl?.trim() || 'ws://192.168.1.50:8080/ws');
  const [sessionId, setSessionId] = useState(initialSessionId);
  const [pin, setPin] = useState('');
  const [wsState, setWsState] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Room discovery for NAT Relay mode
  const [activeSessions, setActiveSessions] = useState<SessionSummary[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  // Peer & remote screen telemetry
  const [peerId, setPeerId] = useState<string | null>(null);
  const [hostConnected, setHostConnected] = useState(false);
  const [hostLabel, setHostLabel] = useState('Remote PC');
  const [remoteControlCapable, setRemoteControlCapable] = useState(true);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [activeMonitorIndex, setActiveMonitorIndex] = useState(0);

  // Local viewer controls
  const [remoteMouseEnabled, setRemoteMouseEnabled] = useState(true);
  const [captureKeyboard, setCaptureKeyboard] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [cursorCoords, setCursorCoords] = useState<{ x: number; y: number } | null>(null);
  const [lastKeyEvent, setLastKeyEvent] = useState<string | null>(null);
  const [winApiFeedback, setWinApiFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [fpsActual, setFpsActual] = useState(0);
  const [kbpsActual, setKbpsActual] = useState(0);
  const [frameResolution, setFrameResolution] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [totalFrames, setTotalFrames] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const viewerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportShellRef = useRef<HTMLDivElement | null>(null);
  const decodingBusyRef = useRef(false);
  const lastMouseMoveSentRef = useRef(0);
  const frameCounterRef = useRef({ frames: 0, bytes: 0, windowStart: performance.now() });
  const pingIntervalRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  const clientTabUrl = useMemo(() => {
    if (typeof window === 'undefined') return '?view=studio&client=1';
    const url = new URL(window.location.href);
    url.searchParams.set('view', 'studio');
    url.searchParams.set('client', '1');
    url.searchParams.set('mode', mode);
    url.searchParams.set('session', sessionId.trim() || 'desk-main');
    if (mode === 'direct-node' && directWsUrl.trim()) {
      url.searchParams.set('ws', directWsUrl.trim());
    } else {
      url.searchParams.delete('ws');
    }
    return url.toString();
  }, [directWsUrl, mode, sessionId]);

  const natAgentTemplate = useMemo(
    () => AGENT_TEMPLATES.find((t) => t.id === 'nat-relay-agent') ?? AGENT_TEMPLATES[0],
    [],
  );

  const handleDownloadNatAgent = useCallback(() => {
    const code = natAgentTemplate.generateCode({
      port: 8080,
      wsUrl: defaultRelayWsUrl,
      sessionId: sessionId.trim() || 'desk-main',
      pin: pin.trim(),
      fps: 24,
    });
    const blob = new Blob([code], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = natAgentTemplate.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [defaultRelayWsUrl, natAgentTemplate, pin, sessionId]);

  const handleCopyNatCmd = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(`${natAgentTemplate.installCmd} && ${natAgentTemplate.runCmd}`);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  }, [natAgentTemplate]);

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
    }, 4000);
    return () => window.clearInterval(id);
  }, [fetchSessions]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const el = viewportShellRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen request rejected by browser/policy
    }
  }, []);

  const stopRecording = useCallback(() => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else if (recordStreamRef.current) {
      recordStreamRef.current.getTracks().forEach((track) => track.stop());
      recordStreamRef.current = null;
    }
    setIsRecording(false);
  }, []);

  const startRecording = useCallback(() => {
    const canvas = viewerCanvasRef.current;
    if (!canvas) {
      setErrorMsg('Video canvas is not ready for recording.');
      return;
    }
    if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      setErrorMsg('MediaRecorder or canvas captureStream is not supported in this browser.');
      return;
    }

    setErrorMsg(null);
    const preferredMimes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const mimeType = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    try {
      const stream = canvas.captureStream(30);
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 })
        : new MediaRecorder(stream);

      recordedChunksRef.current = [];
      recordStreamRef.current = stream;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          recordedChunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        setErrorMsg('Stream recording encountered a MediaRecorder error.');
        stopRecording();
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (recordStreamRef.current === stream) {
          recordStreamRef.current = null;
        }
        if (mediaRecorderRef.current === recorder) {
          mediaRecorderRef.current = null;
        }

        const chunks = recordedChunksRef.current;
        recordedChunksRef.current = [];
        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
          if (blob.size > 0) {
            const url = URL.createObjectURL(blob);
            const safeSession = (sessionId.trim() || 'remote').replace(/[^a-zA-Z0-9_-]+/g, '-');
            const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const a = document.createElement('a');
            a.href = url;
            a.download = `sub-${safeSession}-${stamp}.webm`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
        }
      };

      recorder.start(500);
      setRecordingSec(0);
      setIsRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1);
      }, 1000);
    } catch (err) {
      setErrorMsg(`Failed to start WebM recording: ${(err as Error).message}`);
    }
  }, [sessionId, stopRecording]);

  const toggleRecording = useCallback(() => {
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  }, [isRecording, startRecording, stopRecording]);

  const formatDuration = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const disconnectWs = useCallback(() => {
    stopRecording();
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
    setMonitors([]);
    setRttMs(null);
    setFpsActual(0);
    setKbpsActual(0);
  }, [stopRecording]);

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
          if (Array.isArray(msg.monitors)) setMonitors(msg.monitors);
          if (typeof msg.activeMonitorIndex === 'number') setActiveMonitorIndex(msg.activeMonitorIndex);
        } else if (msg.type === 'session:state') {
          setHostConnected(msg.hostConnected);
          setHostLabel(msg.hostLabel);
          setRemoteControlCapable(msg.remoteControlCapable);
          if (Array.isArray(msg.monitors)) setMonitors(msg.monitors);
          if (typeof msg.activeMonitorIndex === 'number') setActiveMonitorIndex(msg.activeMonitorIndex);
        } else if (msg.type === 'host:command-result') {
          const res = msg as HostCommandResultMessage;
          setWinApiFeedback({ ok: res.ok, text: res.detail });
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
            ? `Failed to connect to ${url}. Ensure desktop-host.mjs is running on your host machine and reachable on this port.`
            : 'WebSocket bridge connection failed.',
        );
      };
    },
    [defaultRelayWsUrl, disconnectWs, onSessionIdChange, pin, updateThroughputStats],
  );

  // Auto-connect to the selected real remote desktop session/host on mount
  useEffect(() => {
    if (initialMode === 'direct-node' && initialWsUrl?.trim()) {
      connectViewer('direct-node', initialWsUrl.trim());
    } else {
      connectViewer('nat-relay', initialSessionId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectMonitor = useCallback((index: number) => {
    setActiveMonitorIndex(index);
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'monitor:select', index }));
    }
  }, []);

  const emitPointer = (
    action: PointerInputMessage['action'],
    e: React.PointerEvent<HTMLCanvasElement> | React.WheelEvent<HTMLCanvasElement>,
  ) => {
    if (!remoteMouseEnabled) return;
    const ws = wsRef.current;
    const canvas = viewerCanvasRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !canvas) return;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

    if (frameResolution.w > 0 && frameResolution.h > 0) {
      setCursorCoords({
        x: Math.round(x * frameResolution.w),
        y: Math.round(y * frameResolution.h),
      });
    }

    if (action === 'move') {
      const now = performance.now();
      if (now - lastMouseMoveSentRef.current < 16) return;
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
    (
      action: 'down' | 'up',
      key: string,
      code: string,
      mods?: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean },
    ) => {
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
        metaKey: mods?.meta,
      };
      ws.send(JSON.stringify(msg));
      setLastKeyEvent(`${action === 'down' ? '↓' : '↑'} ${code || key}`);
    },
    [],
  );

  const sendWinApiCommand = useCallback((command: WinApiCommandId) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setWinApiFeedback({ ok: false, text: 'Connect to a Windows Node.js host first.' });
      return;
    }
    if (!hostConnected) {
      setWinApiFeedback({ ok: false, text: 'No host PC connected to this session yet.' });
      return;
    }
    ws.send(JSON.stringify({ type: 'host:command', command }));
    setWinApiFeedback({ ok: true, text: `Sent ${command}...` });
  }, [hostConnected]);

  // Global keyboard event listener for true remote keyboard control (keydown/keyup)
  useEffect(() => {
    if (!captureKeyboard || wsState !== 'connected') return;

    const heldKeys = new Map<string, { key: string; code: string }>();

    const isEditableTarget = (target: EventTarget | null): boolean =>
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable);

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
      heldKeys.set(e.code || e.key, { key: e.key, code: e.code });
      emitKey('down', e.key, e.code, {
        ctrl: e.ctrlKey,
        shift: e.shiftKey,
        alt: e.altKey,
        meta: e.metaKey,
      });
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
      heldKeys.delete(e.code || e.key);
      emitKey('up', e.key, e.code, {
        ctrl: e.ctrlKey,
        shift: e.shiftKey,
        alt: e.altKey,
        meta: e.metaKey,
      });
    };

    const onWindowBlur = () => {
      for (const item of heldKeys.values()) {
        emitKey('up', item.key, item.code);
      }
      heldKeys.clear();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [captureKeyboard, emitKey, wsState]);

  const waitingForRealHost = frameResolution.w === 0;

  return (
    <div className="space-y-3">
      {/* Connection Bar */}
      <div className="flex flex-col gap-2.5 rounded-lg border border-zinc-800 bg-[#0B0C0F]/90 p-3 backdrop-blur-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {/* Mode Switch */}
          <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-[#050507] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('nat-relay');
                connectViewer('nat-relay', sessionId);
              }}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'nat-relay'
                  ? 'bg-emerald-500 text-zinc-950 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Remote PC (NAT Bridge)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('direct-node');
                disconnectWs();
              }}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'direct-node'
                  ? 'bg-emerald-500 text-zinc-950 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Direct LAN Host (ws://)
            </button>
          </div>

          {mode === 'nat-relay' ? (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="relay-session-id" className="text-xs text-zinc-400">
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
                className="w-28 rounded-md border border-zinc-700 bg-[#050507] px-2.5 py-1 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
              />
              <label htmlFor="relay-pin" className="text-xs text-zinc-400">
                PIN
              </label>
              <input
                id="relay-pin"
                type="password"
                value={pin}
                placeholder="Optional"
                onChange={(e) => setPin(e.target.value)}
                className="w-24 rounded-md border border-zinc-700 bg-[#050507] px-2.5 py-1 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="direct-ws-url" className="text-xs text-zinc-400 whitespace-nowrap">
                Host WS
              </label>
              <input
                id="direct-ws-url"
                type="text"
                value={directWsUrl}
                onChange={(e) => setDirectWsUrl(e.target.value)}
                placeholder="ws://192.168.1.50:8080/ws"
                className="w-60 sm:w-72 rounded-md border border-zinc-700 bg-[#050507] px-2.5 py-1 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Live Telemetry & Connect / New Tab Actions */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums text-zinc-300">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  wsState === 'connected'
                    ? hostConnected
                      ? 'bg-emerald-400'
                      : 'bg-amber-400'
                    : wsState === 'connecting'
                      ? 'bg-amber-400'
                      : 'bg-zinc-600'
                }`}
              />
              <span className="font-sans text-zinc-200">
                {wsState === 'connected'
                  ? hostConnected
                    ? 'Streaming'
                    : 'Waiting for PC'
                  : wsState}
              </span>
            </span>
            <span className="text-zinc-600">·</span>
            <span>RTT {rttMs !== null ? `${rttMs} ms` : '—'}</span>
            <span className="text-zinc-600">·</span>
            <span>{fpsActual} fps</span>
            <span className="text-zinc-600">·</span>
            <span>{kbpsActual} KB/s</span>
          </div>

          {!isStandaloneClient && (
            <a
              href={clientTabUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900/90 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800 whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5 text-emerald-400" />
              <span>Open Client in New Tab</span>
            </a>
          )}

          {wsState === 'connected' ? (
            <button
              type="button"
              onClick={disconnectWs}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-950/50 px-3 py-1.5 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-900/60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Disconnect</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => connectViewer(mode, mode === 'direct-node' ? directWsUrl : sessionId)}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Connect</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-100">
          {errorMsg}
        </div>
      )}

      {/* Main Viewport + Sidebar */}
      <div className="grid gap-3 lg:grid-cols-12">
        <div className={isStandaloneClient ? 'lg:col-span-12' : 'lg:col-span-8'}>
          <div
            ref={viewportShellRef}
            className={`rounded-lg border border-zinc-800 bg-[#0B0C0F]/95 backdrop-blur-sm overflow-hidden flex flex-col ${
              isFullscreen ? 'h-screen w-screen rounded-none border-0 bg-black' : ''
            }`}
          >
            {/* Remote Desktop Controls Header (also available inside Fullscreen!) */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-[#0B0C0F] px-3 py-2 shrink-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
                <span className="font-medium text-zinc-100">
                  {hostConnected ? hostLabel : 'No Host PC Connected'}
                </span>
                <span className="text-zinc-600">·</span>
                <span className={hostConnected && remoteControlCapable ? 'text-emerald-400' : 'text-zinc-400'}>
                  {hostConnected && remoteControlCapable ? 'OS Mouse & Keys Active' : 'Standby'}
                </span>
                <span className="text-zinc-600">·</span>
                <span className="font-mono tabular-nums">
                  {frameResolution.w > 0 ? `${frameResolution.w}×${frameResolution.h}` : '—'}
                </span>
                {cursorCoords && (
                  <>
                    <span className="text-zinc-600">·</span>
                    <span className="font-mono tabular-nums text-emerald-400">
                      {cursorCoords.x},{cursorCoords.y}
                    </span>
                  </>
                )}
                {lastKeyEvent && (
                  <>
                    <span className="text-zinc-600">·</span>
                    <span className="font-mono text-zinc-200">{lastKeyEvent}</span>
                  </>
                )}
                <span className="text-zinc-600">·</span>
                <span className="font-mono tabular-nums">Frames: {totalFrames}</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {monitors.length > 0 && (
                  <label className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-[#050507] px-2 py-1 text-xs text-zinc-300">
                    <MonitorIcon className="h-3 w-3 text-emerald-400 shrink-0" />
                    <select
                      aria-label="Select remote monitor"
                      value={activeMonitorIndex}
                      onChange={(e) => selectMonitor(Number(e.target.value))}
                      className="bg-transparent font-mono text-xs text-zinc-100 focus:outline-none cursor-pointer"
                    >
                      {monitors.map((m) => (
                        <option key={m.index} value={m.index} className="bg-[#0B0C0F] text-zinc-100">
                          {m.name} ({m.width}×{m.height})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <button
                  type="button"
                  onClick={() => setRemoteMouseEnabled((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    remoteMouseEnabled
                      ? 'border-emerald-400 bg-emerald-500 text-zinc-950 font-semibold'
                      : 'border-zinc-700 bg-[#050507] text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <MousePointer className="h-3 w-3" />
                  <span>{remoteMouseEnabled ? 'Mouse: ON' : 'Mouse: OFF'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCaptureKeyboard((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    captureKeyboard
                      ? 'border-emerald-400 bg-emerald-500 text-zinc-950 font-semibold'
                      : 'border-zinc-700 bg-[#050507] text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  <Keyboard className="h-3 w-3" />
                  <span>{captureKeyboard ? 'Keys: ON' : 'Keys: OFF'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    emitKey('down', 'Escape', 'Escape');
                    emitKey('up', 'Escape', 'Escape');
                  }}
                  disabled={wsState !== 'connected'}
                  className="rounded border border-zinc-700 bg-[#050507] px-2 py-1 font-mono text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                >
                  Esc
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
                  className="rounded border border-zinc-700 bg-[#050507] px-2 py-1 font-mono text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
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
                  className="rounded border border-zinc-700 bg-[#050507] px-2 py-1 font-mono text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                >
                  Ctrl+V
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    toggleRecording();
                  }}
                  disabled={!isRecording && (wsState !== 'connected' || frameResolution.w === 0)}
                  title={
                    isRecording
                      ? 'Stop recording and download WebM file'
                      : 'Capture incoming remote desktop video stream as WebM'
                  }
                  className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    isRecording
                      ? 'border-rose-500 bg-rose-600/20 text-rose-200 hover:bg-rose-600/30'
                      : 'border-zinc-700 bg-[#050507] text-zinc-300 hover:border-zinc-500 hover:text-zinc-100'
                  }`}
                >
                  {isRecording ? (
                    <>
                      <Square className="h-3 w-3 fill-rose-400 text-rose-400 animate-pulse" />
                      <span className="font-mono tabular-nums">Stop · {formatDuration(recordingSec)}</span>
                    </>
                  ) : (
                    <>
                      <Circle className="h-3 w-3 fill-rose-500 text-rose-500" />
                      <span>Rec WebM</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    void toggleFullscreen();
                  }}
                  className="inline-flex items-center gap-1 rounded border border-zinc-600 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:border-emerald-400 hover:text-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                  <span>{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
                </button>
              </div>
            </div>

            {/* Canvas Stage */}
            <div
              className={`relative flex items-center justify-center bg-[#050507] ${
                isFullscreen ? 'flex-1 p-0 bg-black' : 'min-h-[400px] p-1.5'
              }`}
            >
              <canvas
                ref={viewerCanvasRef}
                tabIndex={0}
                width={1280}
                height={720}
                onPointerMove={(e) => emitPointer('move', e)}
                onPointerDown={(e) => {
                  e.currentTarget.focus();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  emitPointer('down', e);
                }}
                onPointerUp={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                  emitPointer('up', e);
                }}
                onWheel={(e) => {
                  if (remoteMouseEnabled) e.preventDefault();
                  emitPointer('wheel', e);
                }}
                onContextMenu={(e) => e.preventDefault()}
                className={`${
                  isFullscreen
                    ? 'h-full w-full border-0 rounded-none'
                    : isStandaloneClient
                      ? 'max-h-[80vh] rounded-md border border-zinc-800'
                      : 'max-h-[620px] rounded-md border border-zinc-800'
                } w-full cursor-crosshair bg-black object-contain touch-none focus:outline-none focus:border-emerald-500/60`}
              />

              {waitingForRealHost && (
                <div className="absolute inset-0 flex items-center justify-center p-4 bg-[#050507]/90">
                  <div className="w-full max-w-xl rounded-lg border border-zinc-800 bg-[#0B0C0F] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <MonitorIcon className="h-4 w-4 text-emerald-400" />
                        <h2 className="text-sm font-semibold text-zinc-100">
                          {mode === 'nat-relay'
                            ? `Waiting for Real PC on Session "${sessionId}"`
                            : 'Connect to Direct Node.js Host on Target PC'}
                        </h2>
                      </div>
                      <span className="font-mono text-[11px] text-emerald-400">
                        {wsState === 'connected' ? 'Bridge Ready' : wsState}
                      </span>
                    </div>

                    <p className="text-xs leading-relaxed text-zinc-300">
                      This web app runs in a headless cloud container with no physical monitor. To share a{' '}
                      <strong className="text-zinc-100">real full-screen desktop with OS mouse &amp; keyboard control</strong>,
                      run the native Node.js host on your Windows, macOS, or Linux machine:
                    </p>

                    {mode === 'nat-relay' ? (
                      <>
                        <div className="rounded-md border border-zinc-800 bg-[#050507] p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] text-zinc-400">
                            <span>1. Download pre-configured agent (auto-connects to this URL)</span>
                            <button
                              type="button"
                              onClick={() => void handleCopyNatCmd()}
                              className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 cursor-pointer"
                            >
                              {copiedCmd ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              <span>{copiedCmd ? 'Copied' : 'Copy Command'}</span>
                            </button>
                          </div>
                          <pre className="overflow-x-auto font-mono text-xs text-emerald-400">
                            {natAgentTemplate.installCmd} && {natAgentTemplate.runCmd}
                          </pre>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={handleDownloadNatAgent}
                              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>Download agent-nat.mjs</span>
                            </button>
                            {onNavigateToAgents && (
                              <button
                                type="button"
                                onClick={onNavigateToAgents}
                                className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                              >
                                View All Host Scripts
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setMode('direct-node');
                              setDirectWsUrl(defaultLoopbackWsUrl);
                              connectViewer('direct-node', defaultLoopbackWsUrl);
                            }}
                            className="text-[11px] text-zinc-500 hover:text-zinc-300 underline cursor-pointer"
                          >
                            Test Loopback Engine Only
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <p className="font-mono text-xs text-zinc-400">
                          Run <span className="text-emerald-400">node desktop-host.mjs</span> on your PC, enter its{' '}
                          <span className="text-zinc-200">ws://&lt;ip&gt;:8080/ws</span> above, and click Connect.
                        </p>
                        {onNavigateToAgents && (
                          <button
                            type="button"
                            onClick={onNavigateToAgents}
                            className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
                          >
                            Get desktop-host.mjs
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Session & Connection Details */}
        {!isStandaloneClient && (
          <div className="space-y-3 lg:col-span-4">
            <div className="rounded-lg border border-zinc-800 bg-[#0B0C0F]/90 p-3 space-y-2.5 backdrop-blur-sm">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-zinc-100">
                  {mode === 'nat-relay' ? 'Strict-NAT Bridge & Signaling' : 'Direct LAN Node.js Host'}
                </h2>
              </div>
              <p className="text-xs leading-relaxed text-zinc-300">
                {mode === 'nat-relay'
                  ? 'Your PC runs agent-nat.mjs, captures the full physical monitor via node-screenshots, injects OS mouse/keyboard input via koffi (DPI-aware Win32 / X11 / CoreGraphics), and bridges outbound over port 443.'
                  : 'Connects directly from this Remote Browser to desktop-host.mjs on your LAN or tunnel with zero relay hop.'}
              </p>
              <div className="border-t border-zinc-800 pt-2.5 space-y-1.5 text-xs text-zinc-400">
                <div className="flex justify-between gap-2">
                  <span className="shrink-0">Bridge WS</span>
                  <span className="font-mono text-emerald-400 truncate">{defaultRelayWsUrl}</span>
                </div>
                <div className="flex justify-between">
                  <span>Peer ID</span>
                  <span className="font-mono text-zinc-200">{peerId ?? '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span>Mouse Cadence</span>
                  <span className="font-mono text-zinc-200">60 Hz (16 ms) · Normalized [0..1]</span>
                </div>
              </div>
              {onNavigateToAgents && (
                <button
                  type="button"
                  onClick={onNavigateToAgents}
                  className="w-full rounded-md border border-zinc-700 bg-[#050507] px-3 py-1.5 text-xs font-medium text-emerald-400 hover:bg-zinc-800 cursor-pointer"
                >
                  {mode === 'nat-relay'
                    ? 'Configure & Download agent-nat.mjs →'
                    : 'Configure & Download desktop-host.mjs →'}
                </button>
              )}
            </div>

            {/* Native Windows API Remote Controls (koffi FFI on Windows Host) */}
            <div className="rounded-lg border border-zinc-800 bg-[#0B0C0F]/90 p-3 space-y-2.5 backdrop-blur-sm">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">Native Windows API Controls</h2>
                <span className="font-mono text-[11px] text-emerald-400">koffi DLL FFI</span>
              </div>
              <p className="text-[11px] leading-relaxed text-zinc-400">
                Node.js executes Win32 DLL calls directly on the Windows host (<code className="text-zinc-200">winmm.dll</code>,{' '}
                <code className="text-zinc-200">user32.dll</code>, <code className="text-zinc-200">kernel32.dll</code>).
              </p>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => sendWinApiCommand('cd:open')}
                  className="inline-flex items-center justify-center gap-1.5 rounded border border-zinc-700 bg-[#050507] px-2 py-1.5 text-xs text-zinc-200 hover:border-emerald-500/60 hover:text-emerald-300 cursor-pointer"
                >
                  <Disc className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Open CD Tray</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendWinApiCommand('cd:close')}
                  className="inline-flex items-center justify-center gap-1.5 rounded border border-zinc-700 bg-[#050507] px-2 py-1.5 text-xs text-zinc-200 hover:border-emerald-500/60 hover:text-emerald-300 cursor-pointer"
                >
                  <Disc className="h-3.5 w-3.5 text-zinc-400" />
                  <span>Close CD Tray</span>
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {([
                  ['screen:rotate-0', '0°'],
                  ['screen:rotate-90', '90°'],
                  ['screen:rotate-180', '180°'],
                  ['screen:rotate-270', '270°'],
                ] as const).map(([cmd, label]) => (
                  <button
                    key={cmd}
                    type="button"
                    onClick={() => sendWinApiCommand(cmd)}
                    className="inline-flex items-center justify-center gap-1 rounded border border-zinc-700 bg-[#050507] px-2 py-1.5 font-mono text-xs text-zinc-200 hover:border-emerald-500/60 hover:text-emerald-300 cursor-pointer"
                  >
                    <RotateCw className="h-3 w-3 text-emerald-400" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={() => sendWinApiCommand('win:lock')}
                  className="inline-flex items-center justify-center gap-1 rounded border border-zinc-700 bg-[#050507] px-2 py-1.5 text-[11px] text-zinc-200 hover:border-emerald-500/60 cursor-pointer"
                >
                  <Lock className="h-3 w-3 text-emerald-400" />
                  <span>Lock</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendWinApiCommand('win:monitor-off')}
                  className="inline-flex items-center justify-center gap-1 rounded border border-zinc-700 bg-[#050507] px-2 py-1.5 text-[11px] text-zinc-200 hover:border-emerald-500/60 cursor-pointer"
                >
                  <Power className="h-3 w-3 text-amber-400" />
                  <span>Sleep</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendWinApiCommand('win:mute')}
                  className="inline-flex items-center justify-center gap-1 rounded border border-zinc-700 bg-[#050507] px-2 py-1.5 text-[11px] text-zinc-200 hover:border-emerald-500/60 cursor-pointer"
                >
                  <VolumeX className="h-3 w-3 text-emerald-400" />
                  <span>Mute</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendWinApiCommand('win:beep')}
                  className="inline-flex items-center justify-center gap-1 rounded border border-zinc-700 bg-[#050507] px-2 py-1.5 text-[11px] text-zinc-200 hover:border-emerald-500/60 cursor-pointer"
                >
                  <Bell className="h-3 w-3 text-emerald-400" />
                  <span>Beep</span>
                </button>
              </div>

              {winApiFeedback && (
                <div
                  className={`rounded border px-2.5 py-1.5 font-mono text-[11px] ${
                    winApiFeedback.ok
                      ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-300'
                      : 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                  }`}
                >
                  {winApiFeedback.text}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-zinc-800 bg-[#0B0C0F]/90 p-3 space-y-2.5 backdrop-blur-sm">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-100">Active Remote PC Sessions</h2>
                <button
                  type="button"
                  onClick={() => void fetchSessions()}
                  className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingSessions ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {activeSessions.length === 0 ? (
                <p className="text-xs leading-relaxed text-zinc-400 py-1">
                  No Node.js hosts connected on <code className="text-emerald-400">/ws</code> yet. Download{' '}
                  <code className="text-emerald-400">agent-nat.mjs</code> and run it on your PC to appear here
                  automatically.
                </p>
              ) : (
                <div className="divide-y divide-zinc-800/80">
                  {activeSessions.map((s) => (
                    <div key={s.sessionId} className="flex items-center justify-between py-2 gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 rounded-full shrink-0 ${
                              s.hostConnected ? 'bg-emerald-400' : 'bg-amber-400'
                            }`}
                          />
                          <span className="font-mono text-xs font-medium text-zinc-100 truncate">
                            {s.sessionId}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-400 truncate">
                          {s.hostLabel}
                          {s.width > 0 ? ` · ${s.width}×${s.height}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('nat-relay');
                          setSessionId(s.sessionId);
                          connectViewer('nat-relay', s.sessionId);
                        }}
                        className="rounded border border-zinc-700 bg-[#050507] px-2.5 py-1 text-xs text-emerald-400 hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Join
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
