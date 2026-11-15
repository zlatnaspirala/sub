import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Check,
  Circle,
  Copy,
  Cpu,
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
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AGENT_TEMPLATES } from '../data/architectures.ts';
import {
  AUDIO_PACKET_TYPE,
  decodeAudioPacket,
  decodeFramePacket,
  type AudioStateMessage,
  type HostCommandResultMessage,
  type HostStatsMessage,
  type KeyInputMessage,
  type MonitorInfo,
  type PeerRole,
  type PointerInputMessage,
  type ServerToClientMessage,
  type SessionSummary,
  type WinApiCommandId,
} from '../types/protocol.ts';

export type ConnectionMode = 'nat-relay' | 'direct-node';
type MobileStudioTab = 'screen' | 'winapi' | 'audio' | 'net' | 'sessions';

interface LatencySample {
  id: number;
  rtt: number | null;
  at: number;
}

const MAX_PING_HISTORY = 32;
const PING_INTERVAL_MS = 1000;
const PING_TIMEOUT_MS = 4000;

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
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [audioVolume, setAudioVolume] = useState(80);
  const [audioCapable, setAudioCapable] = useState(false);
  const [audioOnlyHost, setAudioOnlyHost] = useState(false);
  const [hostAudioStreaming, setHostAudioStreaming] = useState(false);
  const [audioFormatLabel, setAudioFormatLabel] = useState('Standby · 48 kHz Stereo');
  const [audioLevel, setAudioLevel] = useState(0);
  const [audioKbps, setAudioKbps] = useState(0);
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [latencyHistory, setLatencyHistory] = useState<LatencySample[]>([]);
  const [diagnosticsEnabled, setDiagnosticsEnabled] = useState(false);
  const [hostStats, setHostStats] = useState<HostStatsMessage | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [fpsActual, setFpsActual] = useState(0);
  const [kbpsActual, setKbpsActual] = useState(0);
  const [frameResolution, setFrameResolution] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [totalFrames, setTotalFrames] = useState(0);
  const [mobileTab, setMobileTab] = useState<MobileStudioTab>('screen');

  const wsRef = useRef<WebSocket | null>(null);
  const viewerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportShellRef = useRef<HTMLDivElement | null>(null);
  const decodingBusyRef = useRef(false);
  const lastMouseMoveSentRef = useRef(0);
  const frameCounterRef = useRef({ frames: 0, bytes: 0, windowStart: performance.now() });
  const pingIntervalRef = useRef<number | null>(null);
  const pingSeqRef = useRef(0);
  const pendingPingsRef = useRef<Map<number, number>>(new Map());
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const audioEnabledRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioGainRef = useRef<GainNode | null>(null);
  const audioAnalyserRef = useRef<AnalyserNode | null>(null);
  const audioRecordDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const nextAudioTimeRef = useRef(0);
  const audioThroughputRef = useRef({ bytes: 0, windowStart: performance.now() });
  const audioMeterRafRef = useRef<number | null>(null);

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

  const audioAgentTemplate = useMemo(
    () => AGENT_TEMPLATES.find((t) => t.id === 'audio-only-agent') ?? AGENT_TEMPLATES[0],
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

  const handleDownloadAudioAgent = useCallback(() => {
    const code = audioAgentTemplate.generateCode({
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
    a.download = audioAgentTemplate.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [audioAgentTemplate, defaultRelayWsUrl, pin, sessionId]);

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
      const videoStream = canvas.captureStream(30);
      const audioTracks =
        audioEnabledRef.current && audioRecordDestRef.current
          ? audioRecordDestRef.current.stream.getAudioTracks()
          : [];
      const stream = new MediaStream([...videoStream.getVideoTracks(), ...audioTracks]);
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

  const sendPing = useCallback((socket?: WebSocket | null) => {
    const ws = socket ?? wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    const nowPerf = performance.now();
    const expiredIds: number[] = [];
    for (const [id, sentAt] of pendingPingsRef.current.entries()) {
      if (nowPerf - sentAt > PING_TIMEOUT_MS) {
        expiredIds.push(id);
      }
    }
    if (expiredIds.length > 0) {
      for (const id of expiredIds) {
        pendingPingsRef.current.delete(id);
      }
      setLatencyHistory((prev) => [
        ...prev.slice(-(MAX_PING_HISTORY - expiredIds.length)),
        ...expiredIds.map((id) => ({ id, rtt: null, at: Date.now() })),
      ]);
    }

    pingSeqRef.current = (pingSeqRef.current + 1) % 1000;
    const token = Date.now() * 1000 + pingSeqRef.current;
    pendingPingsRef.current.set(token, nowPerf);
    ws.send(JSON.stringify({ type: 'ping', ts: token }));
  }, []);

  const ensureAudioPipeline = useCallback(async () => {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      setErrorMsg('Web Audio API (AudioContext) is not supported in this browser.');
      return null;
    }

    let ctx = audioCtxRef.current;
    if (!ctx) {
      try {
        ctx = new Ctor({ sampleRate: 48000 });
      } catch {
        ctx = new Ctor();
      }
      const gain = ctx.createGain();
      gain.gain.value = audioVolume / 100;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      const recDest = ctx.createMediaStreamDestination();

      gain.connect(analyser);
      analyser.connect(ctx.destination);
      analyser.connect(recDest);

      audioCtxRef.current = ctx;
      audioGainRef.current = gain;
      audioAnalyserRef.current = analyser;
      audioRecordDestRef.current = recDest;
    }

    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx;
  }, [audioVolume]);

  const stopAudioMeter = useCallback(() => {
    if (audioMeterRafRef.current !== null) {
      cancelAnimationFrame(audioMeterRafRef.current);
      audioMeterRafRef.current = null;
    }
    setAudioLevel(0);
    setAudioKbps(0);
  }, []);

  const toggleAudio = useCallback(async () => {
    const next = !audioEnabledRef.current;
    if (next) {
      const ctx = await ensureAudioPipeline();
      if (!ctx) return;
      nextAudioTimeRef.current = ctx.currentTime + 0.04;
      if (audioGainRef.current) {
        audioGainRef.current.gain.setTargetAtTime(audioVolume / 100, ctx.currentTime, 0.015);
      }
    } else if (audioGainRef.current && audioCtxRef.current) {
      audioGainRef.current.gain.setTargetAtTime(0, audioCtxRef.current.currentTime, 0.015);
      stopAudioMeter();
    }

    audioEnabledRef.current = next;
    setAudioEnabled(next);

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'audio:toggle', enabled: next }));
    }
  }, [audioVolume, ensureAudioPipeline, stopAudioMeter]);

  useEffect(() => {
    if (audioGainRef.current && audioCtxRef.current && audioEnabled) {
      audioGainRef.current.gain.setTargetAtTime(audioVolume / 100, audioCtxRef.current.currentTime, 0.02);
    }
  }, [audioEnabled, audioVolume]);

  useEffect(() => {
    if (!audioEnabled) {
      stopAudioMeter();
      return;
    }
    const analyser = audioAnalyserRef.current;
    if (!analyser) return;
    const buf = new Uint8Array(analyser.fftSize);
    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      let sumSq = 0;
      for (let i = 0; i < buf.length; i += 1) {
        const norm = (buf[i] - 128) / 128;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / buf.length);
      setAudioLevel(Math.min(100, Math.round(rms * 240)));
      audioMeterRafRef.current = requestAnimationFrame(tick);
    };
    audioMeterRafRef.current = requestAnimationFrame(tick);
    return () => {
      if (audioMeterRafRef.current !== null) {
        cancelAnimationFrame(audioMeterRafRef.current);
        audioMeterRafRef.current = null;
      }
    };
  }, [audioEnabled, stopAudioMeter]);

  const disconnectWs = useCallback(() => {
    stopRecording();
    stopAudioMeter();
    audioEnabledRef.current = false;
    setAudioEnabled(false);
    setHostAudioStreaming(false);
    setAudioCapable(false);
    setAudioOnlyHost(false);
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      audioGainRef.current = null;
      audioAnalyserRef.current = null;
      audioRecordDestRef.current = null;
    }
    if (pingIntervalRef.current !== null) {
      window.clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
    pendingPingsRef.current.clear();
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setWsState('disconnected');
    setPeerId(null);
    setHostConnected(false);
    setMonitors([]);
    setRttMs(null);
    setLatencyHistory([]);
    setDiagnosticsEnabled(false);
    setHostStats(null);
    setCpuHistory([]);
    setFpsActual(0);
    setKbpsActual(0);
  }, [stopAudioMeter, stopRecording]);

  useEffect(() => {
    return () => {
      disconnectWs();
    };
  }, [disconnectWs]);

  const requestHostStats = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'host:stats-request' }));
  }, []);

  useEffect(() => {
    if (!diagnosticsEnabled || wsState !== 'connected' || !hostConnected) return;
    requestHostStats();
    const timer = window.setInterval(requestHostStats, 1500);
    return () => window.clearInterval(timer);
  }, [diagnosticsEnabled, hostConnected, requestHostStats, wsState]);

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
          sendPing(ws);
        }, PING_INTERVAL_MS);
        sendPing(ws);
      };

      ws.onmessage = async (event) => {
        if (event.data instanceof ArrayBuffer) {
          if (event.data.byteLength <= 13) return;
          const pktType = new DataView(event.data).getUint8(0);

          if (pktType === AUDIO_PACKET_TYPE) {
            const audioPkt = decodeAudioPacket(event.data);
            if (!audioPkt) return;

            setAudioCapable(true);
            setHostAudioStreaming(true);
            setAudioFormatLabel(`${Math.round(audioPkt.sampleRate / 1000)} kHz · ${audioPkt.channels === 1 ? 'Mono' : 'Stereo'} PCM`);

            const nowPerf = performance.now();
            const bucket = audioThroughputRef.current;
            bucket.bytes += event.data.byteLength;
            const elapsed = (nowPerf - bucket.windowStart) / 1000;
            if (elapsed >= 1) {
              setAudioKbps(Math.round((bucket.bytes * 8) / 1000 / elapsed));
              bucket.bytes = 0;
              bucket.windowStart = nowPerf;
            }

            const ctx = audioCtxRef.current;
            const gain = audioGainRef.current;
            if (!audioEnabledRef.current || !ctx || !gain || ctx.state !== 'running') return;

            const bytesPerSample = audioPkt.bitsPerSample === 32 ? 4 : 2;
            const frameCount = Math.floor(audioPkt.payload.byteLength / (audioPkt.channels * bytesPerSample));
            if (frameCount <= 0) return;

            const pcmView = new DataView(
              audioPkt.payload.buffer,
              audioPkt.payload.byteOffset,
              audioPkt.payload.byteLength,
            );
            const audioBuf = ctx.createBuffer(audioPkt.channels, frameCount, audioPkt.sampleRate);
            for (let ch = 0; ch < audioPkt.channels; ch += 1) {
              const out = audioBuf.getChannelData(ch);
              for (let i = 0; i < frameCount; i += 1) {
                const byteOff = (i * audioPkt.channels + ch) * bytesPerSample;
                out[i] =
                  bytesPerSample === 4
                    ? pcmView.getFloat32(byteOff, true)
                    : pcmView.getInt16(byteOff, true) / 32768;
              }
            }

            const src = ctx.createBufferSource();
            src.buffer = audioBuf;
            src.connect(gain);

            const now = ctx.currentTime;
            if (nextAudioTimeRef.current < now + 0.01) {
              nextAudioTimeRef.current = now + 0.04;
            } else if (nextAudioTimeRef.current > now + 0.35) {
              nextAudioTimeRef.current = now + 0.08;
            }
            src.start(nextAudioTimeRef.current);
            nextAudioTimeRef.current += audioBuf.duration;
            return;
          }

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
          const sentPerf = pendingPingsRef.current.get(msg.ts);
          pendingPingsRef.current.delete(msg.ts);
          const measuredRtt =
            sentPerf !== undefined
              ? Math.max(1, Math.round(performance.now() - sentPerf))
              : Math.max(1, Math.round(Date.now() - msg.ts));
          setRttMs(measuredRtt);
          setLatencyHistory((prev) => [
            ...prev.slice(-(MAX_PING_HISTORY - 1)),
            { id: msg.ts, rtt: measuredRtt, at: Date.now() },
          ]);
        } else if (msg.type === 'session:joined') {
          setPeerId(msg.peerId);
          setHostConnected(msg.hostConnected);
          setHostLabel(msg.hostLabel);
          setRemoteControlCapable(msg.remoteControlCapable);
          setAudioCapable(Boolean(msg.audioCapable));
          setHostAudioStreaming(Boolean(msg.audioEnabled));
          setAudioOnlyHost(Boolean(msg.audioOnly));
          if (Array.isArray(msg.monitors)) setMonitors(msg.monitors);
          if (typeof msg.activeMonitorIndex === 'number') setActiveMonitorIndex(msg.activeMonitorIndex);
        } else if (msg.type === 'session:state') {
          setHostConnected(msg.hostConnected);
          setHostLabel(msg.hostLabel);
          setRemoteControlCapable(msg.remoteControlCapable);
          setAudioCapable(Boolean(msg.audioCapable));
          setHostAudioStreaming(Boolean(msg.audioEnabled));
          setAudioOnlyHost(Boolean(msg.audioOnly));
          if (Array.isArray(msg.monitors)) setMonitors(msg.monitors);
          if (typeof msg.activeMonitorIndex === 'number') setActiveMonitorIndex(msg.activeMonitorIndex);
        } else if (msg.type === 'audio:state') {
          const aState = msg as AudioStateMessage;
          setAudioCapable(true);
          setHostAudioStreaming(aState.streaming);
          if (aState.sourceLabel) {
            setAudioFormatLabel(aState.sourceLabel);
          }
          if (aState.error) {
            setErrorMsg(aState.error);
          }
        } else if (msg.type === 'host:command-result') {
          const res = msg as HostCommandResultMessage;
          setWinApiFeedback({ ok: res.ok, text: res.detail });
        } else if (msg.type === 'host:stats') {
          setHostStats(msg);
          setCpuHistory((prev) => [...prev.slice(-19), msg.cpuPercent]);
        } else if (msg.type === 'session:error') {
          setErrorMsg(msg.message);
        }
      };

      ws.onclose = () => {
        if (pingIntervalRef.current !== null) {
          window.clearInterval(pingIntervalRef.current);
          pingIntervalRef.current = null;
        }
        pendingPingsRef.current.clear();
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
    [defaultRelayWsUrl, disconnectWs, onSessionIdChange, pin, sendPing, updateThroughputStats],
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

  const latencyStats = useMemo(() => {
    const valid = latencyHistory.filter((s): s is LatencySample & { rtt: number } => s.rtt !== null);
    const lost = latencyHistory.length - valid.length;
    const lossPct = latencyHistory.length > 0 ? Math.round((lost / latencyHistory.length) * 100) : 0;

    if (valid.length === 0) {
      return {
        min: null as number | null,
        max: null as number | null,
        avg: null as number | null,
        jitter: null as number | null,
        lossPct,
        scaleCeiling: 120,
        tier:
          wsState === 'connected'
            ? {
                label: 'PROBING',
                bars: 0,
                textClass: 'text-amber-300',
                barClass: 'bg-amber-400',
                summary: 'Measuring initial WebSocket round-trip samples...',
              }
            : {
                label: 'OFFLINE',
                bars: 0,
                textClass: 'text-zinc-500',
                barClass: 'bg-zinc-600',
                summary: 'Connect to measure live WebSocket ping, jitter, and packet loss.',
              },
      };
    }

    let min = Infinity;
    let max = 0;
    let sum = 0;
    let jitterSum = 0;

    for (let i = 0; i < valid.length; i += 1) {
      const v = valid[i].rtt;
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
      if (i > 0) {
        jitterSum += Math.abs(v - valid[i - 1].rtt);
      }
    }

    const avg = Math.round(sum / valid.length);
    const jitter = valid.length > 1 ? Math.round(jitterSum / (valid.length - 1)) : 0;
    const latest = rttMs ?? valid[valid.length - 1].rtt;
    const scaleCeiling = Math.max(100, Math.ceil((max * 1.2) / 20) * 20);

    let tier = {
      label: 'OPTIMAL',
      bars: 4,
      textClass: 'text-emerald-400',
      barClass: 'bg-emerald-400',
      summary: 'Low RTT & minimal jitter — 60 Hz mouse & keystrokes respond near-instantly.',
    };

    if (lossPct > 10 || latest > 180 || jitter > 60) {
      tier = {
        label: 'POOR',
        bars: 1,
        textClass: 'text-rose-400',
        barClass: 'bg-rose-400',
        summary: 'High latency or dropped probes — expect input lag; lower stream FPS or switch to LAN.',
      };
    } else if (latest > 95 || jitter > 35 || lossPct > 0) {
      tier = {
        label: 'FAIR',
        bars: 2,
        textClass: 'text-amber-400',
        barClass: 'bg-amber-400',
        summary: 'Elevated latency/jitter — desktop viewing steady, rapid cursor drags slightly delayed.',
      };
    } else if (latest > 45 || jitter > 18) {
      tier = {
        label: 'GOOD',
        bars: 3,
        textClass: 'text-emerald-300',
        barClass: 'bg-emerald-400',
        summary: 'Healthy bridge connection — responsive mouse/keyboard and smooth frame pacing.',
      };
    }

    return {
      min,
      max,
      avg,
      jitter,
      lossPct,
      scaleCeiling,
      tier,
    };
  }, [latencyHistory, rttMs, wsState]);

  const waitingForRealHost = frameResolution.w === 0;

  return (
    <div className="space-y-2.5 md:space-y-3">
      {/* Connection Bar — matches Sub7 2.1.5 top ip/uin + port + connect strip */}
      <div className="sub7-panel flex flex-col gap-2 p-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
          {/* Mode Switch */}
          <div className="sub7-well grid grid-cols-2 sm:flex items-center gap-1 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('nat-relay');
                connectViewer('nat-relay', sessionId);
              }}
              className={`min-h-[36px] sm:min-h-0 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'nat-relay'
                  ? 'sub7-btn-active font-semibold'
                  : 'sub7-nav-btn'
              }`}
            >
              <span className="sm:hidden">NAT Bridge</span>
              <span className="hidden sm:inline">Remote PC (NAT Bridge)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('direct-node');
                disconnectWs();
              }}
              className={`min-h-[36px] sm:min-h-0 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'direct-node'
                  ? 'sub7-btn-active font-semibold'
                  : 'sub7-nav-btn'
              }`}
            >
              <span className="sm:hidden">Direct WS</span>
              <span className="hidden sm:inline">Direct LAN Host (ws://)</span>
            </button>
          </div>

          {mode === 'nat-relay' ? (
            <div className="flex items-center gap-2">
              <label htmlFor="relay-session-id" className="text-xs text-zinc-300 shrink-0">
                Session:
              </label>
              <input
                id="relay-session-id"
                type="text"
                value={sessionId}
                onChange={(e) => {
                  setSessionId(e.target.value);
                  onSessionIdChange(e.target.value);
                }}
                className="sub7-well min-w-0 flex-1 sm:flex-none sm:w-28 min-h-[36px] sm:min-h-0 px-2.5 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
              />
              <label htmlFor="relay-pin" className="text-xs text-zinc-300 shrink-0">
                PIN:
              </label>
              <input
                id="relay-pin"
                type="password"
                value={pin}
                placeholder="Optional"
                onChange={(e) => setPin(e.target.value)}
                className="sub7-well w-20 sm:w-24 min-h-[36px] sm:min-h-0 px-2.5 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
              />
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <label htmlFor="direct-ws-url" className="text-xs text-zinc-300 whitespace-nowrap shrink-0">
                Host WS:
              </label>
              <input
                id="direct-ws-url"
                type="text"
                value={directWsUrl}
                onChange={(e) => setDirectWsUrl(e.target.value)}
                placeholder="ws://192.168.1.50:8080/ws"
                className="sub7-well min-w-0 flex-1 sm:flex-none sm:w-72 min-h-[36px] sm:min-h-0 px-2.5 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Live Telemetry & Connect / New Tab Actions */}
        <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2.5">
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-zinc-200">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 ${
                  wsState === 'connected'
                    ? hostConnected
                      ? 'bg-emerald-400'
                      : 'bg-amber-400'
                    : wsState === 'connecting'
                      ? 'bg-amber-400'
                      : 'bg-zinc-600'
                }`}
              />
              <span className="font-sans text-white">
                {wsState === 'connected'
                  ? hostConnected
                    ? 'Streaming'
                    : 'Waiting'
                  : wsState}
              </span>
            </span>
            <span className="text-[#7f8794]">·</span>
            <span className="inline-flex items-center gap-1" title={latencyStats.tier.summary}>
              <span className="inline-flex items-end gap-[2px] h-3" aria-hidden="true">
                {[1, 2, 3, 4].map((bar) => (
                  <span
                    key={bar}
                    style={{ height: `${bar * 3}px` }}
                    className={`w-[3px] transition-colors ${
                      bar <= latencyStats.tier.bars ? latencyStats.tier.barClass : 'bg-zinc-700'
                    }`}
                  />
                ))}
              </span>
              <span className={latencyStats.tier.textClass}>
                {rttMs !== null ? `${rttMs} ms` : '— ms'}
              </span>
            </span>
            <span className="text-[#7f8794]">·</span>
            <span>{fpsActual} fps</span>
            <span className="hidden sm:inline text-[#7f8794]">·</span>
            <span className="hidden sm:inline">{kbpsActual} KB/s</span>
          </div>

          {!isStandaloneClient && (
            <a
              href={clientTabUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:inline-flex sub7-btn items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5 text-[#9ba3ff]" />
              <span>Open Client in New Tab</span>
            </a>
          )}

          {wsState === 'connected' ? (
            <button
              type="button"
              onClick={disconnectWs}
              className="sub7-btn inline-flex min-h-[38px] sm:min-h-0 items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#7dd3fc] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Disconnect</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => connectViewer(mode, mode === 'direct-node' ? directWsUrl : sessionId)}
              className="sub7-btn-active inline-flex min-h-[38px] sm:min-h-0 items-center gap-1.5 px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Connect</span>
            </button>
          )}
        </div>
      </div>

      {/* Mobile Section Tabs (compact 5-tab strip; hidden on lg+ desktop) */}
      {!isStandaloneClient && (
        <div className="lg:hidden grid grid-cols-5 gap-1">
          {(
            [
              ['screen', 'Screen'],
              ['winapi', 'Win32'],
              ['audio', 'Audio'],
              ['net', 'Net'],
              ['sessions', activeSessions.length > 0 ? `Hosts (${activeSessions.length})` : 'Hosts'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMobileTab(id)}
              className={`min-h-[38px] px-1 py-1 text-[11px] font-semibold whitespace-nowrap truncate cursor-pointer ${
                mobileTab === id ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {errorMsg && (
        <div className="sub7-panel border-amber-400 bg-black px-3 py-2 text-xs text-amber-200">
          {errorMsg}
        </div>
      )}

      {/* Main Viewport + Sidebar */}
      <div className="grid gap-3 lg:grid-cols-12">
        <div
          className={
            isStandaloneClient
              ? 'lg:col-span-12'
              : `lg:col-span-8 ${mobileTab === 'screen' ? 'block' : 'hidden lg:block'}`
          }
        >
          <div
            ref={viewportShellRef}
            className={`sub7-panel overflow-hidden flex flex-col ${
              isFullscreen ? 'h-screen w-screen border-0 bg-black' : ''
            }`}
          >
            {/* Remote Desktop Controls Header (also available inside Fullscreen!) */}
            <div className="sub7-titlebar flex flex-wrap items-center justify-between gap-2 px-3 py-2 shrink-0">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs text-zinc-100">
                <span className="font-semibold text-white">
                  {hostConnected ? hostLabel : 'No Host'}
                </span>
                <span className="hidden sm:inline text-[#7dd3fc]/60">·</span>
                <span className={`hidden sm:inline ${hostConnected && remoteControlCapable ? 'text-[#7dd3fc] font-semibold' : 'text-zinc-200'}`}>
                  {hostConnected && remoteControlCapable ? 'OS Mouse & Keys Active' : 'Standby'}
                </span>
                <span className="text-[#7dd3fc]/60">·</span>
                <span className="font-mono tabular-nums">
                  {frameResolution.w > 0 ? `${frameResolution.w}×${frameResolution.h}` : '—'}
                </span>
                {cursorCoords && (
                  <>
                    <span className="text-[#7dd3fc]/60">·</span>
                    <span className="font-mono tabular-nums text-[#7dd3fc]">
                      {cursorCoords.x},{cursorCoords.y}
                    </span>
                  </>
                )}
                {lastKeyEvent && (
                  <>
                    <span className="text-[#7dd3fc]/60">·</span>
                    <span className="font-mono text-white">{lastKeyEvent}</span>
                  </>
                )}
                <span className="hidden sm:inline text-[#7dd3fc]/60">·</span>
                <span className="hidden sm:inline font-mono tabular-nums">Frames: {totalFrames}</span>
                <span className="text-[#7dd3fc]/60">·</span>
                <span className={`inline-flex items-center gap-1 font-mono tabular-nums ${latencyStats.tier.textClass}`}>
                  <Activity className="h-3 w-3 shrink-0" />
                  <span>{rttMs !== null ? `${rttMs}ms` : '—'}</span>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {monitors.length > 0 && (
                  <label className="sub7-well inline-flex items-center gap-1 px-2 py-1 text-xs text-zinc-200">
                    <MonitorIcon className="h-3 w-3 text-[#38bdf8] shrink-0" />
                    <select
                      aria-label="Select remote monitor"
                      value={activeMonitorIndex}
                      onChange={(e) => selectMonitor(Number(e.target.value))}
                      className="bg-black font-mono text-xs text-white focus:outline-none cursor-pointer"
                    >
                      {monitors.map((m) => (
                        <option key={m.index} value={m.index} className="bg-black text-white">
                          {m.name} ({m.width}×{m.height})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    void toggleAudio();
                  }}
                  disabled={wsState !== 'connected'}
                  title={
                    audioEnabled
                      ? 'Mute Web Audio playback and stop host audio capture'
                      : 'Enable Web Audio API playback & request host system audio stream'
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    audioEnabled ? 'sub7-btn-active font-semibold' : 'sub7-btn'
                  }`}
                >
                  {audioEnabled ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
                  <span>{audioEnabled ? 'Audio: ON' : 'Audio: OFF'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setRemoteMouseEnabled((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    remoteMouseEnabled ? 'sub7-btn-active font-semibold' : 'sub7-btn'
                  }`}
                >
                  <MousePointer className="h-3 w-3" />
                  <span>{remoteMouseEnabled ? 'Mouse: ON' : 'Mouse: OFF'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCaptureKeyboard((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    captureKeyboard ? 'sub7-btn-active font-semibold' : 'sub7-btn'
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
                  className="sub7-btn px-2 py-1 font-mono text-xs disabled:opacity-40 cursor-pointer"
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
                  className="sub7-btn px-2 py-1 font-mono text-xs disabled:opacity-40 cursor-pointer"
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
                  className="sub7-btn px-2 py-1 font-mono text-xs disabled:opacity-40 cursor-pointer"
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
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    isRecording ? 'sub7-btn-active font-semibold' : 'sub7-btn'
                  }`}
                >
                  {isRecording ? (
                    <>
                      <Square className="h-3 w-3 fill-rose-500 text-rose-500 animate-pulse" />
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
                  className="sub7-btn inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                  <span>{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
                </button>
              </div>
            </div>

            {/* Canvas Stage */}
            <div
              className={`relative flex items-center justify-center bg-black ${
                isFullscreen ? 'flex-1 p-0' : 'min-h-[290px] md:min-h-[400px] p-1.5'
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
                    ? 'h-full w-full border-0'
                    : isStandaloneClient
                      ? 'max-h-[80vh] border border-[#0284c7]'
                      : 'max-h-[620px] border border-[#0284c7]'
                } w-full cursor-crosshair bg-black object-contain touch-none focus:outline-none focus:border-[#737dff]`}
              />

              {waitingForRealHost && hostConnected && audioOnlyHost ? (
                <div className="absolute inset-0 flex items-center justify-center p-4 bg-black/95">
                  <div className="sub7-panel w-full max-w-md overflow-hidden">
                    <div className="sub7-titlebar flex items-center justify-between gap-2 px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        {audioEnabled ? (
                          <Volume2 className="h-4 w-4 text-[#7dd3fc] animate-pulse" />
                        ) : (
                          <VolumeX className="h-4 w-4 text-zinc-300" />
                        )}
                        <div>
                          <h2 className="text-sm font-semibold text-white">{hostLabel}</h2>
                          <p className="font-mono text-[11px] text-[#7dd3fc]">
                            Audio-Only Mode · {audioFormatLabel}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-xs tabular-nums text-white">
                        {audioKbps > 0 ? `${audioKbps} kbps` : hostAudioStreaming ? 'PCM Ready' : 'Idle'}
                      </span>
                    </div>

                    <div className="bg-black p-4 space-y-4">
                      <div className="sub7-well p-3 space-y-2">
                        <div className="flex items-end justify-between gap-1 h-12">
                          {Array.from({ length: 24 }).map((_, idx) => {
                            const threshold = ((idx + 1) / 24) * 100;
                            const active = audioEnabled && audioLevel >= threshold * 0.7;
                            const barH = audioEnabled
                              ? Math.max(16, Math.min(100, audioLevel * (0.5 + ((idx % 5) * 0.14))))
                              : 14;
                            return (
                              <div
                                key={idx}
                                style={{ height: `${barH}%` }}
                                className={`flex-1 transition-all duration-75 ${
                                  active ? 'bg-[#38bdf8]' : 'bg-zinc-800'
                                }`}
                              />
                            );
                          })}
                        </div>
                        <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                          <span>Web Audio API (AudioContext 48 kHz)</span>
                          <span>Level {audioLevel}%</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void toggleAudio()}
                          className={`flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold cursor-pointer ${
                            audioEnabled ? 'sub7-btn text-[#7dd3fc]' : 'sub7-btn-active'
                          }`}
                        >
                          {audioEnabled ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                          <span>{audioEnabled ? 'Mute System Audio' : 'Listen via Web Audio'}</span>
                        </button>
                        <label className="flex items-center gap-2 text-xs font-mono text-zinc-200">
                          <span>Vol</span>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            value={audioVolume}
                            onChange={(e) => setAudioVolume(Number(e.target.value))}
                            className="w-20 accent-[#737dff] cursor-pointer"
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                waitingForRealHost && (
                  <div className="absolute inset-0 flex items-center justify-center p-4 bg-black/92">
                    <div className="sub7-panel w-full max-w-xl overflow-hidden">
                      <div className="sub7-titlebar flex items-center justify-between gap-2 px-3.5 py-2">
                        <div className="flex items-center gap-2">
                          <MonitorIcon className="h-4 w-4 text-[#7dd3fc]" />
                          <h2 className="text-sm font-semibold text-white">
                            {mode === 'nat-relay'
                              ? `Waiting for Real PC on Session "${sessionId}"`
                              : 'Connect to Direct Node.js Host on Target PC'}
                          </h2>
                        </div>
                        <span className="font-mono text-[11px] text-[#7dd3fc]">
                          {wsState === 'connected' ? 'Bridge Ready' : wsState}
                        </span>
                      </div>

                      <div className="bg-[#06407a] p-3 md:p-4 space-y-2.5 md:space-y-3">
                        <p className="md:hidden text-xs text-zinc-100">
                          Run Node.js host agent on target PC:
                        </p>
                        <p className="hidden md:block text-xs leading-relaxed text-zinc-100">
                          This web app runs in a headless cloud container with no physical monitor. To share a{' '}
                          <strong className="text-white">real full-screen desktop with OS mouse &amp; keyboard control</strong>{' '}
                          (or <strong className="text-white">audio-only system sound</strong>), run a Node.js host on your PC:
                        </p>

                        {mode === 'nat-relay' ? (
                          <>
                            <div className="sub7-well p-2.5 space-y-1.5">
                              <div className="flex items-center justify-between text-[11px] text-zinc-300">
                                <span>
                                  <span className="md:hidden">Install &amp; run</span>
                                  <span className="hidden md:inline">1. Download pre-configured agent (auto-connects to this URL)</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleCopyNatCmd()}
                                  className="inline-flex items-center gap-1 text-[#38bdf8] hover:text-[#7dd3fc] cursor-pointer"
                                >
                                  {copiedCmd ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                                  <span>{copiedCmd ? 'Copied' : 'Copy Command'}</span>
                                </button>
                              </div>
                              <pre className="overflow-x-auto font-mono text-xs text-[#38bdf8]">
                                {natAgentTemplate.installCmd} && {natAgentTemplate.runCmd}
                              </pre>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={handleDownloadNatAgent}
                                  className="sub7-btn-active inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                  <span>Download agent-nat.mjs</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={handleDownloadAudioAgent}
                                  className="sub7-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium cursor-pointer"
                                >
                                  <Volume2 className="h-3.5 w-3.5 text-[#38bdf8]" />
                                  <span>Download audio-host.mjs</span>
                                </button>
                                {onNavigateToAgents && (
                                  <button
                                    type="button"
                                    onClick={onNavigateToAgents}
                                    className="sub7-btn px-3 py-1.5 text-xs font-medium cursor-pointer"
                                  >
                                    All Host Scripts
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
                                className="text-[11px] text-[#7dd3fc] hover:text-white underline cursor-pointer"
                              >
                                Test Loopback Engine Only
                              </button>
                            </div>
                          </>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <p className="font-mono text-xs text-zinc-100">
                              Run <span className="text-[#7dd3fc]">node desktop-host.mjs</span> or{' '}
                              <span className="text-[#7dd3fc]">node audio-host.mjs --direct</span> on your PC, enter{' '}
                              <span className="text-white">ws://&lt;ip&gt;:8080/ws</span> above, and click Connect.
                            </p>
                            {onNavigateToAgents && (
                              <button
                                type="button"
                                onClick={onNavigateToAgents}
                                className="sub7-btn-active px-3 py-1.5 text-xs font-semibold cursor-pointer"
                              >
                                Get Host Scripts
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Session & Connection Details */}
        {!isStandaloneClient && (
          <div className="space-y-3 lg:col-span-4">
            <div className={`sub7-panel overflow-hidden ${mobileTab === 'sessions' ? 'block' : 'hidden lg:block'}`}>
              <div className="sub7-titlebar flex items-center gap-2 px-3 py-2">
                <Server className="h-4 w-4 text-[#7dd3fc]" />
                <h2 className="text-sm font-semibold text-white">
                  {mode === 'nat-relay' ? 'Strict-NAT Bridge' : 'Direct LAN Host'}
                </h2>
              </div>
              <div className="bg-black p-3 space-y-2.5">
                <p className="hidden md:block text-xs leading-relaxed text-zinc-300">
                  {mode === 'nat-relay'
                    ? 'Your PC runs agent-nat.mjs, captures the full physical monitor via node-screenshots, injects OS mouse/keyboard input via koffi (DPI-aware Win32 / X11 / CoreGraphics), and bridges outbound over port 443.'
                    : 'Connects directly from this Remote Browser to desktop-host.mjs on your LAN or tunnel with zero relay hop.'}
                </p>
                <div className="md:border-t md:border-[#0284c7]/50 md:pt-2.5 space-y-1.5 text-xs text-zinc-400">
                  <div className="flex justify-between gap-2">
                    <span className="shrink-0">Bridge WS</span>
                    <span className="font-mono text-[#38bdf8] truncate">{defaultRelayWsUrl}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Peer ID</span>
                    <span className="font-mono text-white">{peerId ?? '—'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Mouse Cadence</span>
                    <span className="font-mono text-white">60 Hz (16 ms)</span>
                  </div>
                </div>
                {onNavigateToAgents && (
                  <button
                    type="button"
                    onClick={onNavigateToAgents}
                    className="sub7-btn w-full min-h-[38px] md:min-h-0 px-3 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    {mode === 'nat-relay'
                      ? 'Configure agent-nat.mjs →'
                      : 'Configure desktop-host.mjs →'}
                  </button>
                )}
              </div>
            </div>

            {/* Host System Audio (Web Audio API + Audio-Only Build) */}
            <div className={`sub7-panel overflow-hidden ${mobileTab === 'audio' ? 'block' : 'hidden lg:block'}`}>
              <div className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2">
                <div className="flex items-center gap-2">
                  {audioEnabled ? (
                    <Volume2 className="h-4 w-4 text-[#7dd3fc]" />
                  ) : (
                    <VolumeX className="h-4 w-4 text-zinc-200" />
                  )}
                  <h2 className="text-sm font-semibold text-white">Host System Audio</h2>
                </div>
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    audioEnabled && hostAudioStreaming
                      ? 'text-[#7dd3fc]'
                      : audioEnabled
                        ? 'text-amber-300'
                        : 'text-zinc-300'
                  }`}
                >
                  {audioEnabled ? (hostAudioStreaming ? 'PLAYING' : 'LISTENING') : 'MUTED'}
                </span>
              </div>

              <div className="bg-black p-3 space-y-2.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      void toggleAudio();
                    }}
                    disabled={wsState !== 'connected'}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                      audioEnabled ? 'sub7-btn-active' : 'sub7-btn'
                    }`}
                  >
                    {audioEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                    <span>{audioEnabled ? 'Audio Stream: ON' : 'Enable Web Audio'}</span>
                  </button>

                  <div className="flex-1 space-y-1">
                    <div className="flex justify-between font-mono text-[10px] text-zinc-300">
                      <span>Gain {audioVolume}%</span>
                      <span>{audioKbps > 0 ? `${audioKbps} kbps` : audioCapable ? '0x02 PCM' : 'Standby'}</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Remote audio volume"
                      min={0}
                      max={100}
                      value={audioVolume}
                      onChange={(e) => setAudioVolume(Number(e.target.value))}
                      className="w-full h-1.5 accent-[#737dff] cursor-pointer"
                    />
                  </div>
                </div>

                {/* Live RMS Meter */}
                <div className="space-y-1">
                  <div className="sub7-well h-2 w-full overflow-hidden">
                    <div
                      style={{ width: `${audioEnabled ? audioLevel : 0}%` }}
                      className="h-full bg-[#38bdf8] transition-all duration-75"
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span className="truncate font-mono">{audioFormatLabel}</span>
                    <button
                      type="button"
                      onClick={handleDownloadAudioAgent}
                      className="font-mono text-[#38bdf8] hover:text-[#7dd3fc] underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      audio-host.mjs
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Real-Time Network Latency (Ping) Monitor */}
            <div className={`sub7-panel overflow-hidden ${mobileTab === 'net' ? 'block' : 'hidden lg:block'}`}>
              <div className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2">
                <div className="flex items-center gap-2">
                  <Activity className={`h-4 w-4 ${latencyStats.tier.textClass}`} />
                  <h2 className="text-sm font-semibold text-white">Network Latency (Ping)</h2>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`font-mono text-[11px] font-semibold ${latencyStats.tier.textClass}`}>
                    {latencyStats.tier.label}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      sendPing();
                    }}
                    disabled={wsState !== 'connected'}
                    className="sub7-btn px-2 py-0.5 font-mono text-[11px] disabled:opacity-40 cursor-pointer"
                  >
                    Ping
                  </button>
                </div>
              </div>

              <div className="bg-black p-3 space-y-2.5">
                {/* Rolling 32-sample RTT Bar Chart */}
                <div className="sub7-well p-2 space-y-1">
                  <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                    <span>1s probe · {latencyHistory.length}/{MAX_PING_HISTORY} samples</span>
                    <span>0–{latencyStats.scaleCeiling} ms</span>
                  </div>
                  <svg
                    viewBox="0 0 320 64"
                    className="h-16 w-full overflow-visible"
                    role="img"
                    aria-label="Real-time WebSocket ping latency history"
                  >
                    {/* 50ms & 120ms reference lines */}
                    {[50, 120].map((refMs) => {
                      if (refMs >= latencyStats.scaleCeiling) return null;
                      const y = 64 - (refMs / latencyStats.scaleCeiling) * 60;
                      return (
                        <line
                          key={refMs}
                          x1={0}
                          y1={y}
                          x2={320}
                          y2={y}
                          stroke={refMs === 50 ? 'rgba(56,189,248,0.28)' : 'rgba(245,158,11,0.28)'}
                          strokeDasharray="3 3"
                          strokeWidth={1}
                        />
                      );
                    })}

                    {Array.from({ length: MAX_PING_HISTORY }).map((_, idx) => {
                      const offset = MAX_PING_HISTORY - latencyHistory.length;
                      const sample = idx >= offset ? latencyHistory[idx - offset] : null;
                      const x = idx * 10 + 1;
                      if (!sample) {
                        return (
                          <rect
                            key={idx}
                            x={x}
                            y={60}
                            width={7}
                            height={4}
                            fill="rgba(127,135,148,0.35)"
                          />
                        );
                      }
                      if (sample.rtt === null) {
                        return (
                          <rect
                            key={sample.id}
                            x={x}
                            y={8}
                            width={7}
                            height={56}
                            fill="rgba(244,63,94,0.75)"
                          />
                        );
                      }
                      const clamped = Math.min(sample.rtt, latencyStats.scaleCeiling);
                      const barHeight = Math.max(4, (clamped / latencyStats.scaleCeiling) * 60);
                      const y = 64 - barHeight;
                      const fill =
                        sample.rtt <= 45
                          ? '#10b981'
                          : sample.rtt <= 95
                            ? '#38bdf8'
                            : sample.rtt <= 180
                              ? '#f59e0b'
                              : '#ef4444';
                      return (
                        <rect
                          key={sample.id}
                          x={x}
                          y={y}
                          width={7}
                          height={barHeight}
                          fill={fill}
                        >
                          <title>{`${sample.rtt} ms`}</title>
                        </rect>
                      );
                    })}
                  </svg>
                </div>

                <div className="grid grid-cols-4 gap-1.5 font-mono tabular-nums">
                  <div className="sub7-well px-2 py-1.5">
                    <div className="text-[10px] text-zinc-400">CURRENT</div>
                    <div className={`text-xs font-semibold ${latencyStats.tier.textClass}`}>
                      {rttMs !== null ? `${rttMs} ms` : '—'}
                    </div>
                  </div>
                  <div className="sub7-well px-2 py-1.5">
                    <div className="text-[10px] text-zinc-400">AVG</div>
                    <div className="text-xs font-semibold text-white">
                      {latencyStats.avg !== null ? `${latencyStats.avg} ms` : '—'}
                    </div>
                  </div>
                  <div className="sub7-well px-2 py-1.5">
                    <div className="text-[10px] text-zinc-400">JITTER</div>
                    <div className="text-xs font-semibold text-white">
                      {latencyStats.jitter !== null ? `${latencyStats.jitter} ms` : '—'}
                    </div>
                  </div>
                  <div className="sub7-well px-2 py-1.5">
                    <div className="text-[10px] text-zinc-400">MIN / MAX</div>
                    <div className="text-xs font-semibold text-white">
                      {latencyStats.min !== null && latencyStats.max !== null
                        ? `${latencyStats.min}/${latencyStats.max}`
                        : '—'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span className="truncate">{latencyStats.tier.summary}</span>
                  <span className="font-mono tabular-nums shrink-0 text-zinc-400">
                    Loss {latencyStats.lossPct}%
                  </span>
                </div>
              </div>
            </div>

            {/* Host Diagnostics (CPU & Memory — Inactive by Default) */}
            <div className={`sub7-panel overflow-hidden ${mobileTab === 'net' ? 'block' : 'hidden lg:block'}`}>
              <div className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2">
                <div className="flex items-center gap-2">
                  <Cpu className={`h-4 w-4 ${diagnosticsEnabled ? 'text-[#7dd3fc]' : 'text-zinc-300'}`} />
                  <h2 className="text-sm font-semibold text-white">Host Diagnostics</h2>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      diagnosticsEnabled && hostConnected ? 'text-[#7dd3fc]' : 'text-zinc-300'
                    }`}
                  >
                    {diagnosticsEnabled ? (hostConnected ? 'POLL 1.5s' : 'WAIT HOST') : 'OFF'}
                  </span>
                  {diagnosticsEnabled && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        requestHostStats();
                      }}
                      disabled={wsState !== 'connected' || !hostConnected}
                      className="sub7-btn px-1.5 py-0.5 font-mono text-[11px] disabled:opacity-40 cursor-pointer"
                    >
                      Pull
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setDiagnosticsEnabled((prev) => !prev);
                    }}
                    className={`px-2 py-0.5 font-mono text-[11px] font-semibold cursor-pointer ${
                      diagnosticsEnabled ? 'sub7-btn-active' : 'sub7-btn'
                    }`}
                  >
                    {diagnosticsEnabled ? 'Disable' : 'Enable'}
                  </button>
                </div>
              </div>

              <div className="bg-black p-3">
                {!diagnosticsEnabled ? (
                  <>
                    <p className="md:hidden text-[11px] text-zinc-400">
                      Idle — tap <span className="font-mono text-[#38bdf8]">Enable</span> to poll CPU/RAM.
                    </p>
                    <p className="hidden md:block text-[11px] leading-relaxed text-zinc-400">
                      Options inactive by default — zero host telemetry packets are requested until you click{' '}
                      <span className="font-mono text-[#38bdf8]">Enable</span>.
                    </p>
                  </>
                ) : !hostConnected ? (
                  <p className="font-mono text-[11px] text-zinc-400 py-1">
                    Waiting for connected host agent to answer <span className="text-[#38bdf8]">host:stats-request</span>…
                  </p>
                ) : !hostStats ? (
                  <p className="font-mono text-[11px] text-zinc-300 py-1">
                    Requesting host CPU &amp; memory telemetry…
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {/* CPU Meter + 20-sample Sparkline */}
                    <div className="sub7-well p-2 space-y-1.5">
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                        <span className="text-zinc-300">CPU ({hostStats.cpuCores} cores)</span>
                        <span
                          className={`font-semibold ${
                            hostStats.cpuPercent >= 85
                              ? 'text-rose-400'
                              : hostStats.cpuPercent >= 60
                                ? 'text-amber-300'
                                : 'text-[#38bdf8]'
                          }`}
                        >
                          {hostStats.cpuPercent.toFixed(1)}% · load {hostStats.loadAvg1m.toFixed(2)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden border border-[#7f8794]/40 bg-black">
                        <div
                          style={{ width: `${Math.min(100, hostStats.cpuPercent)}%` }}
                          className={`h-full transition-all duration-200 ${
                            hostStats.cpuPercent >= 85
                              ? 'bg-rose-500'
                              : hostStats.cpuPercent >= 60
                                ? 'bg-amber-400'
                                : 'bg-[#38bdf8]'
                          }`}
                        />
                      </div>
                      <div className="flex h-7 items-end gap-1 pt-1" aria-label="Host CPU usage history">
                        {Array.from({ length: 20 }).map((_, idx) => {
                          const offset = 20 - cpuHistory.length;
                          const val = idx >= offset ? cpuHistory[idx - offset] : null;
                          if (val === null) {
                            return <div key={idx} className="h-1 flex-1 bg-zinc-800" />;
                          }
                          const hPct = Math.max(10, Math.min(100, Math.round(val)));
                          const barColor =
                            val >= 85 ? 'bg-rose-500' : val >= 60 ? 'bg-amber-400' : 'bg-[#38bdf8]';
                          return (
                            <div
                              key={idx}
                              title={`${val.toFixed(1)}%`}
                              style={{ height: `${hPct}%` }}
                              className={`flex-1 ${barColor}`}
                            />
                          );
                        })}
                      </div>
                      <div className="truncate font-mono text-[10px] text-zinc-400">{hostStats.cpuModel}</div>
                    </div>

                    {/* Memory Meter */}
                    <div className="sub7-well p-2 space-y-1.5">
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                        <span className="text-zinc-300">SYSTEM RAM</span>
                        <span className="font-semibold text-white">
                          {(hostStats.memUsedMb / 1024).toFixed(1)} / {(hostStats.memTotalMb / 1024).toFixed(1)} GB (
                          {hostStats.memPercent.toFixed(1)}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden border border-[#7f8794]/40 bg-black">
                        <div
                          style={{ width: `${Math.min(100, hostStats.memPercent)}%` }}
                          className={`h-full transition-all duration-200 ${
                            hostStats.memPercent >= 88
                              ? 'bg-rose-500'
                              : hostStats.memPercent >= 70
                                ? 'bg-amber-400'
                                : 'bg-[#737dff]'
                          }`}
                        />
                      </div>
                    </div>

                    {/* Node RSS & Uptime Grid */}
                    <div className="grid grid-cols-3 gap-1.5 font-mono tabular-nums">
                      <div className="sub7-well px-2 py-1.5">
                        <div className="text-[10px] text-zinc-400">NODE RSS</div>
                        <div className="text-xs font-semibold text-white">{hostStats.processRssMb} MB</div>
                      </div>
                      <div className="sub7-well px-2 py-1.5">
                        <div className="text-[10px] text-zinc-400">OS UPTIME</div>
                        <div className="text-xs font-semibold text-white">
                          {hostStats.uptimeSec >= 3600
                            ? `${Math.floor(hostStats.uptimeSec / 3600)}h ${Math.floor((hostStats.uptimeSec % 3600) / 60)}m`
                            : `${Math.floor(hostStats.uptimeSec / 60)}m ${hostStats.uptimeSec % 60}s`}
                        </div>
                      </div>
                      <div className="sub7-well px-2 py-1.5">
                        <div className="text-[10px] text-zinc-400">HOST</div>
                        <div className="truncate text-xs font-semibold text-white" title={hostStats.hostname}>
                          {hostStats.hostname}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Native Windows API Remote Controls — classic Sub7 "fun manager" cyan wireframe grid */}
            <div className={`sub7-panel overflow-hidden ${mobileTab === 'winapi' ? 'block' : 'hidden lg:block'}`}>
              <div className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2">
                <h2 className="text-sm font-semibold text-white">Native Windows API Controls</h2>
                <span className="font-mono text-[11px] text-[#7dd3fc]">koffi DLL FFI</span>
              </div>

              <div className="bg-black p-3 space-y-2.5">
                <p className="hidden md:block text-[11px] leading-relaxed text-zinc-300">
                  Node.js executes Win32 DLL calls directly on the Windows host (<code className="text-[#38bdf8]">winmm.dll</code>,{' '}
                  <code className="text-[#38bdf8]">user32.dll</code>, <code className="text-[#38bdf8]">kernel32.dll</code>).
                </p>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => sendWinApiCommand('cd:open')}
                    className="sub7-nav-btn inline-flex min-h-[42px] md:min-h-0 items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer"
                  >
                    <Disc className="h-3.5 w-3.5" />
                    <span>Open CD Tray</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => sendWinApiCommand('cd:close')}
                    className="sub7-nav-btn inline-flex min-h-[42px] md:min-h-0 items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer"
                  >
                    <Disc className="h-3.5 w-3.5" />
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
                      className="sub7-nav-btn inline-flex min-h-[42px] md:min-h-0 items-center justify-center gap-1 px-2 py-1.5 font-mono text-xs cursor-pointer"
                    >
                      <RotateCw className="h-3 w-3" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => sendWinApiCommand('win:lock')}
                    className="sub7-nav-btn inline-flex min-h-[42px] md:min-h-0 items-center justify-center gap-1 px-2 py-1.5 text-[11px] cursor-pointer"
                  >
                    <Lock className="h-3 w-3" />
                    <span>Lock</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => sendWinApiCommand('win:monitor-off')}
                    className="sub7-nav-btn inline-flex min-h-[42px] md:min-h-0 items-center justify-center gap-1 px-2 py-1.5 text-[11px] cursor-pointer"
                  >
                    <Power className="h-3 w-3" />
                    <span>Sleep</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => sendWinApiCommand('win:mute')}
                    className="sub7-nav-btn inline-flex min-h-[42px] md:min-h-0 items-center justify-center gap-1 px-2 py-1.5 text-[11px] cursor-pointer"
                  >
                    <VolumeX className="h-3 w-3" />
                    <span>Mute</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => sendWinApiCommand('win:beep')}
                    className="sub7-nav-btn inline-flex min-h-[42px] md:min-h-0 items-center justify-center gap-1 px-2 py-1.5 text-[11px] cursor-pointer"
                  >
                    <Bell className="h-3 w-3" />
                    <span>Beep</span>
                  </button>
                </div>

                {winApiFeedback && (
                  <div
                    className={`sub7-well px-2.5 py-1.5 font-mono text-[11px] ${
                      winApiFeedback.ok
                        ? 'border-[#38bdf8] text-[#7dd3fc]'
                        : 'border-amber-400 text-amber-200'
                    }`}
                  >
                    {winApiFeedback.text}
                  </div>
                )}
              </div>
            </div>

            <div className={`sub7-panel overflow-hidden ${mobileTab === 'sessions' ? 'block' : 'hidden lg:block'}`}>
              <div className="sub7-titlebar flex items-center justify-between px-3 py-2">
                <h2 className="text-sm font-semibold text-white">Active Remote PC Sessions</h2>
                <button
                  type="button"
                  onClick={() => void fetchSessions()}
                  className="sub7-btn inline-flex items-center gap-1 px-2 py-0.5 text-xs cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingSessions ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="bg-black p-3">
                {activeSessions.length === 0 ? (
                  <>
                    <p className="md:hidden text-xs text-zinc-400 py-1">
                      No hosts online on <code className="text-[#38bdf8]">/ws</code>.
                    </p>
                    <p className="hidden md:block text-xs leading-relaxed text-zinc-300 py-1">
                      No Node.js hosts connected on <code className="text-[#38bdf8]">/ws</code> yet. Download{' '}
                      <code className="text-[#38bdf8]">agent-nat.mjs</code> and run it on your PC to appear here
                      automatically.
                    </p>
                  </>
                ) : (
                  <div className="divide-y divide-[#0284c7]/40">
                    {activeSessions.map((s) => (
                      <div key={s.sessionId} className="flex items-center justify-between py-2 gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 shrink-0 ${
                                s.hostConnected ? 'bg-emerald-400' : 'bg-amber-400'
                              }`}
                            />
                            <span className="font-mono text-xs font-medium text-white truncate">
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
                          className="sub7-btn px-2.5 py-1 text-xs whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Join
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
