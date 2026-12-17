import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  File,
  FileArchive,
  FileCode,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Home,
  Loader2,
  Lock,
  Monitor,
  Play,
  RefreshCw,
  Search,
  Square,
  Terminal,
} from 'lucide-react';
import type { ConnectionMode } from './LiveStudioView.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  HostFileDownloadChunkMessage,
  HostFilesListMessage,
  RemoteFileEntry,
  RemoteFileRoot,
  ServerToClientMessage,
  SessionSummary,
} from '../types/protocol.ts';

interface RemoteFilesViewProps {
  initialSessionId: string;
  initialMode?: ConnectionMode;
  initialWsUrl?: string;
  onSessionIdChange: (id: string) => void;
  onModeChange?: (mode: ConnectionMode) => void;
  onDirectWsUrlChange?: (url: string) => void;
  onNavigateToAgents?: () => void;
  onNavigateToStudio?: () => void;
}

interface TransferItem {
  requestId: string;
  fileName: string;
  path: string;
  totalSize: number;
  receivedBytes: number;
  status: 'downloading' | 'completed' | 'error';
  error?: string;
  updatedAt: number;
}

type SortField = 'name' | 'size' | 'mtime';
type SortDir = 'asc' | 'desc';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTimestamp(ms: number): string {
  if (!ms) return '—';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

function decodeBase64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  if (!b64) return new Uint8Array(new ArrayBuffer(0));
  const bin = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function buildBreadcrumbs(currentPath: string): Array<{ label: string; path: string }> {
  if (!currentPath) return [];
  // Windows path like C:\Users\Name or C:\
  const winMatch = currentPath.match(/^([a-zA-Z]:\\?)(.*)$/);
  if (winMatch && currentPath.includes('\\')) {
    const rootPart = winMatch[1].endsWith('\\') ? winMatch[1] : `${winMatch[1]}\\`;
    const rest = winMatch[2].split(/\\+/).filter(Boolean);
    const crumbs = [{ label: rootPart, path: rootPart }];
    let acc = rootPart;
    for (const seg of rest) {
      acc = acc.endsWith('\\') ? `${acc}${seg}` : `${acc}\\${seg}`;
      crumbs.push({ label: seg, path: acc });
    }
    return crumbs;
  }

  // POSIX / Sandbox path
  if (currentPath.startsWith('/')) {
    const parts = currentPath.split('/').filter(Boolean);
    const crumbs = [{ label: '/', path: '/' }];
    let acc = '';
    for (const seg of parts) {
      acc += `/${seg}`;
      crumbs.push({ label: seg, path: acc });
    }
    return crumbs;
  }

  return [{ label: currentPath, path: currentPath }];
}

function renderFileIcon(entry: RemoteFileEntry) {
  if (entry.kind === 'dir') {
    return <Folder className="h-4 w-4 text-[#38bdf8] shrink-0" />;
  }
  const lower = entry.name.toLowerCase();
  if (/\.(png|jpe?g|gif|webp|svg|bmp|ico)$/.test(lower)) {
    return <FileImage className="h-4 w-4 text-[#7dd3fc] shrink-0" />;
  }
  if (/\.(ts|tsx|js|mjs|cjs|jsx|py|json|yml|yaml|toml|html|css|sh|ps1)$/.test(lower)) {
    return <FileCode className="h-4 w-4 text-[#9ba3ff] shrink-0" />;
  }
  if (/\.(zip|tar|gz|7z|rar|bz2)$/.test(lower)) {
    return <FileArchive className="h-4 w-4 text-amber-300 shrink-0" />;
  }
  if (/\.(txt|md|log|csv|ini|cfg)$/.test(lower)) {
    return <FileText className="h-4 w-4 text-zinc-300 shrink-0" />;
  }
  return <File className="h-4 w-4 text-zinc-400 shrink-0" />;
}

export function RemoteFilesView({
  initialSessionId,
  initialMode = 'nat-relay',
  initialWsUrl,
  onSessionIdChange,
  onModeChange,
  onDirectWsUrlChange,
  onNavigateToAgents,
  onNavigateToStudio,
}: RemoteFilesViewProps) {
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
  const [directWsUrl, setDirectWsUrl] = useState(
    initialWsUrl?.trim() || 'ws://192.168.1.50:8080/ws',
  );
  const [sessionId, setSessionId] = useState(initialSessionId);
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [wsState, setWsState] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [hostConnected, setHostConnected] = useState(false);
  const [hostLabel, setHostLabel] = useState('Remote PC');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeSessions, setActiveSessions] = useState<SessionSummary[]>([]);
  const sessionInputRef = useRef<HTMLInputElement | null>(null);
  const pinInputRef = useRef<HTMLInputElement | null>(null);

  // File browser state
  const [currentPath, setCurrentPath] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [editingPath, setEditingPath] = useState(false);
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [roots, setRoots] = useState<RemoteFileRoot[]>([]);
  const [entries, setEntries] = useState<RemoteFileEntry[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [hostPlatform, setHostPlatform] = useState('');
  const [listError, setListError] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [transfers, setTransfers] = useState<TransferItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const autoRequestedForHostRef = useRef(false);
  const downloadChunksRef = useRef<Map<string, Uint8Array<ArrayBuffer>[]>>(new Map());

  useEffect(() => {
    setSessionId(initialSessionId);
  }, [initialSessionId]);

  const fetchSessions = useCallback(async () => {
    try {
      const res = await fetch('/api/sessions');
      if (res.ok) {
        const data = (await res.json()) as { sessions: SessionSummary[] };
        setActiveSessions(data.sessions);
      }
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    void fetchSessions();
    const timer = window.setInterval(() => {
      void fetchSessions();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [fetchSessions]);

  const requestDirectory = useCallback((targetPath?: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    setLoadingList(true);
    setListError(null);
    ws.send(
      JSON.stringify({
        type: 'host:files-list-request',
        path: targetPath ?? '',
      }),
    );
  }, []);

  const requestDownload = useCallback(
    (entry: RemoteFileEntry) => {
      if (entry.kind === 'dir') {
        requestDirectory(entry.path);
        return;
      }
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !hostConnected) {
        setListError('Connect to an active host PC before downloading files.');
        return;
      }
      const requestId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      downloadChunksRef.current.set(requestId, []);
      setTransfers((prev) => [
        {
          requestId,
          fileName: entry.name,
          path: entry.path,
          totalSize: entry.size,
          receivedBytes: 0,
          status: 'downloading',
          updatedAt: Date.now(),
        },
        ...prev.slice(0, 7),
      ]);
      ws.send(
        JSON.stringify({
          type: 'host:file-download-request',
          path: entry.path,
          requestId,
        }),
      );
    },
    [hostConnected, requestDirectory],
  );

  const disconnectWs = useCallback(() => {
    autoRequestedForHostRef.current = false;
    downloadChunksRef.current.clear();
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setWsState('disconnected');
    setHostConnected(false);
    setLoadingList(false);
  }, []);

  useEffect(() => {
    return () => {
      disconnectWs();
    };
  }, [disconnectWs]);

  const handleDownloadChunk = useCallback((msg: HostFileDownloadChunkMessage) => {
    if (msg.error) {
      downloadChunksRef.current.delete(msg.requestId);
      setTransfers((prev) =>
        prev.map((t) =>
          t.requestId === msg.requestId
            ? { ...t, status: 'error', error: msg.error, updatedAt: Date.now() }
            : t,
        ),
      );
      return;
    }

    const bytes = decodeBase64ToBytes(msg.dataBase64 || '');
    const bucket = downloadChunksRef.current.get(msg.requestId) ?? [];
    bucket.push(bytes);
    downloadChunksRef.current.set(msg.requestId, bucket);

    const accumulated = bucket.reduce((sum, part) => sum + part.byteLength, 0);

    if (msg.done) {
      downloadChunksRef.current.delete(msg.requestId);
      const blob = new Blob(bucket, { type: msg.mimeType || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = msg.fileName || 'remote-file';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    }

    setTransfers((prev) => {
      const exists = prev.some((t) => t.requestId === msg.requestId);
      const updated: TransferItem = {
        requestId: msg.requestId,
        fileName: msg.fileName,
        path: msg.path,
        totalSize: msg.totalSize || accumulated,
        receivedBytes: accumulated,
        status: msg.done ? 'completed' : 'downloading',
        updatedAt: Date.now(),
      };
      if (!exists) return [updated, ...prev.slice(0, 7)];
      return prev.map((t) => (t.requestId === msg.requestId ? updated : t));
    });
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
          setErrorMsg('Enter a unique Session Name (3+ characters) before connecting.');
          sessionInputRef.current?.focus();
          return;
        }
        if (cleanPin.length < 4) {
          setErrorMsg('Enter your Session PIN (at least 4 characters) to browse remote files.');
          pinInputRef.current?.focus();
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
          void saveSessionName(resolvedRelaySession);
        }
      }

      disconnectWs();
      setErrorMsg(null);
      setListError(null);
      setEntries([]);
      setRoots([]);
      setCurrentPath('');
      setParentPath(null);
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
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) return;

        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerToClientMessage;
        } catch {
          return;
        }

        if (msg.type === 'session:joined' || msg.type === 'session:state') {
          setHostConnected(msg.hostConnected);
          setHostLabel(msg.hostLabel);
          if (msg.hostConnected && !autoRequestedForHostRef.current) {
            autoRequestedForHostRef.current = true;
            setLoadingList(true);
            ws.send(JSON.stringify({ type: 'host:files-list-request', path: '' }));
          } else if (!msg.hostConnected) {
            autoRequestedForHostRef.current = false;
          }
        } else if (msg.type === 'host:files-list') {
          const listMsg = msg as HostFilesListMessage;
          setLoadingList(false);
          setCurrentPath(listMsg.currentPath);
          setPathInput(listMsg.currentPath);
          setParentPath(listMsg.parentPath);
          setRoots(Array.isArray(listMsg.roots) ? listMsg.roots : []);
          setEntries(Array.isArray(listMsg.entries) ? listMsg.entries : []);
          setTotalCount(listMsg.totalCount || 0);
          setTruncated(Boolean(listMsg.truncated));
          setHostPlatform(listMsg.platform || '');
          setListError(listMsg.error || null);
        } else if (msg.type === 'host:file-download') {
          handleDownloadChunk(msg as HostFileDownloadChunkMessage);
        } else if (msg.type === 'session:error') {
          const fatalJoinError =
            msg.code === 'INVALID_PIN' ||
            msg.code === 'PIN_REQUIRED' ||
            msg.code === 'INVALID_SESSION_ID' ||
            msg.code === 'VIEWER_LIMIT_REACHED' ||
            msg.code === 'QUOTA_EXCEEDED';
          if (fatalJoinError) {
            disconnectWs();
          }
          setErrorMsg(msg.message);
          setLoadingList(false);
          if (msg.code === 'INVALID_PIN' || msg.code === 'PIN_REQUIRED') {
            window.setTimeout(() => pinInputRef.current?.focus(), 30);
          } else if (msg.code === 'INVALID_SESSION_ID') {
            window.setTimeout(() => sessionInputRef.current?.focus(), 30);
          }
        }
      };

      ws.onclose = () => {
        autoRequestedForHostRef.current = false;
        setWsState('disconnected');
        setHostConnected(false);
        setLoadingList(false);
      };

      ws.onerror = () => {
        setErrorMsg(
          targetMode === 'direct-node'
            ? `Failed to connect to ${url}. Ensure your host server is running and reachable.`
            : 'WebSocket bridge connection failed.',
        );
        setLoadingList(false);
      };
    },
    [
      defaultRelayWsUrl,
      disconnectWs,
      handleDownloadChunk,
      onSessionIdChange,
      pin,
      saveSessionName,
      token,
      user,
    ],
  );

  // Never auto-connect on load: focus PIN (if session is set) or Session Name
  useEffect(() => {
    if (mode !== 'nat-relay') return;
    const timer = window.setTimeout(() => {
      if (sessionId.trim().length >= 3) {
        pinInputRef.current?.focus();
      } else {
        sessionInputRef.current?.focus();
      }
    }, 50);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const breadcrumbs = useMemo(() => buildBreadcrumbs(currentPath), [currentPath]);

  const displayedEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries;
    const sorted = [...filtered].sort((a, b) => {
      if (a.kind === 'dir' && b.kind !== 'dir') return -1;
      if (a.kind !== 'dir' && b.kind === 'dir') return 1;
      let cmp = 0;
      if (sortField === 'size') {
        cmp = a.size - b.size;
      } else if (sortField === 'mtime') {
        cmp = a.mtimeMs - b.mtimeMs;
      } else {
        cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return sorted;
  }, [entries, searchQuery, sortDir, sortField]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const activeDownloadPaths = useMemo(
    () => new Set(transfers.filter((t) => t.status === 'downloading').map((t) => t.path)),
    [transfers],
  );

  const onlineRelayHosts = useMemo(
    () => activeSessions.filter((s) => s.hostConnected),
    [activeSessions],
  );

  return (
    <div className="space-y-2.5 md:space-y-3">
      {/* Connection Bar */}
      <div className="sub7-panel flex flex-col gap-2 p-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
          <div className="sub7-well grid grid-cols-2 sm:flex items-center gap-1 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('nat-relay');
                onModeChange?.('nat-relay');
                disconnectWs();
              }}
              className={`min-h-[36px] sm:min-h-0 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'nat-relay' ? 'sub7-btn-active font-semibold' : 'sub7-nav-btn'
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
                mode === 'direct-node' ? 'sub7-btn-active font-semibold' : 'sub7-nav-btn'
              }`}
            >
              <span className="sm:hidden">Direct WS</span>
              <span className="hidden sm:inline">Direct LAN Host (ws://)</span>
            </button>
          </div>

          {mode === 'nat-relay' ? (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="files-session-id" className="text-xs text-zinc-300 shrink-0">
                Session:
              </label>
              <input
                ref={sessionInputRef}
                id="files-session-id"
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
              <label htmlFor="files-pin" className="inline-flex items-center gap-1 text-xs font-semibold text-[#7dd3fc] shrink-0">
                <Lock className="h-3 w-3 shrink-0" />
                <span>PIN:</span>
              </label>
              <div className="flex items-center gap-1">
                <input
                  ref={pinInputRef}
                  id="files-pin"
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
              <label htmlFor="files-direct-ws" className="text-xs text-zinc-300 whitespace-nowrap shrink-0">
                Host WS:
              </label>
              <input
                id="files-direct-ws"
                type="text"
                value={directWsUrl}
                onChange={(e) => {
                  setDirectWsUrl(e.target.value);
                  onDirectWsUrlChange?.(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    connectViewer('direct-node', directWsUrl);
                  }
                }}
                placeholder="ws://192.168.1.50:8080/ws"
                className="sub7-well min-w-0 flex-1 sm:flex-none sm:w-72 min-h-[36px] sm:min-h-0 px-2.5 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5">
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
                    ? hostLabel
                    : 'Waiting for host'
                  : wsState}
              </span>
            </span>
            {hostPlatform && (
              <>
                <span className="text-[#7f8794]">·</span>
                <span className="hidden sm:inline text-zinc-400">{hostPlatform}</span>
              </>
            )}
          </div>

          {onNavigateToStudio && (
            <button
              type="button"
              onClick={onNavigateToStudio}
              className="sub7-btn hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Monitor className="h-3.5 w-3.5 text-[#38bdf8]" />
              <span>Remote Desktop</span>
            </button>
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

      {errorMsg && (
        <div className="sub7-panel border-amber-400 bg-black px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-amber-300 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main File System Workspace */}
      <div className="grid gap-3 lg:grid-cols-12 items-start">
        {/* Left Sidebar: Quick Roots & Transfers */}
        <aside className="space-y-3 lg:col-span-3">
          <div className="sub7-panel overflow-hidden">
            <div className="sub7-titlebar flex items-center justify-between px-3 py-2">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-[#7dd3fc] shrink-0" />
                <h2 className="text-sm font-semibold text-white">Locations</h2>
              </div>
              <span className="font-mono text-[11px] text-[#7dd3fc] tabular-nums">
                {roots.length > 0 ? `${roots.length} roots` : 'Standby'}
              </span>
            </div>

            <div className="bg-black p-2">
              {!hostConnected ? (
                <p className="px-1.5 py-2 text-xs text-zinc-400">
                  Connect to a remote host to list drives and folders.
                </p>
              ) : roots.length === 0 ? (
                <p className="px-1.5 py-2 text-xs text-zinc-400">
                  {loadingList ? 'Loading locations...' : 'No root shortcuts reported.'}
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1">
                  {roots.map((root) => {
                    const isActive = currentPath === root.path;
                    return (
                      <button
                        key={root.path}
                        type="button"
                        onClick={() => requestDirectory(root.path)}
                        className={`flex min-h-[38px] items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                          isActive ? 'sub7-nav-btn-active font-semibold' : 'sub7-nav-btn'
                        }`}
                        title={root.path}
                      >
                        {root.label.toLowerCase().includes('home') ? (
                          <Home className="h-3.5 w-3.5 shrink-0" />
                        ) : root.path.endsWith(':\\') || root.path === '/' ? (
                          <HardDrive className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <Folder className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="truncate flex-1">{root.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Online Relay Hosts Quick Switch */}
          {onlineRelayHosts.length > 0 && (
            <div className="sub7-panel overflow-hidden">
              <div className="sub7-titlebar flex items-center justify-between px-3 py-2">
                <h2 className="text-sm font-semibold text-white">Online Hosts</h2>
                <span className="font-mono text-[11px] text-[#7dd3fc] tabular-nums">
                  {onlineRelayHosts.length}
                </span>
              </div>
              <div className="bg-black divide-y divide-[#0284c7]/30">
                {onlineRelayHosts.map((s) => (
                  <div key={s.sessionId} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <div className="font-mono text-xs text-white truncate">{s.sessionId}</div>
                      <div className="text-[11px] text-zinc-400 truncate">{s.hostLabel}</div>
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
                            setErrorMsg(`Enter the PIN for session "${s.sessionId}" above and click Connect.`);
                            pinInputRef.current?.focus();
                          }
                        }}
                        className="sub7-btn px-2.5 py-1 text-xs whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Open
                      </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Downloads Queue / History */}
          <div className="sub7-panel overflow-hidden">
            <div className="sub7-titlebar flex items-center justify-between px-3 py-2">
              <div className="flex items-center gap-2">
                <Download className="h-4 w-4 text-[#7dd3fc] shrink-0" />
                <h2 className="text-sm font-semibold text-white">Downloads</h2>
              </div>
              {transfers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTransfers((prev) => prev.filter((t) => t.status === 'downloading'))}
                  className="font-mono text-[11px] text-[#7dd3fc] hover:text-white cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="bg-black p-2.5">
              {transfers.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  Select any file on the right and click Download to save it locally.
                </p>
              ) : (
                <div className="space-y-2">
                  {transfers.map((item) => {
                    const pct =
                      item.totalSize > 0
                        ? Math.min(100, Math.round((item.receivedBytes / item.totalSize) * 100))
                        : item.status === 'completed'
                          ? 100
                          : 0;
                    return (
                      <div key={item.requestId} className="sub7-well p-2 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono text-white truncate" title={item.path}>
                            {item.fileName}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums shrink-0">
                            {item.status === 'completed' && (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" />
                                <span className="text-emerald-300">Saved</span>
                              </>
                            )}
                            {item.status === 'downloading' && (
                              <span className="text-[#38bdf8]">{pct}%</span>
                            )}
                            {item.status === 'error' && (
                              <span className="text-rose-300">Failed</span>
                            )}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden border border-[#7f8794]/40 bg-black">
                          <div
                            style={{ width: `${pct}%` }}
                            className={`h-full transition-all duration-150 ${
                              item.status === 'error'
                                ? 'bg-rose-500'
                                : item.status === 'completed'
                                  ? 'bg-emerald-400'
                                  : 'bg-[#38bdf8]'
                            }`}
                          />
                        </div>
                        <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400 tabular-nums">
                          <span>
                            {formatBytes(item.receivedBytes)} / {formatBytes(item.totalSize)}
                          </span>
                          {item.error && <span className="text-rose-300 truncate">{item.error}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Right Main Explorer */}
        <section className="sub7-panel overflow-hidden lg:col-span-9">
          <div className="sub7-titlebar flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <FolderOpen className="h-4 w-4 text-[#7dd3fc] shrink-0" />
              <h1 className="text-sm font-semibold text-white truncate">Remote File System</h1>
            </div>
            <div className="flex items-center gap-2 font-mono text-xs text-[#7dd3fc] tabular-nums">
              <span>
                {hostConnected
                  ? `${displayedEntries.length}${totalCount > displayedEntries.length ? ` / ${totalCount}` : ''} items`
                  : 'Not connected'}
              </span>
              {truncated && <span className="text-amber-300">· capped at 500</span>}
            </div>
          </div>

          {!hostConnected ? (
            <div className="bg-[#06407a] p-5 md:p-8 flex flex-col items-center justify-center text-center space-y-4 min-h-[360px]">
              <FolderOpen className="h-10 w-10 text-[#7dd3fc]" />
              <div className="max-w-md space-y-1.5">
                <h2 className="text-base font-semibold text-white">
                  {wsState === 'connected'
                    ? `Waiting for Host PC on "${sessionId}"`
                    : 'Enter Unique Session & PIN to Browse Files'}
                </h2>
                <p className="text-xs leading-relaxed text-zinc-100">
                  {wsState === 'connected'
                    ? 'Run agent-nat.mjs with matching Session Name and PIN on your target computer to navigate directories and download files.'
                    : 'Connections never start automatically. Enter your unique Session Name and PIN above and click Connect, or explore the loopback file sandbox.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('direct-node');
                    onModeChange?.('direct-node');
                    setDirectWsUrl(defaultLoopbackWsUrl);
                    onDirectWsUrlChange?.(defaultLoopbackWsUrl);
                    connectViewer('direct-node', defaultLoopbackWsUrl);
                  }}
                  className="sub7-btn-active inline-flex min-h-[40px] items-center gap-2 px-4 py-2 text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  <HardDrive className="h-4 w-4" />
                  <span>Browse Loopback Sandbox Files</span>
                </button>
                {onNavigateToAgents && (
                  <button
                    type="button"
                    onClick={onNavigateToAgents}
                    className="sub7-btn inline-flex min-h-[40px] items-center gap-2 px-4 py-2 text-xs font-medium whitespace-nowrap cursor-pointer"
                  >
                    <Terminal className="h-4 w-4 text-[#9ba3ff]" />
                    <span>Get Host Scripts</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-black">
              {/* Navigation Toolbar: Up, Refresh, Breadcrumbs / Direct Path, Filter */}
              <div className="flex flex-col gap-2 border-b border-[#0284c7]/50 p-2.5 md:flex-row md:items-center md:justify-between">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => parentPath && requestDirectory(parentPath)}
                    disabled={!parentPath || loadingList}
                    title="Up one directory"
                    className="sub7-btn inline-flex min-h-[36px] items-center gap-1 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                    <span>Up</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => requestDirectory(currentPath)}
                    disabled={loadingList}
                    title="Refresh directory"
                    className="sub7-btn inline-flex min-h-[36px] items-center justify-center px-2.5 py-1 text-xs whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                  </button>

                  {editingPath ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        setEditingPath(false);
                        requestDirectory(pathInput.trim());
                      }}
                      className="flex flex-1 min-w-0 items-center gap-1.5"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={pathInput}
                        onChange={(e) => setPathInput(e.target.value)}
                        onBlur={() => setEditingPath(false)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setPathInput(currentPath);
                            setEditingPath(false);
                          }
                        }}
                        aria-label="Remote directory path"
                        className="sub7-well min-w-0 flex-1 min-h-[36px] px-2.5 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                      />
                      <button
                        type="submit"
                        onMouseDown={(e) => e.preventDefault()}
                        className="sub7-btn-active min-h-[36px] px-3 py-1 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Go
                      </button>
                    </form>
                  ) : (
                    <div
                      className="sub7-well flex min-h-[36px] flex-1 min-w-0 items-center justify-between gap-2 px-2 py-1 overflow-x-auto"
                      onDoubleClick={() => {
                        setPathInput(currentPath);
                        setEditingPath(true);
                      }}
                    >
                      <nav aria-label="Directory breadcrumbs" className="flex items-center gap-0.5 font-mono text-xs whitespace-nowrap">
                        {breadcrumbs.length === 0 ? (
                          <span className="text-zinc-400 px-1">{currentPath || '/'}</span>
                        ) : (
                          breadcrumbs.map((crumb, idx) => (
                            <span key={crumb.path} className="inline-flex items-center">
                              {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-zinc-500 mx-0.5 shrink-0" />}
                              <button
                                type="button"
                                onClick={() => requestDirectory(crumb.path)}
                                className={`px-1.5 py-0.5 transition-colors cursor-pointer ${
                                  idx === breadcrumbs.length - 1
                                    ? 'text-white font-semibold'
                                    : 'text-[#38bdf8] hover:text-white'
                                }`}
                              >
                                {crumb.label}
                              </button>
                            </span>
                          ))
                        )}
                      </nav>
                      <button
                        type="button"
                        onClick={() => {
                          setPathInput(currentPath);
                          setEditingPath(true);
                        }}
                        className="text-[11px] font-mono text-zinc-400 hover:text-[#38bdf8] px-1 shrink-0 cursor-pointer"
                        title="Type a path manually"
                      >
                        Edit
                      </button>
                    </div>
                  )}
                </div>

                {/* Live Filter Input */}
                <div className="relative md:w-56 shrink-0">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter this folder..."
                    aria-label="Filter files and folders"
                    className="sub7-well w-full min-h-[36px] pl-8 pr-2.5 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                  />
                </div>
              </div>

              {listError && (
                <div className="border-b border-amber-400/60 bg-amber-950/30 px-3.5 py-2 text-xs text-amber-200 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 text-amber-300 shrink-0" />
                  <span>{listError}</span>
                </div>
              )}

              {/* Directory Table */}
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#0284c7]/60 bg-[#04284d]/50 text-[11px] font-medium text-zinc-300">
                      <th className="px-3.5 py-2">
                        <button
                          type="button"
                          onClick={() => toggleSort('name')}
                          className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                        >
                          <span>Name</span>
                          {sortField === 'name' &&
                            (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                        </button>
                      </th>
                      <th className="px-3 py-2 text-right w-28">
                        <button
                          type="button"
                          onClick={() => toggleSort('size')}
                          className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                        >
                          <span>Size</span>
                          {sortField === 'size' &&
                            (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                        </button>
                      </th>
                      <th className="hidden sm:table-cell px-3 py-2 text-right w-36">
                        <button
                          type="button"
                          onClick={() => toggleSort('mtime')}
                          className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                        >
                          <span>Modified</span>
                          {sortField === 'mtime' &&
                            (sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                        </button>
                      </th>
                      <th className="px-3.5 py-2 text-right w-28">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#0284c7]/25">
                    {loadingList && entries.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3.5 py-10 text-center text-xs text-zinc-400">
                          <span className="inline-flex items-center gap-2 font-mono">
                            <Loader2 className="h-4 w-4 animate-spin text-[#38bdf8]" />
                            <span>Reading remote directory...</span>
                          </span>
                        </td>
                      </tr>
                    ) : displayedEntries.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3.5 py-10 text-center space-y-2.5">
                          <p className="text-xs text-zinc-400">
                            {searchQuery.trim()
                              ? `No items match "${searchQuery.trim()}".`
                              : 'This directory is empty.'}
                          </p>
                          <div className="flex items-center justify-center gap-2">
                            {searchQuery.trim() && (
                              <button
                                type="button"
                                onClick={() => setSearchQuery('')}
                                className="sub7-btn px-3 py-1 text-xs cursor-pointer"
                              >
                                Clear Filter
                              </button>
                            )}
                            {parentPath && (
                              <button
                                type="button"
                                onClick={() => requestDirectory(parentPath)}
                                className="sub7-btn px-3 py-1 text-xs cursor-pointer"
                              >
                                Up One Level
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      displayedEntries.map((entry) => {
                        const isDir = entry.kind === 'dir';
                        const downloading = activeDownloadPaths.has(entry.path);
                        return (
                          <tr
                            key={entry.path}
                            className="hover:bg-[#06407a]/35 transition-colors"
                          >
                            <td className="px-3.5 py-2 max-w-[280px] sm:max-w-lg">
                              {isDir ? (
                                <button
                                  type="button"
                                  onClick={() => requestDirectory(entry.path)}
                                  className="inline-flex items-center gap-2.5 text-left font-medium text-white hover:text-[#7dd3fc] min-w-0 max-w-full cursor-pointer"
                                >
                                  {renderFileIcon(entry)}
                                  <span className="truncate font-mono">{entry.name}</span>
                                </button>
                              ) : (
                                <div className="inline-flex items-baseline gap-2 min-w-0 max-w-full">
                                  <span className="self-center shrink-0">{renderFileIcon(entry)}</span>
                                  <span className="truncate font-mono text-zinc-100" title={entry.name}>
                                    {entry.name}
                                  </span>
                                  <span className="shrink-0 font-mono text-[11px] text-[#7dd3fc] tabular-nums">
                                    {entry.size < 1024
                                      ? `${Math.max(0, entry.size)} B`
                                      : `${(entry.size / 1024).toFixed(1)} KB`}
                                  </span>
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                              {isDir ? 'Folder' : formatBytes(entry.size)}
                            </td>
                            <td className="hidden sm:table-cell px-3 py-2 text-right font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                              {formatTimestamp(entry.mtimeMs)}
                            </td>
                            <td className="px-3.5 py-2 text-right whitespace-nowrap">
                              {isDir ? (
                                <button
                                  type="button"
                                  onClick={() => requestDirectory(entry.path)}
                                  className="sub7-nav-btn inline-flex min-h-[30px] items-center gap-1 px-2.5 py-1 text-xs whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <span>Open</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={downloading}
                                  onClick={() => requestDownload(entry)}
                                  className="sub7-btn-active inline-flex min-h-[30px] items-center gap-1.5 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                                >
                                  {downloading ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Download className="h-3.5 w-3.5" />
                                  )}
                                  <span>{downloading ? 'Saving' : 'Download'}</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
