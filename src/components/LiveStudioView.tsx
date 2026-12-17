import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Bluetooth,
  Camera,
  Check,
  Circle,
  Clock,
  Copy,
  Cpu,
  CreditCard,
  Crosshair,
  Disc,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Flame,
  FolderOpen,
  Globe,
  HardDrive,
  Keyboard,
  ListChecks,
  Lock,
  Maximize2,
  MessageSquareWarning,
  Mic,
  Minimize2,
  Minus,
  Monitor as MonitorIcon,
  MonitorOff,
  MousePointer,
  Palette,
  Play,
  Plus,
  Power,
  Radiation,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  ShieldCheck,
  Skull,
  Smile,
  Sparkles,
  Speaker,
  Square,
  Timer,
  Trash2,
  Usb,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Webcam,
} from 'lucide-react';
import { AGENT_TEMPLATES } from '../data/architectures.ts';
import {
  CC0_GIF_LIBRARY,
  PrankStageOverlay,
  type ActivePrankScreen,
  type Cc0GifId,
  type FloatingCc0Gif,
} from './PrankStageOverlay.tsx';
import { playLocalPrankSound, stopLocalPrankAudio } from '../utils/prankAudioSynth.ts';
import {
  AUDIO_PACKET_TYPE,
  WEBCAM_PACKET_TYPE,
  decodeAudioPacket,
  decodeFramePacket,
  decodeWebcamPacket,
  type AudioStateMessage,
  type HostCommandResultMessage,
  type HostDevicesMessage,
  type HostPrankMessage,
  type HostProcessesMessage,
  type HostScheduleStateMessage,
  type HostStatsMessage,
  type HostWebcamStateMessage,
  type KeyInputMessage,
  type MonitorInfo,
  type PeerRole,
  type PointerInputMessage,
  type PrankSoundId,
  type RemoteDeviceInfo,
  type RemoteProcessInfo,
  type ScheduledMachineAction,
  type ServerToClientMessage,
  type SessionQuotaInfo,
  type SessionSummary,
  type WinApiCommandId,
} from '../types/protocol.ts';
import { useAuth } from '../context/AuthContext.tsx';

export type ConnectionMode = 'nat-relay' | 'direct-node';
type StudioModuleId =
  | 'sessions'
  | 'funny'
  | 'pranks'
  | 'scaryGifs'
  | 'timers'
  | 'admintask'
  | 'devices'
  | 'autoclicker'
  | 'audio'
  | 'ping'
  | 'diagnostics';

interface LatencySample {
  id: number;
  rtt: number | null;
  at: number;
}

const MAX_PING_HISTORY = 32;
const PING_INTERVAL_MS = 1000;
const PING_TIMEOUT_MS = 4000;

function makeUniqueSessionId(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = 'sub-';
  for (let i = 0; i < bytes.length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function makeRandomPin(): string {
  const buf = new Uint32Array(1);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buf);
  } else {
    buf[0] = Math.floor(Math.random() * 900000);
  }
  return String(100000 + (buf[0] % 900000));
}

interface LiveStudioViewProps {
  initialRole?: PeerRole;
  initialSessionId: string;
  initialMode?: ConnectionMode;
  initialWsUrl?: string;
  isStandaloneClient?: boolean;
  onSessionIdChange: (id: string) => void;
  onModeChange?: (mode: ConnectionMode) => void;
  onDirectWsUrlChange?: (url: string) => void;
  onNavigateToFiles?: () => void;
  onNavigateToAgents?: () => void;
  onNavigateToAccount?: () => void;
}

export function LiveStudioView({
  initialSessionId,
  initialMode = 'nat-relay',
  initialWsUrl,
  isStandaloneClient = false,
  onSessionIdChange,
  onModeChange,
  onDirectWsUrlChange,
  onNavigateToFiles,
  onNavigateToAgents,
  onNavigateToAccount,
}: LiveStudioViewProps) {
  const { token, user, saveSessionName } = useAuth();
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
  const [showPin, setShowPin] = useState(false);
  const [wsState, setWsState] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sessionSavedNotice, setSessionSavedNotice] = useState<string | null>(null);
  const sessionNoticeTimerRef = useRef<number | null>(null);
  const sessionInputRef = useRef<HTMLInputElement | null>(null);
  const pinInputRef = useRef<HTMLInputElement | null>(null);
  const gateSessionInputRef = useRef<HTMLInputElement | null>(null);
  const gatePinInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSessionId(initialSessionId);
  }, [initialSessionId]);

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
  const [cursorHidden, setCursorHidden] = useState(false);
  const [chromaticActive, setChromaticActive] = useState(false);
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
  const [sessionQuota, setSessionQuota] = useState<SessionQuotaInfo | null>(null);

  // All sidebar tabs/modules start initially minimized so many tools can stay organized
  const [openPanels, setOpenPanels] = useState<Record<StudioModuleId, boolean>>({
    sessions: false,
    funny: false,
    pranks: false,
    scaryGifs: false,
    timers: false,
    admintask: false,
    devices: false,
    autoclicker: false,
    audio: false,
    ping: false,
    diagnostics: false,
  });

  // Remote Devices & Webcam state
  const [devices, setDevices] = useState<RemoteDeviceInfo[]>([]);
  const [devicesPlatform, setDevicesPlatform] = useState('');
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [deviceFilter, setDeviceFilter] = useState<'all' | 'camera' | 'audio' | 'hardware'>('all');
  const [selectedCamId, setSelectedCamId] = useState('');
  const [webcamState, setWebcamState] = useState<HostWebcamStateMessage | null>(null);
  const [webcamFrames, setWebcamFrames] = useState(0);
  const [webcamResolution, setWebcamResolution] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  // Pranks & CC0 Stage Overlays state
  const [helloText, setHelloText] = useState(
    '>>> ACCESS GRANTED <<<\nKnock knock, Neo...\nAll your coffee are belong to us.\n— sub v1.1.0',
  );
  const [helloOpenAfter, setHelloOpenAfter] = useState(true);
  const [bsodCode, setBsodCode] = useState('SUB7_COFFEE_OVERFLOW');
  const [ttsText, setTtsText] = useState('Attention human. Your keyboard now belongs to sub.');
  const [msgBoxText, setMsgBoxText] = useState('Critical coffee shortage detected on this workstation!');
  const [prankUrl, setPrankUrl] = useState('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  const [ww3ThreatLevel, setWw3ThreatLevel] = useState('DEFCON 1');
  const [ww3Headline, setWw3Headline] = useState('WORLD WAR III · STRATEGIC BALLISTIC DEFENSE ALERT');
  const [ww3CountdownSec, setWw3CountdownSec] = useState(299);
  const [scaryPreset, setScaryPreset] = useState<'entity' | 'cctv' | 'skull' | 'terminal'>('entity');
  const [scaryMessage, setScaryMessage] = useState('DO NOT TURN AROUND');
  const [scaryDelaySec, setScaryDelaySec] = useState<0 | 5>(0);
  const [scaryTrapPending, setScaryTrapPending] = useState(false);
  const [activePrankScreen, setActivePrankScreen] = useState<ActivePrankScreen>(null);
  const [floatingCc0Gifs, setFloatingCc0Gifs] = useState<FloatingCc0Gif[]>([]);
  const [mirrorPranksOnStage, setMirrorPranksOnStage] = useState(true);
  const [localSoundPreview, setLocalSoundPreview] = useState(true);
  const scaryTrapTimerRef = useRef<number | null>(null);

  // Time Interval scheduler state
  const [scheduleValue, setScheduleValue] = useState(60);
  const [scheduleUnit, setScheduleUnit] = useState<'sec' | 'min'>('sec');
  const [scheduleState, setScheduleState] = useState<HostScheduleStateMessage | null>(null);

  // Admin-Task (remote process monitor) state
  const [processes, setProcesses] = useState<RemoteProcessInfo[]>([]);
  const [processTotal, setProcessTotal] = useState(0);
  const [processPlatform, setProcessPlatform] = useState('');
  const [processFilter, setProcessFilter] = useState('');
  const [processesAutoPoll, setProcessesAutoPoll] = useState(false);
  const [loadingProcesses, setLoadingProcesses] = useState(false);
  const [confirmKillPid, setConfirmKillPid] = useState<number | null>(null);

  // Auto Clicker (time-controlled) state
  const [autoClickIntervalMs, setAutoClickIntervalMs] = useState(250);
  const [autoClickDurationSec, setAutoClickDurationSec] = useState(30);
  const [autoClickButton, setAutoClickButton] = useState<'left' | 'right' | 'double'>('left');
  const [autoClickRunning, setAutoClickRunning] = useState(false);
  const [autoClickCount, setAutoClickCount] = useState(0);
  const [autoClickRemainingSec, setAutoClickRemainingSec] = useState<number | null>(null);
  const [autoClickTarget, setAutoClickTarget] = useState<{ nx: number; ny: number } | null>(null);
  const [pickTargetMode, setPickTargetMode] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const viewerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webcamCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportShellRef = useRef<HTMLDivElement | null>(null);
  const decodingBusyRef = useRef(false);
  const webcamBusyRef = useRef(false);
  const lastMouseMoveSentRef = useRef(0);
  const lastNormCursorRef = useRef<{ nx: number; ny: number }>({ nx: 0.5, ny: 0.5 });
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
  const autoClickTimerRef = useRef<number | null>(null);
  const autoClickCountdownRef = useRef<number | null>(null);

  const togglePanel = useCallback((id: StudioModuleId) => {
    setOpenPanels((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const clientTabUrl = useMemo(() => {
    if (typeof window === 'undefined') return '?view=studio&client=1';
    const url = new URL(window.location.href);
    url.searchParams.set('view', 'studio');
    url.searchParams.set('client', '1');
    url.searchParams.set('mode', mode);
    const clean = sessionId.trim();
    if (clean) {
      url.searchParams.set('session', clean);
    } else {
      url.searchParams.delete('session');
    }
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
    const cleanSess = sessionId.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '');
    const cleanPin = pin.trim();
    if (cleanSess.length < 3) {
      setErrorMsg('Enter a unique Session Name (3+ characters) before downloading agent-nat.mjs.');
      (gateSessionInputRef.current ?? sessionInputRef.current)?.focus();
      return;
    }
    if (cleanPin.length < 4) {
      setErrorMsg('Enter a Session PIN (4+ characters) before downloading agent-nat.mjs.');
      (gatePinInputRef.current ?? pinInputRef.current)?.focus();
      return;
    }
    setErrorMsg(null);
    const code = natAgentTemplate.generateCode({
      port: 8080,
      wsUrl: defaultRelayWsUrl,
      sessionId: cleanSess,
      pin: cleanPin,
      fps: 24,
      hostKey: user?.hostKey,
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
  }, [defaultRelayWsUrl, natAgentTemplate, pin, sessionId, user?.hostKey]);

  const handleDownloadAudioAgent = useCallback(() => {
    const cleanSess = sessionId.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '');
    const cleanPin = pin.trim();
    if (cleanSess.length < 3) {
      setErrorMsg('Enter a unique Session Name (3+ characters) before downloading audio-host.mjs.');
      (gateSessionInputRef.current ?? sessionInputRef.current)?.focus();
      return;
    }
    if (cleanPin.length < 4) {
      setErrorMsg('Enter a Session PIN (4+ characters) before downloading audio-host.mjs.');
      (gatePinInputRef.current ?? pinInputRef.current)?.focus();
      return;
    }
    setErrorMsg(null);
    const code = audioAgentTemplate.generateCode({
      port: 8080,
      wsUrl: defaultRelayWsUrl,
      sessionId: cleanSess,
      pin: cleanPin,
      fps: 24,
      hostKey: user?.hostKey,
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
  }, [audioAgentTemplate, defaultRelayWsUrl, pin, sessionId, user?.hostKey]);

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

  const isCloudFreeLocked = useCallback(
    (feature: string) =>
      Boolean(
        sessionQuota &&
          sessionQuota.source === 'cloud-relay' &&
          sessionQuota.planTier === 'free' &&
          sessionQuota.lockedFeatures.includes(feature),
      ),
    [sessionQuota],
  );

  const toggleRecording = useCallback(() => {
    if (isRecording) {
      stopRecording();
    } else {
      if (isCloudFreeLocked('recording')) {
        setErrorMsg('Screen Recording on Cloud Relay requires Pro Monthly or a Top-Up Pack (always free in Direct LAN).');
        return;
      }
      startRecording();
    }
  }, [isCloudFreeLocked, isRecording, startRecording, stopRecording]);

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

  const stopAutoClicker = useCallback(() => {
    if (autoClickTimerRef.current !== null) {
      window.clearInterval(autoClickTimerRef.current);
      autoClickTimerRef.current = null;
    }
    if (autoClickCountdownRef.current !== null) {
      window.clearInterval(autoClickCountdownRef.current);
      autoClickCountdownRef.current = null;
    }
    setAutoClickRunning(false);
    setAutoClickRemainingSec(null);
  }, []);

  const disconnectWs = useCallback(() => {
    stopAutoClicker();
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
    setProcesses([]);
    setProcessTotal(0);
    setProcessesAutoPoll(false);
    setDevices([]);
    setDevicesPlatform('');
    setLoadingDevices(false);
    setWebcamState(null);
    setWebcamFrames(0);
    setWebcamResolution({ w: 0, h: 0 });
    setScheduleState(null);
    setSessionQuota(null);
    setCursorHidden(false);
    setChromaticActive(false);
    setFpsActual(0);
    setKbpsActual(0);
  }, [stopAudioMeter, stopAutoClicker, stopRecording]);

  useEffect(() => {
    return () => {
      if (sessionNoticeTimerRef.current !== null) {
        window.clearTimeout(sessionNoticeTimerRef.current);
      }
      disconnectWs();
    };
  }, [disconnectWs]);

  const requestHostStats = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'host:stats-request' }));
  }, []);

  const requestHostProcesses = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    setLoadingProcesses(true);
    ws.send(JSON.stringify({ type: 'host:processes-request' }));
  }, []);

  const requestHostDevices = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    setLoadingDevices(true);
    ws.send(JSON.stringify({ type: 'host:devices-request' }));
  }, []);

  const sendWebcamAction = useCallback(
    (action: 'start' | 'stop' | 'snapshot', overrideDeviceId?: string) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !hostConnected) {
        setWebcamState({
          type: 'host:webcam-state',
          streaming: false,
          error: 'Connect to a host PC first.',
        });
        return;
      }
      ws.send(
        JSON.stringify({
          type: 'host:webcam',
          action,
          deviceId: overrideDeviceId ?? selectedCamId,
          fps: 10,
        }),
      );
    },
    [hostConnected, selectedCamId],
  );

  const saveWebcamSnapshot = useCallback(() => {
    const canvas = webcamCanvasRef.current;
    if (!canvas || webcamFrames === 0) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `sub-webcam-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [webcamFrames]);

  const sendKillProcess = useCallback((pid: number, name?: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !hostConnected) return;
    ws.send(JSON.stringify({ type: 'host:process-kill', pid, name }));
    setConfirmKillPid(null);
  }, [hostConnected]);

  const sendScheduleCommand = useCallback(
    (action: ScheduledMachineAction, overrideDelaySec?: number) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !hostConnected) {
        setWinApiFeedback({ ok: false, text: 'Connect to a live host PC first.' });
        return;
      }
      const computedDelay =
        overrideDelaySec !== undefined
          ? overrideDelaySec
          : Math.max(0, Math.round(scheduleValue * (scheduleUnit === 'min' ? 60 : 1)));
      ws.send(JSON.stringify({ type: 'host:schedule', action, delaySec: computedDelay }));
    },
    [hostConnected, scheduleUnit, scheduleValue],
  );

  useEffect(() => {
    if (!diagnosticsEnabled || wsState !== 'connected' || !hostConnected) return;
    requestHostStats();
    const timer = window.setInterval(requestHostStats, 1500);
    return () => window.clearInterval(timer);
  }, [diagnosticsEnabled, hostConnected, requestHostStats, wsState]);

  useEffect(() => {
    if (!openPanels.admintask || wsState !== 'connected' || !hostConnected) return;
    requestHostProcesses();
  }, [hostConnected, openPanels.admintask, requestHostProcesses, wsState]);

  useEffect(() => {
    if (!openPanels.devices || wsState !== 'connected' || !hostConnected) return;
    requestHostDevices();
  }, [hostConnected, openPanels.devices, requestHostDevices, wsState]);

  useEffect(() => {
    if (!processesAutoPoll || !openPanels.admintask || wsState !== 'connected' || !hostConnected) return;
    const timer = window.setInterval(requestHostProcesses, 3000);
    return () => window.clearInterval(timer);
  }, [hostConnected, openPanels.admintask, processesAutoPoll, requestHostProcesses, wsState]);

  useEffect(() => {
    if (confirmKillPid === null) return;
    const t = window.setTimeout(() => setConfirmKillPid(null), 3500);
    return () => window.clearTimeout(t);
  }, [confirmKillPid]);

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
      let resolvedRelaySession = '';
      const cleanPin = pin.trim();
      if (targetMode === 'nat-relay') {
        resolvedRelaySession = targetUrlOrSession
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-_]/g, '');
        if (resolvedRelaySession.length < 3) {
          setErrorMsg('Enter a unique Session Name (at least 3 letters/numbers) before connecting.');
          (gateSessionInputRef.current ?? sessionInputRef.current)?.focus();
          return;
        }
        if (cleanPin.length < 4) {
          setErrorMsg('Enter your Session PIN (at least 4 characters) to connect securely.');
          (gatePinInputRef.current ?? pinInputRef.current)?.focus();
          return;
        }
        setSessionId(resolvedRelaySession);
        onSessionIdChange(resolvedRelaySession);

        if (
          token &&
          user &&
          resolvedRelaySession.length >= 3 &&
          resolvedRelaySession !== user.defaultSessionId
        ) {
          const ownerName = user.displayName;
          void saveSessionName(resolvedRelaySession).then((res) => {
            if (res.ok && res.sessionId) {
              setSessionSavedNotice(`Saved session "${res.sessionId}" for ${ownerName}`);
              if (sessionNoticeTimerRef.current !== null) {
                window.clearTimeout(sessionNoticeTimerRef.current);
              }
              sessionNoticeTimerRef.current = window.setTimeout(() => {
                setSessionSavedNotice(null);
              }, 3500);
            }
          });
        }
      }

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
          ws.send(
            JSON.stringify({
              type: 'session:join',
              sessionId: resolvedRelaySession,
              role: 'viewer',
              pin: pin.trim(),
              authToken: token || undefined,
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

          if (pktType === WEBCAM_PACKET_TYPE) {
            const camPkt = decodeWebcamPacket(event.data);
            if (!camPkt) return;
            setWebcamResolution({ w: camPkt.width, h: camPkt.height });
            setWebcamFrames((n) => n + 1);
            if (webcamBusyRef.current) return;
            webcamBusyRef.current = true;
            try {
              const copy = new Uint8Array(camPkt.payload.byteLength);
              copy.set(camPkt.payload);
              const bitmap = await createImageBitmap(new Blob([copy]));
              const camCanvas = webcamCanvasRef.current;
              if (camCanvas) {
                if (camCanvas.width !== camPkt.width || camCanvas.height !== camPkt.height) {
                  camCanvas.width = camPkt.width;
                  camCanvas.height = camPkt.height;
                }
                const ctx = camCanvas.getContext('2d');
                ctx?.drawImage(bitmap, 0, 0, camCanvas.width, camCanvas.height);
              }
              bitmap.close();
            } catch {
              // Skip malformed webcam frame
            } finally {
              webcamBusyRef.current = false;
            }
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
          if (msg.quota) setSessionQuota(msg.quota);
        } else if (msg.type === 'session:state') {
          setHostConnected(msg.hostConnected);
          setHostLabel(msg.hostLabel);
          setRemoteControlCapable(msg.remoteControlCapable);
          setAudioCapable(Boolean(msg.audioCapable));
          setHostAudioStreaming(Boolean(msg.audioEnabled));
          setAudioOnlyHost(Boolean(msg.audioOnly));
          if (Array.isArray(msg.monitors)) setMonitors(msg.monitors);
          if (typeof msg.activeMonitorIndex === 'number') setActiveMonitorIndex(msg.activeMonitorIndex);
          if (msg.quota) setSessionQuota(msg.quota);
        } else if (msg.type === 'session:quota') {
          setSessionQuota(msg.quota);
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
        } else if (msg.type === 'host:processes') {
          const pMsg = msg as HostProcessesMessage;
          setProcesses(pMsg.processes);
          setProcessTotal(pMsg.totalCount);
          setProcessPlatform(pMsg.platform);
          setLoadingProcesses(false);
        } else if (msg.type === 'host:devices') {
          const dMsg = msg as HostDevicesMessage;
          setDevices(dMsg.devices);
          setDevicesPlatform(dMsg.platform);
          setLoadingDevices(false);
          setSelectedCamId((prev) => {
            if (prev && dMsg.devices.some((d) => d.kind === 'camera' && d.id === prev)) return prev;
            return dMsg.devices.find((d) => d.kind === 'camera')?.id ?? prev;
          });
        } else if (msg.type === 'host:webcam-state') {
          setWebcamState(msg as HostWebcamStateMessage);
        } else if (msg.type === 'host:schedule-state') {
          setScheduleState(msg as HostScheduleStateMessage);
        } else if (msg.type === 'session:error') {
          const errMessage = msg.message;
          const fatalJoinError =
            msg.code === 'INVALID_PIN' ||
            msg.code === 'PIN_REQUIRED' ||
            msg.code === 'INVALID_SESSION_ID' ||
            msg.code === 'VIEWER_LIMIT_REACHED' ||
            msg.code === 'QUOTA_EXCEEDED';
          if (fatalJoinError) {
            disconnectWs();
          }
          setErrorMsg(errMessage);
          if (msg.code === 'INVALID_PIN' || msg.code === 'PIN_REQUIRED') {
            window.setTimeout(() => {
              (gatePinInputRef.current ?? pinInputRef.current)?.focus();
            }, 30);
          } else if (msg.code === 'INVALID_SESSION_ID') {
            window.setTimeout(() => {
              (gateSessionInputRef.current ?? sessionInputRef.current)?.focus();
            }, 30);
          }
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
    [defaultRelayWsUrl, disconnectWs, onSessionIdChange, pin, saveSessionName, sendPing, token, updateThroughputStats, user],
  );

  // Never auto-connect on load: focus PIN (if unique session is already set) or Session Name
  useEffect(() => {
    if (mode !== 'nat-relay') return;
    const timer = window.setTimeout(() => {
      if (sessionId.trim().length >= 3) {
        gatePinInputRef.current?.focus();
      } else {
        gateSessionInputRef.current?.focus();
      }
    }, 50);
    return () => window.clearTimeout(timer);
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
    const canvas = viewerCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    lastNormCursorRef.current = { nx: x, ny: y };

    if (frameResolution.w > 0 && frameResolution.h > 0) {
      setCursorCoords({
        x: Math.round(x * frameResolution.w),
        y: Math.round(y * frameResolution.h),
      });
    }

    if (pickTargetMode) {
      if (action === 'down') {
        setAutoClickTarget({ nx: x, ny: y });
        setPickTargetMode(false);
      }
      return;
    }

    if (!remoteMouseEnabled) return;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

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

  const fireAutoClickOnce = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const pos = autoClickTarget ?? lastNormCursorRef.current;
    const btn = autoClickButton === 'right' ? 2 : 0;
    const sendClick = () => {
      ws.send(JSON.stringify({ type: 'input:pointer', action: 'down', x: pos.nx, y: pos.ny, button: btn }));
      ws.send(JSON.stringify({ type: 'input:pointer', action: 'up', x: pos.nx, y: pos.ny, button: btn }));
    };
    sendClick();
    if (autoClickButton === 'double') {
      window.setTimeout(() => {
        if (ws.readyState === WebSocket.OPEN) sendClick();
      }, 40);
    }
    setAutoClickCount((c) => c + 1);
  }, [autoClickButton, autoClickTarget]);

  const startAutoClicker = useCallback(() => {
    if (isCloudFreeLocked('autoclicker')) {
      setErrorMsg('Auto Clicker on Cloud Relay requires Pro Monthly or a Top-Up Pack (always free in Direct LAN).');
      return;
    }
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !hostConnected) {
      setErrorMsg('Connect to a live host PC before starting Auto Clicker.');
      return;
    }
    stopAutoClicker();
    const intervalMs = Math.max(25, Math.min(60000, Math.round(autoClickIntervalMs) || 250));
    const durationSec = Math.max(0, Math.min(86400, Math.round(autoClickDurationSec) || 0));

    setAutoClickCount(0);
    setAutoClickRunning(true);
    setAutoClickRemainingSec(durationSec > 0 ? durationSec : null);

    fireAutoClickOnce();
    autoClickTimerRef.current = window.setInterval(fireAutoClickOnce, intervalMs);

    if (durationSec > 0) {
      const endAt = Date.now() + durationSec * 1000;
      autoClickCountdownRef.current = window.setInterval(() => {
        const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
        setAutoClickRemainingSec(left);
        if (left <= 0) {
          stopAutoClicker();
        }
      }, 250);
    }
  }, [autoClickDurationSec, autoClickIntervalMs, fireAutoClickOnce, hostConnected, isCloudFreeLocked, stopAutoClicker]);

  const filteredProcesses = useMemo(() => {
    const q = processFilter.trim().toLowerCase();
    if (!q) return processes;
    return processes.filter(
      (p) => p.name.toLowerCase().includes(q) || String(p.pid).includes(q),
    );
  }, [processFilter, processes]);

  const cameraDevices = useMemo(
    () => devices.filter((d) => d.kind === 'camera'),
    [devices],
  );

  const filteredDevices = useMemo(() => {
    if (deviceFilter === 'all') return devices;
    if (deviceFilter === 'camera') return devices.filter((d) => d.kind === 'camera');
    if (deviceFilter === 'audio') return devices.filter((d) => d.kind === 'microphone' || d.kind === 'audio-out');
    return devices.filter((d) => d.kind === 'usb' || d.kind === 'disk' || d.kind === 'bluetooth');
  }, [deviceFilter, devices]);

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

  useEffect(() => {
    return () => {
      if (scaryTrapTimerRef.current !== null) {
        window.clearTimeout(scaryTrapTimerRef.current);
      }
      stopLocalPrankAudio();
    };
  }, []);

  const applyStagePrankVisual = useCallback(
    (payload: Omit<HostPrankMessage, 'type'>) => {
      if (payload.action === 'prank:overlay-close' || payload.action === 'prank:bsod-close') {
        setActivePrankScreen(null);
        setFloatingCc0Gifs([]);
        stopLocalPrankAudio();
        if (scaryTrapTimerRef.current !== null) {
          window.clearTimeout(scaryTrapTimerRef.current);
          scaryTrapTimerRef.current = null;
        }
        setScaryTrapPending(false);
        return;
      }

      if (payload.action === 'prank:sound' && payload.soundId && localSoundPreview) {
        playLocalPrankSound(payload.soundId);
      }

      if (!mirrorPranksOnStage) return;

      if (payload.action === 'prank:ww3') {
        setActivePrankScreen({
          kind: 'ww3',
          threatLevel: payload.preset || ww3ThreatLevel,
          headline: payload.text || ww3Headline,
          countdownSec: payload.countdownSec ?? ww3CountdownSec,
        });
        if (localSoundPreview) playLocalPrankSound('nuke-eas');
      } else if (payload.action === 'prank:scary') {
        const preset =
          payload.preset === 'cctv' || payload.preset === 'skull' || payload.preset === 'terminal'
            ? payload.preset
            : 'entity';
        setActivePrankScreen({
          kind: 'scary',
          preset,
          message: payload.text || scaryMessage,
        });
        if (localSoundPreview) playLocalPrankSound('horror-screech');
      } else if (payload.action === 'prank:bsod') {
        setActivePrankScreen({
          kind: 'bsod',
          stopCode: payload.text || bsodCode,
        });
        if (localSoundPreview) playLocalPrankSound('error');
      } else if (payload.action === 'prank:matrix') {
        setActivePrankScreen({
          kind: 'matrix',
          message: payload.text || 'KERNEL ACCESS GRANTED · DUMPING MEMORY',
        });
      } else if (payload.action === 'prank:win-update') {
        setActivePrankScreen({
          kind: 'win-update',
          percent: 99,
        });
      }
    },
    [
      bsodCode,
      localSoundPreview,
      mirrorPranksOnStage,
      scaryMessage,
      ww3CountdownSec,
      ww3Headline,
      ww3ThreatLevel,
    ],
  );

  const sendPrank = useCallback(
    (payload: Omit<HostPrankMessage, 'type'>) => {
      const ws = wsRef.current;
      const isStageVisual =
        payload.action === 'prank:ww3' ||
        payload.action === 'prank:scary' ||
        payload.action === 'prank:bsod' ||
        payload.action === 'prank:bsod-close' ||
        payload.action === 'prank:matrix' ||
        payload.action === 'prank:win-update' ||
        payload.action === 'prank:overlay-close' ||
        payload.action === 'prank:sound';

      applyStagePrankVisual(payload);

      if (!ws || ws.readyState !== WebSocket.OPEN) {
        if (isStageVisual) {
          setWinApiFeedback({
            ok: true,
            text: `Previewing ${payload.action} on Stage (connect a host PC to execute remotely).`,
          });
        } else {
          setWinApiFeedback({ ok: false, text: 'Connect to a host PC first.' });
        }
        return;
      }
      if (!hostConnected) {
        if (isStageVisual) {
          setWinApiFeedback({
            ok: true,
            text: `Previewing ${payload.action} on Stage (waiting for host PC to join).`,
          });
        } else {
          setWinApiFeedback({ ok: false, text: 'No host PC connected to this session yet.' });
        }
        return;
      }
      ws.send(JSON.stringify({ type: 'host:prank', ...payload }));
      setWinApiFeedback({ ok: true, text: `Sent ${payload.action}...` });
    },
    [applyStagePrankVisual, hostConnected],
  );

  const spawnCc0Gif = useCallback(
    (gifId: Cc0GifId) => {
      const speedX = (Math.random() > 0.5 ? 1 : -1) * (14 + Math.random() * 14);
      const speedY = (Math.random() > 0.5 ? 1 : -1) * (12 + Math.random() * 14);
      const item: FloatingCc0Gif = {
        instanceId: `${gifId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        gifId,
        xPct: 8 + Math.random() * 72,
        yPct: 8 + Math.random() * 68,
        vx: speedX,
        vy: speedY,
        sizePx: gifId === 'nuclear-mushroom' || gifId === 'haunted-skull' ? 116 : 96,
      };
      setFloatingCc0Gifs((prev) => [...prev.slice(-17), item]);

      if (gifId === 'nuclear-mushroom' || gifId === 'defcon-radar') {
        if (localSoundPreview) playLocalPrankSound('geiger');
      } else if (gifId === 'haunted-skull' || gifId === 'watching-eye' || gifId === 'static-glitch') {
        if (localSoundPreview) playLocalPrankSound('error');
      }

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && hostConnected) {
        ws.send(JSON.stringify({ type: 'host:prank', action: 'prank:cc0-gif', gifId }));
      }
      setWinApiFeedback({ ok: true, text: `Spawned CC0 GIF "${gifId}" on Stage.` });
    },
    [hostConnected, localSoundPreview],
  );

  const spawnCc0Swarm = useCallback(() => {
    CC0_GIF_LIBRARY.forEach((asset) => {
      const speedX = (Math.random() > 0.5 ? 1 : -1) * (16 + Math.random() * 18);
      const speedY = (Math.random() > 0.5 ? 1 : -1) * (14 + Math.random() * 18);
      setFloatingCc0Gifs((prev) => [
        ...prev.slice(-14),
        {
          instanceId: `${asset.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          gifId: asset.id,
          xPct: 6 + Math.random() * 75,
          yPct: 6 + Math.random() * 70,
          vx: speedX,
          vy: speedY,
          sizePx: 96,
        },
      ]);
    });
    if (localSoundPreview) playLocalPrankSound('siren');
    setWinApiFeedback({ ok: true, text: 'Spawned 6 bouncing CC0 animated GIF sprites on Stage!' });
  }, [localSoundPreview]);

  const dismissAllPranks = useCallback(() => {
    sendPrank({ action: 'prank:overlay-close' });
  }, [sendPrank]);

  const triggerScaryPrank = useCallback(
    (presetOverride?: 'entity' | 'cctv' | 'skull' | 'terminal') => {
      const chosen = presetOverride ?? scaryPreset;
      setScaryPreset(chosen);
      if (scaryTrapTimerRef.current !== null) {
        window.clearTimeout(scaryTrapTimerRef.current);
        scaryTrapTimerRef.current = null;
      }
      if (scaryDelaySec > 0) {
        setScaryTrapPending(true);
        setWinApiFeedback({ ok: true, text: `Scary Jumpscare (${chosen}) armed — fires in ${scaryDelaySec}s!` });
        scaryTrapTimerRef.current = window.setTimeout(() => {
          scaryTrapTimerRef.current = null;
          setScaryTrapPending(false);
          sendPrank({ action: 'prank:scary', preset: chosen, text: scaryMessage });
        }, scaryDelaySec * 1000);
        return;
      }
      sendPrank({ action: 'prank:scary', preset: chosen, text: scaryMessage });
    },
    [scaryDelaySec, scaryMessage, scaryPreset, sendPrank],
  );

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
                onModeChange?.('nat-relay');
                disconnectWs();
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
                onModeChange?.('direct-node');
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
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="relay-session-id" className="text-xs text-zinc-300 shrink-0">
                Session:
              </label>
              <input
                ref={sessionInputRef}
                id="relay-session-id"
                type="text"
                value={sessionId}
                placeholder="Unique session name"
                onChange={(e) => {
                  setSessionId(e.target.value);
                  onSessionIdChange(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    connectViewer('nat-relay', sessionId);
                  }
                }}
                className="sub7-well min-w-0 flex-1 sm:flex-none sm:w-36 min-h-[36px] sm:min-h-0 px-2.5 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
              />
              <label htmlFor="relay-pin" className="inline-flex items-center gap-1 text-xs font-semibold text-[#7dd3fc] shrink-0">
                <Lock className="h-3 w-3 shrink-0" />
                <span>PIN:</span>
              </label>
              <div className="flex items-center gap-1">
                <input
                  ref={pinInputRef}
                  id="relay-pin"
                  type={showPin ? 'text' : 'password'}
                  value={pin}
                  placeholder="Required (4+)"
                  onChange={(e) => setPin(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      connectViewer('nat-relay', sessionId);
                    }
                  }}
                  className={`sub7-well w-24 sm:w-28 min-h-[36px] sm:min-h-0 px-2.5 py-1 font-mono text-xs text-white focus:border-[#38bdf8] focus:outline-none ${
                    pin.trim().length < 4 ? 'border-[#38bdf8]/70' : ''
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  title={showPin ? 'Hide PIN' : 'Show PIN'}
                  aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                  className="sub7-btn inline-flex min-h-[36px] sm:min-h-0 items-center justify-center px-2 py-1 text-xs cursor-pointer"
                >
                  {showPin ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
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
                onChange={(e) => {
                  setDirectWsUrl(e.target.value);
                  onDirectWsUrlChange?.(e.target.value);
                }}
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

          {!isStandaloneClient && onNavigateToFiles && (
            <button
              type="button"
              onClick={onNavigateToFiles}
              className="hidden sm:inline-flex sub7-btn items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderOpen className="h-3.5 w-3.5 text-[#38bdf8]" />
              <span>Files</span>
            </button>
          )}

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

      {(mode === 'direct-node' || sessionQuota) && (
        <div className="sub7-panel flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 font-mono text-[11px]">
          <div className="flex flex-wrap items-center gap-2 text-zinc-200">
            <CreditCard className="h-3.5 w-3.5 text-[#38bdf8] shrink-0" />
            {mode === 'direct-node' || sessionQuota?.source === 'direct-lan' ? (
              <span className="text-[#7dd3fc]">
                DIRECT LAN · Free &amp; Unlimited (zero relay bandwidth cost)
              </span>
            ) : sessionQuota?.planTier === 'pro' ? (
              <span className="text-[#7dd3fc]">
                PRO MONTHLY · Unlimited relay · up to {sessionQuota.maxFps} FPS · All modules unlocked
              </span>
            ) : sessionQuota?.planTier === 'pack' ? (
              <span className="text-[#7dd3fc] tabular-nums">
                TOP-UP PACK · {(sessionQuota.packSecondsRemaining / 3600).toFixed(2)}h ·{' '}
                {(sessionQuota.packBytesRemaining / (1024 * 1024 * 1024)).toFixed(2)} GB left
              </span>
            ) : sessionQuota ? (
              <span className="text-zinc-200 tabular-nums">
                <strong className="text-amber-300">FREE CLOUD RELAY</strong> ·{' '}
                {sessionQuota.sessionRemainingSec !== null
                  ? `${formatDuration(sessionQuota.sessionRemainingSec)} session left`
                  : '15m limit'}{' '}
                ·{' '}
                {sessionQuota.dailyRemainingSec !== null
                  ? `${formatDuration(sessionQuota.dailyRemainingSec)} daily left`
                  : '30m daily'}{' '}
                · {sessionQuota.maxFps} FPS cap
              </span>
            ) : null}
          </div>

          {onNavigateToAccount && (!sessionQuota || sessionQuota.planTier === 'free') && mode === 'nat-relay' && (
            <button
              type="button"
              onClick={onNavigateToAccount}
              className="sub7-btn px-2.5 py-0.5 text-[11px] font-sans font-semibold text-[#7dd3fc] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              Upgrade / Top-Up Pack
            </button>
          )}
        </div>
      )}

      {sessionSavedNotice && (
        <div className="sub7-panel border-[#38bdf8] bg-black px-3 py-1.5 font-mono text-xs text-[#7dd3fc]">
          {sessionSavedNotice}
        </div>
      )}

      {errorMsg && (
        <div className="sub7-panel border-amber-400 bg-black px-3 py-2 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>{errorMsg}</span>
          {onNavigateToAccount && (
            <button
              type="button"
              onClick={onNavigateToAccount}
              className="sub7-btn px-2.5 py-1 text-[11px] font-semibold text-[#7dd3fc] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Account &amp; Plans
            </button>
          )}
        </div>
      )}

      {/* Main Viewport + Minimizable Sub7 Tool Modules */}
      <div className="grid gap-3 lg:grid-cols-12">
        <div className={isStandaloneClient ? 'lg:col-span-12' : 'lg:col-span-8'}>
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
                } ${cursorHidden ? 'cursor-none' : 'cursor-crosshair'} ${
                  chromaticActive ? 'sub7-chromatic-fx' : ''
                } w-full bg-black object-contain touch-none focus:outline-none focus:border-[#737dff]`}
              />

              {pickTargetMode && (
                <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 sub7-panel border-[#38bdf8] bg-[#06407a]/95 px-3 py-1.5 text-xs font-semibold text-white">
                  Click / Tap anywhere on screen to pin Auto Clicker target
                </div>
              )}

              {autoClickTarget && (openPanels.autoclicker || autoClickRunning) && !waitingForRealHost && (
                <div
                  style={{
                    left: `${autoClickTarget.nx * 100}%`,
                    top: `${autoClickTarget.ny * 100}%`,
                  }}
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                  aria-hidden="true"
                >
                  <div className={`h-5 w-5 border-2 ${autoClickRunning ? 'border-[#38bdf8] animate-ping' : 'border-[#737dff]'}`} />
                </div>
              )}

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
                          {wsState === 'disconnected' && mode === 'nat-relay' ? (
                            <ShieldCheck className="h-4 w-4 text-[#7dd3fc]" />
                          ) : (
                            <MonitorIcon className="h-4 w-4 text-[#7dd3fc]" />
                          )}
                          <h2 className="text-sm font-semibold text-white">
                            {wsState === 'disconnected' && mode === 'nat-relay'
                              ? 'Private Session & PIN Required'
                              : mode === 'nat-relay'
                                ? `Waiting for Host PC on "${sessionId}"`
                                : 'Connect to Direct Node.js Host on Target PC'}
                          </h2>
                        </div>
                        <span className="font-mono text-[11px] text-[#7dd3fc]">
                          {wsState === 'connected' ? 'PIN Verified · Bridge Ready' : 'Standby · No Auto-Connect'}
                        </span>
                      </div>

                      <div className="bg-[#06407a] p-3.5 md:p-4 space-y-3">
                        {mode === 'nat-relay' && wsState === 'disconnected' ? (
                          <>
                            <p className="text-xs leading-relaxed text-zinc-100">
                              Connections never start automatically. Enter a{' '}
                              <strong className="text-white">unique Session Name</strong> and a{' '}
                              <strong className="text-white">Session PIN (4+ characters)</strong> matching your host PC.
                            </p>

                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                connectViewer('nat-relay', sessionId);
                              }}
                              className="sub7-well p-3 space-y-2.5 bg-black/90"
                            >
                              <div className="grid gap-2.5 sm:grid-cols-2">
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <label htmlFor="gate-session-id" className="text-[11px] font-medium text-zinc-300">
                                      Unique Session Name
                                    </label>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const nextId = makeUniqueSessionId();
                                        setSessionId(nextId);
                                        onSessionIdChange(nextId);
                                        setErrorMsg(null);
                                        gatePinInputRef.current?.focus();
                                      }}
                                      className="font-mono text-[11px] text-[#7dd3fc] hover:text-white underline underline-offset-2 cursor-pointer"
                                    >
                                      Generate Unique
                                    </button>
                                  </div>
                                  <input
                                    ref={gateSessionInputRef}
                                    id="gate-session-id"
                                    type="text"
                                    value={sessionId}
                                    placeholder="e.g. studio-8k4m"
                                    onChange={(e) => {
                                      setSessionId(e.target.value);
                                      onSessionIdChange(e.target.value);
                                    }}
                                    className="sub7-well w-full min-h-[40px] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                                  />
                                </div>

                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <label htmlFor="gate-pin" className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#7dd3fc]">
                                      <Lock className="h-3 w-3 shrink-0" />
                                      <span>Session PIN (Required)</span>
                                    </label>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setPin(makeRandomPin());
                                        setShowPin(true);
                                        setErrorMsg(null);
                                      }}
                                      className="font-mono text-[11px] text-[#7dd3fc] hover:text-white underline underline-offset-2 cursor-pointer"
                                    >
                                      Generate PIN
                                    </button>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      ref={gatePinInputRef}
                                      id="gate-pin"
                                      type={showPin ? 'text' : 'password'}
                                      value={pin}
                                      placeholder="Min 4 characters"
                                      onChange={(e) => setPin(e.target.value)}
                                      className="sub7-well w-full min-h-[40px] border-[#38bdf8] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#7dd3fc] focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => setShowPin((v) => !v)}
                                      title={showPin ? 'Hide PIN' : 'Show PIN'}
                                      aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                                      className="sub7-btn inline-flex min-h-[40px] items-center justify-center px-2.5 py-1.5 text-xs shrink-0 cursor-pointer"
                                    >
                                      {showPin ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                    </button>
                                  </div>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                <span className="font-mono text-[11px] text-zinc-400">
                                  PIN verification is enforced server-side on every connection.
                                </span>
                                <button
                                  type="submit"
                                  className="sub7-btn-active inline-flex min-h-[40px] items-center gap-1.5 px-4 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <Lock className="h-3.5 w-3.5" />
                                  <span>Connect with PIN</span>
                                </button>
                              </div>
                            </form>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={handleDownloadNatAgent}
                                  className="sub7-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium cursor-pointer"
                                >
                                  <Download className="h-3.5 w-3.5 text-[#38bdf8]" />
                                  <span>Download agent-nat.mjs</span>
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
                                  onModeChange?.('direct-node');
                                  setDirectWsUrl(defaultLoopbackWsUrl);
                                  onDirectWsUrlChange?.(defaultLoopbackWsUrl);
                                  connectViewer('direct-node', defaultLoopbackWsUrl);
                                }}
                                className="text-[11px] text-[#7dd3fc] hover:text-white underline cursor-pointer"
                              >
                                Test Loopback Engine Only
                              </button>
                            </div>
                          </>
                        ) : mode === 'nat-relay' ? (
                          <>
                            <p className="hidden md:block text-xs leading-relaxed text-zinc-100">
                              Session <code className="text-white font-semibold">{sessionId}</code> is PIN-locked and waiting. Run your configured Node.js host on the target PC with the same Session Name &amp; PIN:
                            </p>
                            <div className="sub7-well p-2.5 space-y-1.5">
                              <div className="flex items-center justify-between text-[11px] text-zinc-300">
                                <span>
                                  <span className="md:hidden">Install &amp; run</span>
                                  <span className="hidden md:inline">1. Download pre-configured agent (auto-connects with your Session &amp; PIN)</span>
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
                                  onModeChange?.('direct-node');
                                  setDirectWsUrl(defaultLoopbackWsUrl);
                                  onDirectWsUrlChange?.(defaultLoopbackWsUrl);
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

              <PrankStageOverlay
                screen={activePrankScreen}
                floatingGifs={floatingCc0Gifs}
                onDismissAll={dismissAllPranks}
                onRemoveGif={(instanceId) =>
                  setFloatingCc0Gifs((prev) => prev.filter((item) => item.instanceId !== instanceId))
                }
              />
            </div>
          </div>
        </div>

        {/* Right Column: Minimizable Tool Modules (all collapsed initially; click header bar to expand/minimize) */}
        {!isStandaloneClient && (
          <div className="space-y-2 lg:col-span-4">
            {/* 1. Funny Module (CD Tray, Screen Rotate, Beep, Mute, Prank Combo) */}
            <div className="sub7-panel overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openPanels.funny}
                onClick={() => togglePanel('funny')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('funny');
                  }
                }}
                className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Smile className="h-4 w-4 text-[#7dd3fc] shrink-0" />
                  <h2 className="text-sm font-semibold text-white truncate">Funny</h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px] text-[#7dd3fc]">
                    {isCloudFreeLocked('funny') ? 'PRO · ' : ''}CD · Rotate · FX
                  </span>
                  {openPanels.funny ? <Minus className="h-3.5 w-3.5 text-white" /> : <Plus className="h-3.5 w-3.5 text-white" />}
                </div>
              </div>

              {openPanels.funny && (
                <div className="bg-black p-3 space-y-2.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => sendWinApiCommand('cd:open')}
                      className="sub7-nav-btn inline-flex min-h-[38px] md:min-h-0 items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer"
                    >
                      <Disc className="h-3.5 w-3.5" />
                      <span>Open CD Tray</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sendWinApiCommand('cd:close')}
                      className="sub7-nav-btn inline-flex min-h-[38px] md:min-h-0 items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer"
                    >
                      <Disc className="h-3.5 w-3.5" />
                      <span>Close CD Tray</span>
                    </button>
                  </div>

                  <div>
                    <div className="mb-1 text-[10px] font-mono uppercase text-zinc-400">Rotate Screen</div>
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
                          className="sub7-nav-btn inline-flex min-h-[38px] md:min-h-0 items-center justify-center gap-1 px-2 py-1.5 font-mono text-xs cursor-pointer"
                        >
                          <RotateCw className="h-3 w-3" />
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !cursorHidden;
                        setCursorHidden(next);
                        sendWinApiCommand(next ? 'cursor:hide' : 'cursor:show');
                      }}
                      className={`inline-flex min-h-[38px] md:min-h-0 items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer ${
                        cursorHidden ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
                      }`}
                    >
                      {cursorHidden ? <Eye className="h-3.5 w-3.5 text-[#7dd3fc]" /> : <EyeOff className="h-3.5 w-3.5" />}
                      <span>{cursorHidden ? 'Show Mouse' : 'Hide Mouse'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next = !chromaticActive;
                        setChromaticActive(next);
                        sendWinApiCommand(next ? 'screen:chromatic-on' : 'screen:chromatic-off');
                      }}
                      className={`inline-flex min-h-[38px] md:min-h-0 items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer ${
                        chromaticActive ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
                      }`}
                    >
                      <Palette className={`h-3.5 w-3.5 ${chromaticActive ? 'text-[#7dd3fc] animate-spin' : ''}`} />
                      <span>{chromaticActive ? 'Chromatic: ON' : 'Chromatic Screen'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => sendWinApiCommand('win:beep')}
                      className="sub7-nav-btn inline-flex min-h-[38px] md:min-h-0 items-center justify-center gap-1 px-2 py-1.5 text-xs cursor-pointer"
                    >
                      <Bell className="h-3.5 w-3.5" />
                      <span>Beep</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sendWinApiCommand('win:mute')}
                      className="sub7-nav-btn inline-flex min-h-[38px] md:min-h-0 items-center justify-center gap-1 px-2 py-1.5 text-xs cursor-pointer"
                    >
                      <VolumeX className="h-3.5 w-3.5" />
                      <span>Mute</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        sendWinApiCommand('screen:rotate-180');
                        sendWinApiCommand('win:beep');
                      }}
                      className="sub7-nav-btn inline-flex min-h-[38px] md:min-h-0 items-center justify-center gap-1 px-2 py-1.5 text-xs cursor-pointer"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      <span>Flip+Beep</span>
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
              )}
            </div>

            {/* 2. Pranks (Desktop hello.txt, Host Joke Sounds, Fake BSOD, Interesting OS APIs) */}
            <div className="sub7-panel overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openPanels.pranks}
                onClick={() => togglePanel('pranks')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('pranks');
                  }
                }}
                className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Flame className="h-4 w-4 text-[#7dd3fc] shrink-0" />
                  <h2 className="text-sm font-semibold text-white truncate">Pranks</h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px] text-[#7dd3fc]">
                    {isCloudFreeLocked('pranks') ? 'PRO · ' : ''}WW3 · BSOD · Sound
                  </span>
                  {openPanels.pranks ? <Minus className="h-3.5 w-3.5 text-white" /> : <Plus className="h-3.5 w-3.5 text-white" />}
                </div>
              </div>

              {openPanels.pranks && (
                <div className="bg-black p-3 space-y-3">
                  {/* Stage / Audio Preview Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2 sub7-well px-2.5 py-1.5">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={mirrorPranksOnStage}
                        onChange={(e) => setMirrorPranksOnStage(e.target.checked)}
                        className="accent-[#737dff]"
                      />
                      <span>Show on Stage</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={localSoundPreview}
                        onChange={(e) => setLocalSoundPreview(e.target.checked)}
                        className="accent-[#737dff]"
                      />
                      <span>Play Sound FX</span>
                    </label>
                    {(activePrankScreen || floatingCc0Gifs.length > 0) && (
                      <button
                        type="button"
                        onClick={dismissAllPranks}
                        className="sub7-btn px-2 py-0.5 text-[10px] font-semibold text-rose-300 border-rose-500 cursor-pointer"
                      >
                        Dismiss All
                      </button>
                    )}
                  </div>

                  {/* World War III Nuclear Defense Fake Screen */}
                  <div className="border-t border-[#0284c7]/40 pt-2 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase text-rose-400 font-semibold">
                        <Radiation className="h-3 w-3" />
                        <span>WW3 Nuclear Defense Screen</span>
                      </span>
                      <div className="flex items-center gap-1">
                        {(['DEFCON 1', 'ICBM SALVO', 'FALLOUT'] as const).map((lvl) => (
                          <button
                            key={lvl}
                            type="button"
                            onClick={() => setWw3ThreatLevel(lvl)}
                            className={`px-1.5 py-0.5 font-mono text-[9px] cursor-pointer ${
                              ww3ThreatLevel === lvl ? 'sub7-btn-active' : 'sub7-btn'
                            }`}
                          >
                            {lvl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <input
                      type="text"
                      value={ww3Headline}
                      onChange={(e) => setWw3Headline(e.target.value)}
                      placeholder="Emergency headline..."
                      className="sub7-well w-full px-2 py-1 font-mono text-[11px] text-white focus:border-rose-500 focus:outline-none"
                    />

                    <div className="flex items-center gap-1.5">
                      <label htmlFor="ww3-timer" className="font-mono text-[10px] text-zinc-400 shrink-0">
                        T-Sec:
                      </label>
                      <input
                        id="ww3-timer"
                        type="number"
                        min={15}
                        max={900}
                        value={ww3CountdownSec}
                        onChange={(e) => setWw3CountdownSec(Math.max(15, Math.min(900, Number(e.target.value) || 299)))}
                        className="sub7-well w-16 px-1.5 py-1 font-mono text-xs text-white tabular-nums focus:border-[#737dff] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          sendPrank({
                            action: 'prank:ww3',
                            preset: ww3ThreatLevel,
                            text: ww3Headline,
                            countdownSec: ww3CountdownSec,
                          })
                        }
                        className="sub7-btn-active flex-1 inline-flex items-center justify-center gap-1.5 border-rose-500 bg-rose-900/70 hover:bg-rose-800 px-2.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                      >
                        <Radiation className="h-3.5 w-3.5 text-amber-300" />
                        <span>Launch WW3 Alert</span>
                      </button>
                    </div>
                  </div>

                  {/* Fake BSOD / Matrix / Windows Update */}
                  <div className="border-t border-[#0284c7]/40 pt-2 space-y-1.5">
                    <div className="text-[10px] font-mono uppercase text-[#7dd3fc]">
                      Fake System Takeover Screens (Esc Exits)
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={bsodCode}
                        onChange={(e) => setBsodCode(e.target.value)}
                        placeholder="STOP_CODE"
                        className="sub7-well min-w-0 flex-1 px-2 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => sendPrank({ action: 'prank:bsod', text: bsodCode })}
                        className="sub7-btn-active px-2.5 py-1 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Trigger BSOD
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => sendPrank({ action: 'prank:matrix', text: 'ROOT SHELL · DUMPING RAM' })}
                        className="sub7-nav-btn px-2 py-1.5 font-mono text-[11px] cursor-pointer"
                      >
                        Matrix Hack
                      </button>
                      <button
                        type="button"
                        onClick={() => sendPrank({ action: 'prank:win-update' })}
                        className="sub7-nav-btn px-2 py-1.5 font-mono text-[11px] cursor-pointer"
                      >
                        Win11 99%
                      </button>
                      <button
                        type="button"
                        onClick={dismissAllPranks}
                        className="sub7-btn px-2 py-1.5 font-mono text-[11px] text-zinc-200 cursor-pointer"
                      >
                        Clear Screen
                      </button>
                    </div>
                  </div>

                  {/* Desktop hello.txt */}
                  <div className="border-t border-[#0284c7]/40 pt-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono uppercase text-[#7dd3fc]">Desktop hello.txt</span>
                      <div className="flex items-center gap-1">
                        {([
                          ['Matrix', '>>> MATRIX NODE 0x7 <<<\nWake up, Neo...\nFollow the white rabbit.'],
                          ['Hacker', 'root@host:~# whoami\n> owned_by_sub_v1\nLeave 2 pizzas under desk.'],
                          ['Clean', 'Hello from sub Remote Control!\nHave an awesome day :)'],
                        ] as const).map(([label, preset]) => (
                          <button
                            key={label}
                            type="button"
                            onClick={() => setHelloText(preset)}
                            className="sub7-btn px-1.5 py-0.5 font-mono text-[10px] cursor-pointer"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <textarea
                      rows={2}
                      value={helloText}
                      onChange={(e) => setHelloText(e.target.value)}
                      className="sub7-well w-full px-2 py-1 font-mono text-[11px] text-white focus:border-[#737dff] focus:outline-none"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={helloOpenAfter}
                          onChange={(e) => setHelloOpenAfter(e.target.checked)}
                          className="accent-[#737dff]"
                        />
                        <span>Auto-open</span>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          sendPrank({ action: 'prank:desktop-file', text: helloText, openFile: helloOpenAfter })
                        }
                        className="sub7-btn-active inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold cursor-pointer"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        <span>Create hello.txt</span>
                      </button>
                    </div>
                  </div>

                  {/* Joke, Nuclear & Horror Sounds */}
                  <div className="border-t border-[#0284c7]/40 pt-2 space-y-1.5">
                    <div className="text-[10px] font-mono uppercase text-[#7dd3fc]">
                      Audio FX (Nuclear · Horror · Classic)
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {([
                        ['nuke-eas', 'Nuclear EAS'],
                        ['horror-screech', 'Horror Screech'],
                        ['geiger', 'Geiger Counter'],
                        ['siren', 'Red Siren'],
                        ['fanfare', 'Fanfare'],
                        ['error', 'XP Error'],
                        ['modem', '56k Modem'],
                        ['trombone', 'Sad Horn'],
                      ] as const).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => sendPrank({ action: 'prank:sound', soundId: id as PrankSoundId })}
                          className="sub7-nav-btn inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] cursor-pointer"
                        >
                          <Volume2 className="h-3 w-3 shrink-0" />
                          <span className="truncate">{label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Interesting OS APIs: TTS Speech, MessageBoxW, SwapMouseButton, Open URL */}
                  <div className="border-t border-[#0284c7]/40 pt-2 space-y-2">
                    <div className="text-[10px] font-mono uppercase text-[#7dd3fc]">
                      Interesting OS APIs
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={ttsText}
                        onChange={(e) => setTtsText(e.target.value)}
                        placeholder="Text for PC voice..."
                        className="sub7-well min-w-0 flex-1 px-2 py-1 font-mono text-[11px] text-white focus:border-[#737dff] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => sendPrank({ action: 'prank:tts', text: ttsText })}
                        className="sub7-nav-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                        title="SAPI.SpVoice / macOS say / espeak"
                      >
                        <Volume2 className="h-3 w-3" />
                        <span>Speak TTS</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={msgBoxText}
                        onChange={(e) => setMsgBoxText(e.target.value)}
                        placeholder="Alert popup text..."
                        className="sub7-well min-w-0 flex-1 px-2 py-1 font-mono text-[11px] text-white focus:border-[#737dff] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => sendPrank({ action: 'prank:msgbox', title: 'Windows Notice', text: msgBoxText })}
                        className="sub7-nav-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                        title="user32.dll MessageBoxW / osascript / zenity"
                      >
                        <MessageSquareWarning className="h-3 w-3" />
                        <span>MsgBox</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={prankUrl}
                        onChange={(e) => setPrankUrl(e.target.value)}
                        placeholder="https://..."
                        className="sub7-well min-w-0 flex-1 px-2 py-1 font-mono text-[11px] text-white focus:border-[#737dff] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => sendPrank({ action: 'prank:open-url', text: prankUrl })}
                        className="sub7-nav-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                        title="ShellExecute / open / xdg-open"
                      >
                        <Globe className="h-3 w-3" />
                        <span>Open URL</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => sendPrank({ action: 'prank:swap-mouse' })}
                        className="sub7-nav-btn inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] cursor-pointer"
                        title="user32.dll SwapMouseButton(true)"
                      >
                        <MousePointer className="h-3 w-3" />
                        <span>Swap L/R Mouse</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => sendPrank({ action: 'prank:restore-mouse' })}
                        className="sub7-nav-btn inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] cursor-pointer"
                        title="user32.dll SwapMouseButton(false)"
                      >
                        <MousePointer className="h-3 w-3" />
                        <span>Restore Mouse</span>
                      </button>
                    </div>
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
              )}
            </div>

            {/* 2B. Scary Jumpscares & CC0 Animated GIF Deck */}
            <div className="sub7-panel overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openPanels.scaryGifs}
                onClick={() => togglePanel('scaryGifs')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('scaryGifs');
                  }
                }}
                className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Skull className="h-4 w-4 text-rose-400 shrink-0" />
                  <h2 className="text-sm font-semibold text-white truncate">Scary &amp; CC0 GIFs</h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px] text-[#7dd3fc]">
                    {floatingCc0Gifs.length > 0 ? `${floatingCc0Gifs.length} Live · ` : ''}Horror · CC0 1.0
                  </span>
                  {openPanels.scaryGifs ? <Minus className="h-3.5 w-3.5 text-white" /> : <Plus className="h-3.5 w-3.5 text-white" />}
                </div>
              </div>

              {openPanels.scaryGifs && (
                <div className="bg-black p-3 space-y-3">
                  {/* Scary Jumpscare Modes */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono uppercase text-rose-400 font-semibold">
                        Scary Horror Modes
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setScaryDelaySec(0)}
                          className={`px-1.5 py-0.5 font-mono text-[10px] cursor-pointer ${
                            scaryDelaySec === 0 ? 'sub7-btn-active' : 'sub7-btn'
                          }`}
                        >
                          Instant
                        </button>
                        <button
                          type="button"
                          onClick={() => setScaryDelaySec(5)}
                          className={`px-1.5 py-0.5 font-mono text-[10px] cursor-pointer ${
                            scaryDelaySec === 5 ? 'sub7-btn-active' : 'sub7-btn'
                          }`}
                        >
                          5s Trap
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={scaryMessage}
                      onChange={(e) => setScaryMessage(e.target.value)}
                      placeholder="Scary caption..."
                      className="sub7-well w-full px-2 py-1 font-mono text-[11px] text-white focus:border-rose-500 focus:outline-none"
                    />

                    <div className="grid grid-cols-2 gap-1.5">
                      {([
                        ['entity', 'Hallway Entity'],
                        ['cctv', 'CCTV Cam 04'],
                        ['skull', 'Haunted Skull'],
                        ['terminal', 'Possessed Shell'],
                      ] as const).map(([presetId, label]) => (
                        <button
                          key={presetId}
                          type="button"
                          onClick={() => triggerScaryPrank(presetId)}
                          className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer ${
                            scaryPreset === presetId && activePrankScreen?.kind === 'scary'
                              ? 'sub7-btn-active border-rose-500'
                              : 'sub7-nav-btn text-rose-300 border-rose-800/80 hover:border-rose-500'
                          }`}
                        >
                          <Skull className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{label}</span>
                        </button>
                      ))}
                    </div>

                    {scaryTrapPending && (
                      <div className="sub7-well border-amber-400 px-2.5 py-1 font-mono text-[11px] text-amber-200">
                        5s Jumpscare Trap armed — waiting to strike...
                      </div>
                    )}
                  </div>

                  {/* CC0 Public Domain Animated GIF Spawner */}
                  <div className="border-t border-[#0284c7]/40 pt-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono uppercase text-[#7dd3fc]">
                        CC0 1.0 Public Domain GIF Deck
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={spawnCc0Swarm}
                          className="sub7-btn-active inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold cursor-pointer"
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>Swarm ×6</span>
                        </button>
                        {floatingCc0Gifs.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setFloatingCc0Gifs([])}
                            className="sub7-btn px-2 py-0.5 text-[10px] text-zinc-200 cursor-pointer"
                          >
                            Clear ({floatingCc0Gifs.length})
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {CC0_GIF_LIBRARY.map((asset) => (
                        <button
                          key={asset.id}
                          type="button"
                          onClick={() => spawnCc0Gif(asset.id)}
                          title={`${asset.label} · ${asset.license} · Click to bounce on Stage`}
                          className="sub7-well p-1.5 flex flex-col items-center gap-1 hover:border-[#38bdf8] cursor-pointer group"
                        >
                          <img
                            src={asset.src}
                            alt={asset.label}
                            referrerPolicy="no-referrer"
                            className="h-12 w-12 object-contain bg-black"
                          />
                          <span className="w-full truncate text-center font-mono text-[10px] text-zinc-200 group-hover:text-[#7dd3fc]">
                            {asset.label}
                          </span>
                        </button>
                      ))}
                    </div>

                    <p className="font-mono text-[10px] text-zinc-400">
                      Self-hosted CC0 1.0 animated GIFs · Click any sprite to bounce across the screen, click a floating sprite to pop it.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* 2. Time Interval (Scheduled Shutdown / Restart / Sleep / Lock / Display Off) */}
            <div className="sub7-panel overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openPanels.timers}
                onClick={() => togglePanel('timers')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('timers');
                  }
                }}
                className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Timer className={`h-4 w-4 shrink-0 ${scheduleState?.active ? 'text-amber-300 animate-pulse' : 'text-[#7dd3fc]'}`} />
                  <h2 className="text-sm font-semibold text-white truncate">Time Interval</h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`font-mono text-[11px] tabular-nums ${scheduleState?.active ? 'text-amber-300 font-semibold' : 'text-[#7dd3fc]'}`}>
                    {isCloudFreeLocked('timers') ? 'PRO · ' : ''}
                    {scheduleState?.active
                      ? `${formatDuration(scheduleState.remainingSec)}`
                      : `${scheduleValue}${scheduleUnit === 'min' ? 'm' : 's'}`}
                  </span>
                  {openPanels.timers ? <Minus className="h-3.5 w-3.5 text-white" /> : <Plus className="h-3.5 w-3.5 text-white" />}
                </div>
              </div>

              {openPanels.timers && (
                <div className="bg-black p-3 space-y-2.5">
                  <div className="flex items-center gap-1.5">
                    <label htmlFor="schedule-delay" className="text-xs text-zinc-400 shrink-0">
                      Delay
                    </label>
                    <input
                      id="schedule-delay"
                      type="number"
                      min={0}
                      max={1440}
                      value={scheduleValue}
                      onChange={(e) => setScheduleValue(Math.max(0, Math.min(1440, Number(e.target.value) || 0)))}
                      className="sub7-well w-20 px-2 py-1 font-mono text-xs text-white tabular-nums focus:border-[#737dff] focus:outline-none"
                    />
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => setScheduleUnit('sec')}
                        className={`px-2 py-1 font-mono text-xs cursor-pointer ${scheduleUnit === 'sec' ? 'sub7-btn-active' : 'sub7-btn'}`}
                      >
                        sec
                      </button>
                      <button
                        type="button"
                        onClick={() => setScheduleUnit('min')}
                        className={`px-2 py-1 font-mono text-xs cursor-pointer ${scheduleUnit === 'min' ? 'sub7-btn-active' : 'sub7-btn'}`}
                      >
                        min
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-6 gap-1">
                    {([
                      [0, 'sec', 'Now'],
                      [10, 'sec', '10s'],
                      [30, 'sec', '30s'],
                      [1, 'min', '1m'],
                      [5, 'min', '5m'],
                      [15, 'min', '15m'],
                    ] as const).map(([val, unit, label]) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          setScheduleValue(val);
                          setScheduleUnit(unit);
                        }}
                        className={`py-1 font-mono text-[11px] cursor-pointer ${
                          scheduleValue === val && scheduleUnit === unit ? 'sub7-btn-active' : 'sub7-btn'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => sendScheduleCommand('power:shutdown')}
                      className="sub7-nav-btn inline-flex min-h-[36px] items-center justify-center gap-1.5 px-2 py-1.5 text-xs text-rose-300 cursor-pointer"
                    >
                      <Power className="h-3.5 w-3.5" />
                      <span>Shutdown PC</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sendScheduleCommand('power:restart')}
                      className="sub7-nav-btn inline-flex min-h-[36px] items-center justify-center gap-1.5 px-2 py-1.5 text-xs text-amber-200 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Restart PC</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sendScheduleCommand('power:sleep')}
                      className="sub7-nav-btn inline-flex min-h-[36px] items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer"
                    >
                      <Clock className="h-3.5 w-3.5" />
                      <span>Sleep / Suspend</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sendScheduleCommand('win:lock')}
                      className="sub7-nav-btn inline-flex min-h-[36px] items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>Lock Screen</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sendScheduleCommand('win:monitor-off')}
                      className="sub7-nav-btn inline-flex min-h-[36px] items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer"
                    >
                      <MonitorOff className="h-3.5 w-3.5" />
                      <span>Monitor Off</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sendScheduleCommand('win:mute')}
                      className="sub7-nav-btn inline-flex min-h-[36px] items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer"
                    >
                      <VolumeX className="h-3.5 w-3.5" />
                      <span>Mute Audio</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sendScheduleCommand('screen:rotate-0')}
                      className="sub7-nav-btn inline-flex min-h-[36px] items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      <span>Reset Rot 0°</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sendScheduleCommand('agent:disconnect')}
                      className="sub7-nav-btn inline-flex min-h-[36px] items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer"
                    >
                      <Square className="h-3.5 w-3.5" />
                      <span>Stop Host Agent</span>
                    </button>
                  </div>

                  {scheduleState && (
                    <div
                      className={`sub7-well flex items-center justify-between gap-2 px-2.5 py-1.5 font-mono text-[11px] ${
                        scheduleState.active ? 'border-amber-400 text-amber-200' : 'border-[#38bdf8] text-[#7dd3fc]'
                      }`}
                    >
                      <span className="truncate">
                        {scheduleState.active
                          ? `${scheduleState.action} in ${formatDuration(scheduleState.remainingSec)}`
                          : scheduleState.detail}
                      </span>
                      {scheduleState.active && (
                        <button
                          type="button"
                          onClick={() => sendScheduleCommand('power:abort', 0)}
                          className="sub7-btn px-2 py-0.5 text-[11px] text-rose-300 shrink-0 cursor-pointer"
                        >
                          Abort
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 3. Admin-Task (Remote Process Monitoring & Kill) */}
            <div className="sub7-panel overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openPanels.admintask}
                onClick={() => togglePanel('admintask')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('admintask');
                  }
                }}
                className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <ListChecks className="h-4 w-4 text-[#7dd3fc] shrink-0" />
                  <h2 className="text-sm font-semibold text-white truncate">Admin-Task</h2>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono text-[11px] text-[#7dd3fc] tabular-nums">
                    {processTotal > 0 ? `${processTotal} proc` : 'Processes'}
                  </span>
                  {openPanels.admintask && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        requestHostProcesses();
                      }}
                      disabled={wsState !== 'connected' || !hostConnected}
                      className="sub7-btn inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] disabled:opacity-40 cursor-pointer"
                    >
                      <RefreshCw className={`h-3 w-3 ${loadingProcesses ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                  {openPanels.admintask ? <Minus className="h-3.5 w-3.5 text-white" /> : <Plus className="h-3.5 w-3.5 text-white" />}
                </div>
              </div>

              {openPanels.admintask && (
                <div className="bg-black p-3 space-y-2">
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1 min-w-0">
                      <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
                      <input
                        type="text"
                        value={processFilter}
                        onChange={(e) => setProcessFilter(e.target.value)}
                        placeholder="Filter name or PID..."
                        className="sub7-well w-full pl-6 pr-2 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setProcessesAutoPoll((v) => !v)}
                      className={`px-2 py-1 font-mono text-[11px] whitespace-nowrap shrink-0 cursor-pointer ${
                        processesAutoPoll ? 'sub7-btn-active' : 'sub7-btn'
                      }`}
                    >
                      Auto 3s
                    </button>
                  </div>

                  {!hostConnected ? (
                    <p className="font-mono text-[11px] text-zinc-400 py-1">
                      Connect to a host PC to inspect &amp; kill running processes.
                    </p>
                  ) : filteredProcesses.length === 0 ? (
                    <p className="font-mono text-[11px] text-zinc-400 py-1">
                      {loadingProcesses ? 'Loading host processes...' : 'No matching processes.'}
                    </p>
                  ) : (
                    <div className="sub7-well max-h-56 overflow-y-auto divide-y divide-[#0284c7]/30 font-mono text-[11px]">
                      {filteredProcesses.slice(0, 80).map((proc) => {
                        const armed = confirmKillPid === proc.pid;
                        return (
                          <div key={proc.pid} className="flex items-center justify-between gap-2 px-2 py-1.5 hover:bg-[#06407a]/35">
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-white">{proc.name}</div>
                              <div className="text-[10px] text-zinc-400 tabular-nums">
                                PID {proc.pid} · {proc.memMb.toFixed(1)} MB
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                if (armed) sendKillProcess(proc.pid, proc.name);
                                else setConfirmKillPid(proc.pid);
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold shrink-0 cursor-pointer ${
                                armed ? 'sub7-btn-active border-rose-400 text-rose-200' : 'sub7-btn text-zinc-200 hover:text-rose-300'
                              }`}
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>{armed ? 'Sure?' : 'Kill'}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {processPlatform && (
                    <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                      <span>{processPlatform}</span>
                      <span>Top {Math.min(80, filteredProcesses.length)} by RAM</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 4. Remote Devices (Webcam Live/Snap, Microphones, USB, Disks, Bluetooth) */}
            <div className="sub7-panel overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openPanels.devices}
                onClick={() => togglePanel('devices')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('devices');
                  }
                }}
                className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Webcam className={`h-4 w-4 shrink-0 ${webcamState?.streaming ? 'text-rose-400 animate-pulse' : 'text-[#7dd3fc]'}`} />
                  <h2 className="text-sm font-semibold text-white truncate">Remote Devices</h2>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className={`font-mono text-[11px] tabular-nums ${webcamState?.streaming ? 'text-rose-300 font-semibold' : 'text-[#7dd3fc]'}`}>
                    {isCloudFreeLocked('webcam') ? 'PRO · ' : ''}
                    {webcamState?.streaming ? 'CAM LIVE' : devices.length > 0 ? `${devices.length} dev` : 'Webcam · USB'}
                  </span>
                  {openPanels.devices && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        requestHostDevices();
                      }}
                      disabled={wsState !== 'connected' || !hostConnected}
                      className="sub7-btn inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] disabled:opacity-40 cursor-pointer"
                      title="Scan remote hardware devices"
                    >
                      <RefreshCw className={`h-3 w-3 ${loadingDevices ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                  {openPanels.devices ? <Minus className="h-3.5 w-3.5 text-white" /> : <Plus className="h-3.5 w-3.5 text-white" />}
                </div>
              </div>

              {openPanels.devices && (
                <div className="bg-black p-3 space-y-2.5">
                  {/* Webcam Capture Controls */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[10px] font-mono uppercase text-[#7dd3fc]">Webcam Access</span>
                      <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                        {webcamResolution.w > 0 ? `${webcamResolution.w}×${webcamResolution.h} · ${webcamFrames}f` : 'Standby'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Select remote camera"
                        value={selectedCamId}
                        onChange={(e) => setSelectedCamId(e.target.value)}
                        className="sub7-well min-w-0 flex-1 px-2 py-1 font-mono text-[11px] text-white focus:border-[#737dff] focus:outline-none cursor-pointer"
                      >
                        {cameraDevices.length === 0 ? (
                          <option value="" className="bg-black text-white">Default Camera (Auto)</option>
                        ) : (
                          cameraDevices.map((cam) => (
                            <option key={cam.id} value={cam.id} className="bg-black text-white">
                              {cam.name}
                            </option>
                          ))
                        )}
                      </select>

                      {webcamState?.streaming ? (
                        <button
                          type="button"
                          onClick={() => sendWebcamAction('stop')}
                          className="sub7-btn inline-flex items-center gap-1 border-rose-400 px-2.5 py-1 text-[11px] font-semibold text-rose-300 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <VideoOff className="h-3.5 w-3.5" />
                          <span>Stop</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={wsState !== 'connected' || !hostConnected}
                          onClick={() => sendWebcamAction('start')}
                          className="sub7-btn-active inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer"
                        >
                          <Video className="h-3.5 w-3.5" />
                          <span>Stream</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={wsState !== 'connected' || !hostConnected}
                        onClick={() => sendWebcamAction('snapshot')}
                        className="sub7-nav-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer"
                        title="Capture single webcam photo"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        <span>Snap</span>
                      </button>

                      {webcamFrames > 0 && (
                        <button
                          type="button"
                          onClick={saveWebcamSnapshot}
                          className="sub7-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                          title="Download webcam image as PNG"
                        >
                          <Download className="h-3.5 w-3.5 text-[#38bdf8]" />
                        </button>
                      )}
                    </div>

                    {/* Webcam Video / Snapshot Canvas */}
                    <div className="sub7-well relative overflow-hidden bg-black">
                      <canvas
                        ref={webcamCanvasRef}
                        width={320}
                        height={240}
                        className="w-full max-h-48 object-contain bg-black block"
                      />
                      {webcamFrames === 0 && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center p-2">
                          <Camera className="h-5 w-5 text-zinc-600" />
                          <span className="font-mono text-[10px] text-zinc-500">
                            {hostConnected ? 'Click Stream or Snap to capture host webcam' : 'Connect to a host PC'}
                          </span>
                        </div>
                      )}
                      {webcamState?.streaming && (
                        <div className="pointer-events-none absolute top-1.5 left-1.5 bg-black/80 border border-rose-500 px-1.5 py-0.5 font-mono text-[10px] text-rose-300">
                          ● LIVE · {webcamState.deviceName || 'Cam'}
                        </div>
                      )}
                    </div>

                    {webcamState?.error && (
                      <div className="sub7-well border-amber-400 px-2 py-1 font-mono text-[10px] text-amber-200">
                        {webcamState.error}
                      </div>
                    )}
                  </div>

                  {/* Device Inventory Filters & List */}
                  <div className="border-t border-[#0284c7]/40 pt-2 space-y-1.5">
                    <div className="grid grid-cols-4 gap-1">
                      {([
                        ['all', `All (${devices.length})`],
                        ['camera', `Cams (${devices.filter((d) => d.kind === 'camera').length})`],
                        ['audio', `Audio (${devices.filter((d) => d.kind === 'microphone' || d.kind === 'audio-out').length})`],
                        ['hardware', 'USB/Disk'],
                      ] as const).map(([tabId, label]) => (
                        <button
                          key={tabId}
                          type="button"
                          onClick={() => setDeviceFilter(tabId)}
                          className={`py-1 font-mono text-[10px] cursor-pointer ${
                            deviceFilter === tabId ? 'sub7-btn-active font-semibold' : 'sub7-btn'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {!hostConnected ? (
                      <p className="font-mono text-[11px] text-zinc-400 py-1">
                        Connect to a host PC to scan cameras, mics, USB, disks, and Bluetooth.
                      </p>
                    ) : filteredDevices.length === 0 ? (
                      <p className="font-mono text-[11px] text-zinc-400 py-1">
                        {loadingDevices ? 'Scanning OS hardware...' : 'No devices found in this category.'}
                      </p>
                    ) : (
                      <div className="sub7-well max-h-48 overflow-y-auto divide-y divide-[#0284c7]/30 font-mono text-[11px]">
                        {filteredDevices.map((dev, idx) => (
                          <div key={`${dev.id}-${idx}`} className="flex items-center justify-between gap-2 px-2 py-1.5 hover:bg-[#06407a]/35">
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              {dev.kind === 'camera' && <Camera className="h-3.5 w-3.5 text-[#38bdf8] shrink-0" />}
                              {dev.kind === 'microphone' && <Mic className="h-3.5 w-3.5 text-emerald-300 shrink-0" />}
                              {dev.kind === 'audio-out' && <Speaker className="h-3.5 w-3.5 text-[#9ba3ff] shrink-0" />}
                              {dev.kind === 'usb' && <Usb className="h-3.5 w-3.5 text-amber-300 shrink-0" />}
                              {dev.kind === 'disk' && <HardDrive className="h-3.5 w-3.5 text-zinc-300 shrink-0" />}
                              {dev.kind === 'bluetooth' && <Bluetooth className="h-3.5 w-3.5 text-sky-400 shrink-0" />}
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-white">{dev.name}</div>
                                <div className="truncate text-[10px] text-zinc-400">{dev.detail || dev.id}</div>
                              </div>
                            </div>
                            {dev.kind === 'camera' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedCamId(dev.id);
                                  sendWebcamAction('start', dev.id);
                                }}
                                className="sub7-btn px-2 py-0.5 text-[10px] text-[#7dd3fc] shrink-0 cursor-pointer"
                              >
                                Stream
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {devicesPlatform && (
                      <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                        <span>{devicesPlatform}</span>
                        <span>Cameras · Audio · USB · Disks</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* 5. Auto Clicker (Time-Controlled) */}
            <div className="sub7-panel overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openPanels.autoclicker}
                onClick={() => togglePanel('autoclicker')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('autoclicker');
                  }
                }}
                className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Crosshair className={`h-4 w-4 shrink-0 ${autoClickRunning ? 'text-[#38bdf8] animate-pulse' : 'text-[#7dd3fc]'}`} />
                  <h2 className="text-sm font-semibold text-white truncate">Auto Clicker</h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`font-mono text-[11px] tabular-nums ${autoClickRunning ? 'text-[#38bdf8] font-semibold' : 'text-[#7dd3fc]'}`}>
                    {isCloudFreeLocked('autoclicker') ? 'PRO · ' : ''}
                    {autoClickRunning ? `ON · ${autoClickCount}` : `${autoClickIntervalMs}ms`}
                  </span>
                  {openPanels.autoclicker ? <Minus className="h-3.5 w-3.5 text-white" /> : <Plus className="h-3.5 w-3.5 text-white" />}
                </div>
              </div>

              {openPanels.autoclicker && (
                <div className="bg-black p-3 space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label htmlFor="ac-interval" className="block text-[11px] text-zinc-400">
                        Interval (ms)
                      </label>
                      <input
                        id="ac-interval"
                        type="number"
                        min={25}
                        max={60000}
                        disabled={autoClickRunning}
                        value={autoClickIntervalMs}
                        onChange={(e) => setAutoClickIntervalMs(Math.max(25, Math.min(60000, Number(e.target.value) || 100)))}
                        className="sub7-well w-full px-2 py-1 font-mono text-xs text-white tabular-nums disabled:opacity-50 focus:border-[#737dff] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ac-duration" className="block text-[11px] text-zinc-400">
                        Duration (sec, 0=∞)
                      </label>
                      <input
                        id="ac-duration"
                        type="number"
                        min={0}
                        max={86400}
                        disabled={autoClickRunning}
                        value={autoClickDurationSec}
                        onChange={(e) => setAutoClickDurationSec(Math.max(0, Math.min(86400, Number(e.target.value) || 0)))}
                        className="sub7-well w-full px-2 py-1 font-mono text-xs text-white tabular-nums disabled:opacity-50 focus:border-[#737dff] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-1">
                    {[50, 100, 250, 1000].map((ms) => (
                      <button
                        key={ms}
                        type="button"
                        disabled={autoClickRunning}
                        onClick={() => setAutoClickIntervalMs(ms)}
                        className={`py-1 font-mono text-[11px] disabled:opacity-50 cursor-pointer ${
                          autoClickIntervalMs === ms ? 'sub7-btn-active' : 'sub7-btn'
                        }`}
                      >
                        {ms}ms
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-3 gap-1">
                    {([
                      ['left', 'Left'],
                      ['right', 'Right'],
                      ['double', 'Double'],
                    ] as const).map(([btnId, label]) => (
                      <button
                        key={btnId}
                        type="button"
                        disabled={autoClickRunning}
                        onClick={() => setAutoClickButton(btnId)}
                        className={`py-1 text-xs disabled:opacity-50 cursor-pointer ${
                          autoClickButton === btnId ? 'sub7-btn-active font-semibold' : 'sub7-btn'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPickTargetMode((v) => !v)}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs cursor-pointer ${
                        pickTargetMode ? 'sub7-btn-active font-semibold' : 'sub7-btn'
                      }`}
                    >
                      <Crosshair className="h-3.5 w-3.5" />
                      <span>
                        {pickTargetMode
                          ? 'Click Screen Now...'
                          : autoClickTarget
                            ? `Pinned (${Math.round(autoClickTarget.nx * 100)}%, ${Math.round(autoClickTarget.ny * 100)}%)`
                            : 'Pick Spot on Screen'}
                      </span>
                    </button>
                    {autoClickTarget && (
                      <button
                        type="button"
                        onClick={() => setAutoClickTarget(null)}
                        className="sub7-btn px-2 py-1.5 font-mono text-[11px] cursor-pointer"
                        title="Use live cursor position"
                      >
                        Cursor
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="font-mono text-[11px] text-zinc-300 tabular-nums">
                      Clicks: <span className="text-[#38bdf8] font-semibold">{autoClickCount}</span>
                      {' · '}
                      {autoClickRemainingSec !== null ? formatDuration(autoClickRemainingSec) : autoClickDurationSec > 0 ? `${autoClickDurationSec}s` : 'Manual'}
                    </div>
                    {autoClickRunning ? (
                      <button
                        type="button"
                        onClick={stopAutoClicker}
                        className="sub7-btn inline-flex items-center gap-1.5 border-rose-400 px-3 py-1.5 text-xs font-semibold text-rose-300 cursor-pointer"
                      >
                        <Square className="h-3 w-3" />
                        <span>Stop</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={wsState !== 'connected' || !hostConnected}
                        onClick={startAutoClicker}
                        className="sub7-btn-active inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                      >
                        <Play className="h-3 w-3" />
                        <span>Start</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* 5. Host System Audio (Web Audio API + Audio-Only Build) */}
            <div className="sub7-panel overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openPanels.audio}
                onClick={() => togglePanel('audio')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('audio');
                  }
                }}
                className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {audioEnabled ? (
                    <Volume2 className="h-4 w-4 text-[#7dd3fc] shrink-0" />
                  ) : (
                    <VolumeX className="h-4 w-4 text-zinc-200 shrink-0" />
                  )}
                  <h2 className="text-sm font-semibold text-white truncate">Host System Audio</h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      audioEnabled && hostAudioStreaming
                        ? 'text-[#7dd3fc]'
                        : audioEnabled
                          ? 'text-amber-300'
                          : 'text-zinc-300'
                    }`}
                  >
                    {isCloudFreeLocked('audio') ? 'PRO · ' : ''}
                    {audioEnabled ? (hostAudioStreaming ? 'PLAYING' : 'LISTENING') : 'MUTED'}
                  </span>
                  {openPanels.audio ? <Minus className="h-3.5 w-3.5 text-white" /> : <Plus className="h-3.5 w-3.5 text-white" />}
                </div>
              </div>

              {openPanels.audio && (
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
              )}
            </div>

            {/* 6. Real-Time Network Latency (Ping) Monitor */}
            <div className="sub7-panel overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openPanels.ping}
                onClick={() => togglePanel('ping')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('ping');
                  }
                }}
                className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Activity className={`h-4 w-4 shrink-0 ${latencyStats.tier.textClass}`} />
                  <h2 className="text-sm font-semibold text-white truncate">Network Latency (Ping)</h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`font-mono text-[11px] font-semibold ${latencyStats.tier.textClass}`}>
                    {rttMs !== null ? `${rttMs} ms` : latencyStats.tier.label}
                  </span>
                  {openPanels.ping && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        e.currentTarget.blur();
                        sendPing();
                      }}
                      disabled={wsState !== 'connected'}
                      className="sub7-btn px-2 py-0.5 font-mono text-[11px] disabled:opacity-40 cursor-pointer"
                    >
                      Ping
                    </button>
                  )}
                  {openPanels.ping ? <Minus className="h-3.5 w-3.5 text-white" /> : <Plus className="h-3.5 w-3.5 text-white" />}
                </div>
              </div>

              {openPanels.ping && (
                <div className="bg-black p-3 space-y-2.5">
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
              )}
            </div>

            {/* 7. Host Diagnostics (CPU & Memory — Inactive by Default) */}
            <div className="sub7-panel overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openPanels.diagnostics}
                onClick={() => togglePanel('diagnostics')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('diagnostics');
                  }
                }}
                className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Cpu className={`h-4 w-4 shrink-0 ${diagnosticsEnabled ? 'text-[#7dd3fc]' : 'text-zinc-300'}`} />
                  <h2 className="text-sm font-semibold text-white truncate">Host Diagnostics</h2>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      diagnosticsEnabled && hostConnected ? 'text-[#7dd3fc]' : 'text-zinc-300'
                    }`}
                  >
                    {diagnosticsEnabled && hostStats ? `${hostStats.cpuPercent.toFixed(0)}% CPU` : diagnosticsEnabled ? 'POLL' : 'OFF'}
                  </span>
                  {openPanels.diagnostics ? <Minus className="h-3.5 w-3.5 text-white" /> : <Plus className="h-3.5 w-3.5 text-white" />}
                </div>
              </div>

              {openPanels.diagnostics && (
                <div className="bg-black p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-zinc-400">
                      {diagnosticsEnabled ? (hostConnected ? 'Polling every 1.5s' : 'Waiting for host') : 'Idle (0 packets)'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {diagnosticsEnabled && (
                        <button
                          type="button"
                          onClick={requestHostStats}
                          disabled={wsState !== 'connected' || !hostConnected}
                          className="sub7-btn px-2 py-0.5 font-mono text-[11px] disabled:opacity-40 cursor-pointer"
                        >
                          Pull
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDiagnosticsEnabled((prev) => !prev)}
                        className={`px-2 py-0.5 font-mono text-[11px] font-semibold cursor-pointer ${
                          diagnosticsEnabled ? 'sub7-btn-active' : 'sub7-btn'
                        }`}
                      >
                        {diagnosticsEnabled ? 'Disable' : 'Enable'}
                      </button>
                    </div>
                  </div>

                  {!diagnosticsEnabled ? (
                    <p className="text-[11px] leading-relaxed text-zinc-400">
                      Zero telemetry packets requested until you click <span className="font-mono text-[#38bdf8]">Enable</span>.
                    </p>
                  ) : !hostConnected ? (
                    <p className="font-mono text-[11px] text-zinc-400 py-1">
                      Waiting for connected host agent…
                    </p>
                  ) : !hostStats ? (
                    <p className="font-mono text-[11px] text-zinc-300 py-1">
                      Requesting host CPU &amp; memory telemetry…
                    </p>
                  ) : (
                    <div className="space-y-2.5">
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
              )}
            </div>

            {/* 8. Active Remote PC Sessions */}
            <div className="sub7-panel overflow-hidden">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={openPanels.sessions}
                onClick={() => togglePanel('sessions')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePanel('sessions');
                  }
                }}
                className="sub7-titlebar flex items-center justify-between gap-2 px-3 py-2 cursor-pointer select-none"
              >
                <h2 className="text-sm font-semibold text-white truncate">Active Remote PC Sessions</h2>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono text-[11px] text-[#7dd3fc] tabular-nums">
                    {activeSessions.length} online
                  </span>
                  {openPanels.sessions && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void fetchSessions();
                      }}
                      className="sub7-btn inline-flex items-center gap-1 px-1.5 py-0.5 text-xs cursor-pointer"
                    >
                      <RefreshCw className={`h-3 w-3 ${loadingSessions ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                  {openPanels.sessions ? <Minus className="h-3.5 w-3.5 text-white" /> : <Plus className="h-3.5 w-3.5 text-white" />}
                </div>
              </div>

              {openPanels.sessions && (
                <div className="bg-black p-3">
                  {activeSessions.length === 0 ? (
                    <p className="text-xs leading-relaxed text-zinc-300 py-1">
                      No Node.js hosts connected on <code className="text-[#38bdf8]">/ws</code> yet.
                    </p>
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
                              {s.hasPin && (
                                <Lock className="h-3 w-3 text-[#7dd3fc] shrink-0" aria-label="PIN protected" />
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-zinc-400 truncate">
                              {s.hostLabel}
                              {s.width > 0 ? ` · ${s.width}×${s.height}` : ''}
                              {s.hasPin ? ' · PIN Locked' : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setMode('nat-relay');
                              onModeChange?.('nat-relay');
                              setSessionId(s.sessionId);
                              onSessionIdChange(s.sessionId);
                              if (pin.trim().length >= 4) {
                                connectViewer('nat-relay', s.sessionId);
                              } else {
                                setErrorMsg(`Enter the PIN for session "${s.sessionId}" and click Connect.`);
                                (gatePinInputRef.current ?? pinInputRef.current)?.focus();
                              }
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
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
