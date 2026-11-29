import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  Ban,
  Cpu,
  CreditCard,
  Database,
  KeyRound,
  Lock,
  Mail,
  Radio,
  RefreshCw,
  Search,
  Send,
  Server,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  AdminAuditCategory,
  AdminOverviewSnapshot,
  AdminUserAction,
  PlanTier,
} from '../types/protocol.ts';

interface AdminMonitorViewProps {
  onNavigateToStudio?: () => void;
}

type AdminSubTab = 'monitor' | 'sessions' | 'accounts' | 'audit';

function formatUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${String(r).padStart(2, '0')}s`;
}

function formatBytes(bytes: number): string {
  const n = Math.max(0, bytes);
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${Math.round(n)} B`;
}

function formatUsd(cents: number, currency = 'usd'): string {
  const upper = (currency || 'usd').toUpperCase();
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: upper,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Math.max(0, cents) / 100);
  } catch {
    return `${upper} ${(Math.max(0, cents) / 100).toFixed(2)}`;
  }
}

function SparklineChart({
  values,
  color,
  unit,
  label,
  currentValue,
  maxHint,
}: {
  values: number[];
  color: string;
  unit: string;
  label: string;
  currentValue: string;
  maxHint?: number;
}) {
  const width = 320;
  const height = 74;
  const padY = 6;
  const series = values.length > 0 ? values : [0];
  const peak = Math.max(maxHint ?? 1, ...series, 0.01);

  const coords = series.map((v, idx) => {
    const x = series.length === 1 ? width : (idx / (series.length - 1)) * width;
    const norm = Math.max(0, Math.min(1, v / peak));
    const y = height - padY - norm * (height - padY * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const linePath = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x} ${height} L ${coords[0].x} ${height} Z`
      : '';

  return (
    <div className="border border-[#0284c7]/60 bg-black p-3 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-zinc-300 truncate">{label}</span>
        <span className="font-mono text-sm font-semibold tabular-nums text-white shrink-0">
          {currentValue}
          {unit}
        </span>
      </div>
      <div className="h-[74px] w-full bg-[#040914] border border-[#0284c7]/30 overflow-hidden">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-full w-full" preserveAspectRatio="none">
          <line x1="0" y1={height / 2} x2={width} y2={height / 2} stroke="#0284c7" strokeOpacity="0.18" strokeDasharray="3 3" />
          {areaPath && <path d={areaPath} fill={color} fillOpacity="0.16" />}
          {linePath && <path d={linePath} fill="none" stroke={color} strokeWidth="2" />}
        </svg>
      </div>
      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-zinc-500">
        <span>Window: {series.length * 2}s</span>
        <span>Peak: {Math.max(...series).toFixed(1)}{unit}</span>
      </div>
    </div>
  );
}

export function AdminMonitorView({ onNavigateToStudio }: AdminMonitorViewProps) {
  const { adminToken, setAdminToken } = useAuth();
  const [statusLoading, setStatusLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [envPasscodeActive, setEnvPasscodeActive] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [subTab, setSubTab] = useState<AdminSubTab>('monitor');
  const [overview, setOverview] = useState<AdminOverviewSnapshot | null>(null);
  const [wsLive, setWsLive] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [userSearch, setUserSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'all' | PlanTier>('all');
  const [auditFilter, setAuditFilter] = useState<'all' | AdminAuditCategory>('all');
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [testEmailAddress, setTestEmailAddress] = useState('');
  const [testEmailBusy, setTestEmailBusy] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const fetchStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (adminToken) headers.Authorization = `Bearer ${adminToken}`;
      const res = await fetch('/api/admin/status', { headers });
      if (!res.ok) return;
      const data = (await res.json()) as {
        configured?: boolean;
        envPasscodeActive?: boolean;
        unlocked?: boolean;
      };
      setConfigured(Boolean(data.configured));
      setEnvPasscodeActive(Boolean(data.envPasscodeActive));
      if (adminToken && !data.unlocked) {
        setAdminToken(null);
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setStatusLoading(false);
    }
  }, [adminToken, setAdminToken]);

  const fetchOverview = useCallback(async () => {
    if (!adminToken) return;
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (res.status === 401) {
        setAdminToken(null);
        setOverview(null);
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as AdminOverviewSnapshot;
      setOverview(data);
    } catch {
      // Ignore network error
    }
  }, [adminToken, setAdminToken]);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  // Real-time /ws/admin telemetry stream when unlocked
  useEffect(() => {
    if (!adminToken) {
      setWsLive(false);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      return;
    }

    void fetchOverview();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/admin`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'admin:auth', token: adminToken }));
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data) as {
          type?: string;
          overview?: AdminOverviewSnapshot;
          error?: string;
        };
        if (msg.type === 'admin:overview' && msg.overview) {
          setOverview(msg.overview);
          setWsLive(true);
        } else if (msg.type === 'admin:error') {
          setWsLive(false);
          setAdminToken(null);
        }
      } catch {
        // Ignore parse failure
      }
    };

    ws.onclose = () => {
      setWsLive(false);
      if (wsRef.current === ws) wsRef.current = null;
    };

    ws.onerror = () => {
      setWsLive(false);
    };

    return () => {
      ws.close();
      if (wsRef.current === ws) wsRef.current = null;
    };
  }, [adminToken, fetchOverview, setAdminToken]);

  async function handleClaimSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (passcodeInput.trim().length < 8) {
      setAuthError('Passcode must be at least 8 characters.');
      return;
    }
    if (passcodeInput !== confirmPasscode) {
      setAuthError('Passcodes do not match.');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'Failed to initialize admin passcode.');
        void fetchStatus();
        return;
      }
      setPasscodeInput('');
      setConfirmPasscode('');
      setConfigured(true);
      setAdminToken(data.token);
    } catch {
      setAuthError('Network error while initializing admin passcode.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setAuthError(data.error || 'Invalid admin passcode.');
        return;
      }
      setPasscodeInput('');
      setAdminToken(data.token);
    } catch {
      setAuthError('Network error while verifying passcode.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleAdminLogout() {
    const tok = adminToken;
    setAdminToken(null);
    setOverview(null);
    setFeedback(null);
    if (!tok) return;
    try {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}` },
      });
    } catch {
      // Ignore
    }
  }

  async function handleTerminateSession(sessionId: string) {
    if (!adminToken) return;
    setActionBusy(`term:${sessionId}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/sessions/${encodeURIComponent(sessionId)}/terminate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; overview?: AdminOverviewSnapshot };
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Failed to terminate session.' });
        return;
      }
      if (data.overview) setOverview(data.overview);
      setFeedback({ ok: true, text: `Terminated Cloud Relay session "${sessionId}".` });
    } catch {
      setFeedback({ ok: false, text: 'Network error terminating session.' });
    } finally {
      setActionBusy(null);
    }
  }

  async function handleDisconnectDirect() {
    if (!adminToken) return;
    setActionBusy('direct:disconnect');
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/direct/disconnect', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json()) as {
        closedCount?: number;
        error?: string;
        overview?: AdminOverviewSnapshot;
      };
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Failed to disconnect direct viewers.' });
        return;
      }
      if (data.overview) setOverview(data.overview);
      setFeedback({ ok: true, text: `Disconnected ${data.closedCount ?? 0} loopback viewer(s).` });
    } catch {
      setFeedback({ ok: false, text: 'Network error disconnecting direct clients.' });
    } finally {
      setActionBusy(null);
    }
  }

  async function handleUserAction(userId: string, action: AdminUserAction) {
    if (!adminToken) return;
    setActionBusy(`${userId}:${action}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/action`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        detail?: string;
        error?: string;
        overview?: AdminOverviewSnapshot;
      };
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Account update failed.' });
        return;
      }
      if (data.overview) setOverview(data.overview);
      setFeedback({ ok: true, text: data.detail || 'Account updated.' });
    } catch {
      setFeedback({ ok: false, text: 'Network error updating account.' });
    } finally {
      setActionBusy(null);
    }
  }

  async function handleDeleteUser(userId: string) {
    if (!adminToken) return;
    setActionBusy(`${userId}:delete`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        detail?: string;
        error?: string;
        overview?: AdminOverviewSnapshot;
      };
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Failed to delete user.' });
        return;
      }
      setConfirmDeleteUserId(null);
      if (data.overview) setOverview(data.overview);
      setFeedback({ ok: true, text: data.detail || 'Normal user account deleted.' });
    } catch {
      setFeedback({ ok: false, text: 'Network error deleting user.' });
    } finally {
      setActionBusy(null);
    }
  }

  async function handleSendTestEmail(e: FormEvent) {
    e.preventDefault();
    if (!adminToken || !testEmailAddress.trim()) return;
    setTestEmailBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/mailtrap/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ email: testEmailAddress.trim() }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        mode?: string;
        fromEmail?: string;
        messageIds?: string[];
        toEmail?: string;
        error?: string;
      };
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Confirmation email test failed.' });
        return;
      }
      const idStr =
        data.messageIds && data.messageIds.length > 0 ? ` · ID: ${data.messageIds[0]}` : '';
      setFeedback({
        ok: true,
        text: `Confirmation test email sent to ${data.toEmail} via Mailtrap (${data.mode}, from ${data.fromEmail})${idStr}.`,
      });
      void fetchOverview();
    } catch {
      setFeedback({ ok: false, text: 'Network error running confirmation email test.' });
    } finally {
      setTestEmailBusy(false);
    }
  }

  const filteredUsers = useMemo(() => {
    if (!overview) return [];
    const q = userSearch.trim().toLowerCase();
    return overview.accounts.users.filter((u) => {
      if (tierFilter !== 'all' && u.planTier !== tierFilter) return false;
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q)
      );
    });
  }, [overview, tierFilter, userSearch]);

  const filteredAudit = useMemo(() => {
    if (!overview) return [];
    if (auditFilter === 'all') return overview.auditLog;
    return overview.auditLog.filter((item) => item.category === auditFilter);
  }, [auditFilter, overview]);

  if (!adminToken) {
    return (
      <div className="mx-auto w-full max-w-xl py-4">
        <div className="sub7-panel overflow-hidden">
          <div className="sub7-titlebar flex items-center justify-between px-3 py-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
              <Lock className="h-3.5 w-3.5 text-[#38bdf8]" />
              <span>{configured ? 'Admin Console Sign In' : 'First-Run Admin Setup'}</span>
            </span>
            <span className="font-mono text-[11px] text-[#e0e4ff]">
              {envPasscodeActive ? 'ENV Passcode Active' : configured ? 'Server Passcode' : 'Setup Required'}
            </span>
          </div>

          <div className="bg-black p-4 space-y-4">
            {statusLoading ? (
              <div className="space-y-2 py-2">
                <div className="h-4 w-48 bg-[#06407a]/40" />
                <div className="h-9 w-full bg-[#06407a]/25" />
                <div className="h-9 w-36 bg-[#06407a]/35" />
              </div>
            ) : !configured ? (
              <form onSubmit={handleClaimSubmit} className="space-y-3">
                <p className="text-xs leading-relaxed text-zinc-300">
                  No <code className="text-[#38bdf8]">ADMIN_PASSCODE</code> is configured yet. Choose the initial
                  server administrator passcode below—it will be hashed with <code className="text-[#38bdf8]">scrypt</code>{' '}
                  in the standalone database and permanently locked against re-claiming.
                </p>

                {authError && (
                  <div className="border border-red-500/70 bg-red-950/30 px-3 py-2 text-xs text-red-300">
                    {authError}
                  </div>
                )}

                <div className="space-y-1">
                  <label htmlFor="admin-claim-pass" className="block text-xs font-medium text-zinc-300">
                    New Admin Passcode (8+ chars)
                  </label>
                  <input
                    id="admin-claim-pass"
                    type="password"
                    required
                    minLength={8}
                    value={passcodeInput}
                    onChange={(e) => setPasscodeInput(e.target.value)}
                    placeholder="Enter administrator passcode"
                    className="sub7-well w-full min-h-[40px] px-3 py-1.5 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="admin-claim-confirm" className="block text-xs font-medium text-zinc-300">
                    Confirm Admin Passcode
                  </label>
                  <input
                    id="admin-claim-confirm"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPasscode}
                    onChange={(e) => setConfirmPasscode(e.target.value)}
                    placeholder="Re-enter administrator passcode"
                    className="sub7-well w-full min-h-[40px] px-3 py-1.5 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authBusy}
                  className="sub7-btn-active inline-flex min-h-[40px] items-center gap-2 px-4 py-2 text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>{authBusy ? 'Claiming...' : 'Claim Admin Access'}</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleLoginSubmit} className="space-y-3">
                <p className="text-xs leading-relaxed text-zinc-300">
                  Enter the server administrator passcode to open real-time relay telemetry, live session controls,
                  user plan overrides, and the server audit log.
                </p>

                {authError && (
                  <div className="border border-red-500/70 bg-red-950/30 px-3 py-2 text-xs text-red-300">
                    {authError}
                  </div>
                )}

                <div className="space-y-1">
                  <label htmlFor="admin-login-pass" className="block text-xs font-medium text-zinc-300">
                    Admin Passcode
                  </label>
                  <input
                    id="admin-login-pass"
                    type="password"
                    required
                    value={passcodeInput}
                    onChange={(e) => setPasscodeInput(e.target.value)}
                    placeholder="Enter admin passcode"
                    className="sub7-well w-full min-h-[40px] px-3 py-1.5 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="sub7-btn-active inline-flex min-h-[40px] items-center gap-2 px-4 py-2 text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <KeyRound className="h-4 w-4" />
                    <span>{authBusy ? 'Verifying...' : 'Unlock Admin Console'}</span>
                  </button>
                  <span className="font-mono text-[11px] text-zinc-500">
                    Bearer session kept in memory only
                  </span>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  const telemetry = overview?.telemetry ?? [];
  const latestTelemetry = telemetry[telemetry.length - 1];
  const cpuSeries = telemetry.map((t) => t.cpuPercent);
  const throughputKbSeries = telemetry.map((t) => Math.round((t.relayBytesPerSec / 1024) * 10) / 10);
  const lagSeries = telemetry.map((t) => t.eventLoopLagMs);
  const rssSeries = telemetry.map((t) => t.processRssMb);

  return (
    <div className="space-y-3">
      {/* Header Bar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white md:text-xl">
            Admin &amp; Live Server Monitoring
          </h1>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            <span className={wsLive ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
              {wsLive ? 'Live Stream Connected' : 'Rest Polling'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-zinc-300">
              {overview ? `${overview.server.hostname} (${overview.server.platform})` : 'Loading node...'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-[#7dd3fc]">
              {overview ? `${overview.server.storageBackend} (${overview.server.dbName})` : 'Checking store'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void fetchOverview()}
            className="sub7-btn inline-flex min-h-[38px] items-center gap-1.5 px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#38bdf8]" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => void handleAdminLogout()}
            className="sub7-btn inline-flex min-h-[38px] items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-300 whitespace-nowrap cursor-pointer"
          >
            <ShieldOff className="h-3.5 w-3.5" />
            <span>Lock Admin</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`border px-3 py-2 text-xs ${
            feedback.ok
              ? 'border-[#38bdf8]/70 bg-[#06407a]/50 text-white'
              : 'border-red-500/70 bg-red-950/30 text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Top 4-Cell KPI Strip (Single Elevation) */}
      {overview ? (
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <div className="border border-[#0284c7]/70 bg-black p-3">
            <div className="text-xs text-zinc-400">Active Connections</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
              {overview.relay.activeRooms} Rooms · {overview.relay.totalRelayViewers + overview.relay.directClients} Clients
            </div>
            <div className="mt-1 font-mono text-[11px] tabular-nums text-[#7dd3fc]">
              Relay viewers: {overview.relay.totalRelayViewers} · Direct LAN: {overview.relay.directClients}
            </div>
          </div>

          <div className="border border-[#0284c7]/70 bg-black p-3">
            <div className="text-xs text-zinc-400">Host Compute &amp; Lag</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
              {overview.server.cpuPercent.toFixed(1)}% CPU · {overview.server.eventLoopLagMs.toFixed(1)} ms
            </div>
            <div className="mt-1 font-mono text-[11px] tabular-nums text-zinc-400">
              RSS {overview.server.processRssMb} MB · RAM {overview.server.memUsedMb}/{overview.server.memTotalMb} MB
            </div>
          </div>

          <div className="border border-[#0284c7]/70 bg-black p-3">
            <div className="text-xs text-zinc-400">Live Relay Throughput</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
              {((latestTelemetry?.relayBytesPerSec ?? 0) / 1024).toFixed(1)} KB/s · {(latestTelemetry?.relayFramesPerSec ?? 0).toFixed(1)} FPS
            </div>
            <div className="mt-1 font-mono text-[11px] tabular-nums text-zinc-400">
              Total relayed: {formatBytes(overview.relay.totalBytesRelayed)} ({overview.relay.totalFramesRelayed} frames)
            </div>
          </div>

          <div className="border border-[#0284c7]/70 bg-black p-3">
            <div className="text-xs text-zinc-400">Accounts &amp; Orders</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
              {overview.accounts.totalUsers} Users · {formatUsd(overview.accounts.totalRevenueCents)}
            </div>
            <div className="mt-1 font-mono text-[11px] tabular-nums text-[#7dd3fc]">
              Pro: {overview.accounts.proUsers} · Pack: {overview.accounts.packUsers} · Free: {overview.accounts.freeUsers}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          {[1, 2, 3, 4].map((idx) => (
            <div key={idx} className="border border-[#0284c7]/40 bg-black p-3 space-y-2">
              <div className="h-3 w-24 bg-[#06407a]/40" />
              <div className="h-6 w-36 bg-[#06407a]/60" />
              <div className="h-3 w-40 bg-[#06407a]/30" />
            </div>
          ))}
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#0284c7]/60 pb-2">
        {(
          [
            { id: 'monitor', label: 'Monitor & Nodes', icon: Activity },
            { id: 'sessions', label: `Active Sessions (${overview?.relay.activeRooms ?? 0})`, icon: Radio },
            { id: 'accounts', label: `Users & Billing (${overview?.accounts.totalUsers ?? 0})`, icon: Users },
            { id: 'audit', label: `Audit Log (${overview?.auditLog.length ?? 0})`, icon: Server },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                active ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: MONITOR & NODES */}
      {subTab === 'monitor' && overview && (
        <div className="space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            <SparklineChart
              label="Host CPU Load"
              values={cpuSeries}
              color="#38bdf8"
              unit="%"
              currentValue={overview.server.cpuPercent.toFixed(1)}
              maxHint={100}
            />
            <SparklineChart
              label="Relay Bandwidth"
              values={throughputKbSeries}
              color="#22c55e"
              unit=" KB/s"
              currentValue={((latestTelemetry?.relayBytesPerSec ?? 0) / 1024).toFixed(1)}
              maxHint={64}
            />
            <SparklineChart
              label="Event Loop Lag"
              values={lagSeries}
              color="#f59e0b"
              unit=" ms"
              currentValue={overview.server.eventLoopLagMs.toFixed(1)}
              maxHint={25}
            />
            <SparklineChart
              label="Node Process RSS"
              values={rssSeries}
              color="#737dff"
              unit=" MB"
              currentValue={String(overview.server.processRssMb)}
              maxHint={256}
            />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            {/* Host Infrastructure Details */}
            <div className="sub7-panel overflow-hidden">
              <div className="sub7-titlebar flex items-center justify-between px-3 py-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                  <Cpu className="h-3.5 w-3.5 text-[#38bdf8]" />
                  <span>Runtime &amp; Infrastructure Health</span>
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#e0e4ff]">
                  Uptime {formatUptime(overview.server.uptimeSec)}
                </span>
              </div>
              <div className="bg-black divide-y divide-[#0284c7]/30 font-mono text-xs">
                <div className="flex items-center justify-between px-3 py-2 gap-3">
                  <span className="text-zinc-400">Processor</span>
                  <span className="text-white truncate tabular-nums">
                    {overview.server.cpuCores} cores · {overview.server.cpuModel}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3 py-2 gap-3">
                  <span className="text-zinc-400">System Memory</span>
                  <span className="text-white tabular-nums">
                    {overview.server.memUsedMb} MB / {overview.server.memTotalMb} MB ({overview.server.memPercent}%)
                  </span>
                </div>
                <div className="flex items-center justify-between px-3 py-2 gap-3">
                  <span className="text-zinc-400">Heap / Load (1m)</span>
                  <span className="text-white tabular-nums">
                    {overview.server.heapUsedMb} MB heap · load {overview.server.loadAvg1m}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3 py-2 gap-3">
                  <span className="text-zinc-400">Node Engine</span>
                  <span className="text-white tabular-nums">
                    {overview.server.nodeVersion} · {overview.server.platform}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3 py-2 gap-3">
                  <span className="text-zinc-400">Database Store</span>
                  <span className="text-[#38bdf8]">
                    {overview.server.storageBackend} · {overview.server.dbName}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3 py-2 gap-3">
                  <span className="text-zinc-400">Integrations</span>
                  <span className="text-zinc-200">
                    Stripe: {overview.server.stripeConfigured ? 'Active' : 'Sandbox/Unset'} · Mailtrap:{' '}
                    {overview.server.mailtrapConfigured ? overview.server.mailtrapMode : 'Unset'} · TURN:{' '}
                    {overview.server.turnConfigured ? 'Configured' : 'STUN+WSS'} · Admin:{' '}
                    {overview.server.envPasscodeActive ? 'ENV Passcode' : 'DB Hash'}
                  </span>
                </div>
              </div>
            </div>

            {/* Direct LAN & Loopback Bridge Panel */}
            <div className="sub7-panel overflow-hidden">
              <div className="sub7-titlebar flex items-center justify-between px-3 py-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                  <Zap className="h-3.5 w-3.5 text-[#38bdf8]" />
                  <span>Direct Node Loopback &amp; Relay Summary</span>
                </span>
                <span className="font-mono text-[11px] text-[#e0e4ff]">Always Free Direct Mode</span>
              </div>
              <div className="bg-black p-3 space-y-3">
                <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                  <div className="border border-[#0284c7]/40 p-2.5">
                    <div className="text-zinc-400">Direct Loopback Viewers</div>
                    <div className="mt-1 text-base font-semibold text-white">
                      {overview.relay.directClients}
                    </div>
                  </div>
                  <div className="border border-[#0284c7]/40 p-2.5">
                    <div className="text-zinc-400">Loopback Audio Stream</div>
                    <div className="mt-1 text-base font-semibold text-[#38bdf8]">
                      {overview.relay.directAudioEnabled ? 'Streaming 48kHz' : 'Standby'}
                    </div>
                  </div>
                  <div className="border border-[#0284c7]/40 p-2.5">
                    <div className="text-zinc-400">Relay Input Events</div>
                    <div className="mt-1 text-base font-semibold text-white">
                      {overview.relay.totalInputEventsRelayed}
                    </div>
                  </div>
                  <div className="border border-[#0284c7]/40 p-2.5">
                    <div className="text-zinc-400">Account Bandwidth (Mo)</div>
                    <div className="mt-1 text-base font-semibold text-white">
                      {formatBytes(overview.accounts.totalMonthlyBytesUsed)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#0284c7]/40">
                  <button
                    type="button"
                    onClick={() => void handleDisconnectDirect()}
                    disabled={actionBusy === 'direct:disconnect' || overview.relay.directClients === 0}
                    className="sub7-btn inline-flex min-h-[38px] items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-300 whitespace-nowrap cursor-pointer disabled:opacity-40"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    <span>Disconnect Loopback Viewers</span>
                  </button>
                  {onNavigateToStudio && (
                    <button
                      type="button"
                      onClick={onNavigateToStudio}
                      className="sub7-btn-active inline-flex min-h-[38px] items-center gap-1.5 px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <span>Open Remote Desktop</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ACTIVE RELAY SESSIONS */}
      {subTab === 'sessions' && overview && (
        <div className="sub7-panel overflow-hidden">
          <div className="sub7-titlebar flex items-center justify-between px-3 py-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
              <Radio className="h-3.5 w-3.5 text-[#38bdf8]" />
              <span>Live Cloud Relay Rooms</span>
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[#e0e4ff]">
              {overview.relay.sessions.length} Active Room(s)
            </span>
          </div>

          {overview.relay.sessions.length === 0 ? (
            <div className="bg-black p-6 text-center space-y-3">
              <p className="text-sm text-zinc-300">No active Cloud Relay rooms right now.</p>
              <p className="text-xs text-zinc-500">
                Rooms appear here live as soon as a host or browser viewer joins via <code className="text-[#38bdf8]">/ws</code>.
              </p>
              {onNavigateToStudio && (
                <button
                  type="button"
                  onClick={onNavigateToStudio}
                  className="sub7-btn-active inline-flex min-h-[38px] items-center gap-2 px-4 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <span>Launch Test Session</span>
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto bg-black">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#0284c7]/60 bg-[#06407a]/50 text-zinc-200">
                    <th className="px-3 py-2 font-semibold">Session ID</th>
                    <th className="px-3 py-2 font-semibold">Host Source</th>
                    <th className="px-3 py-2 font-semibold">Plan</th>
                    <th className="px-3 py-2 font-semibold text-right">Viewers</th>
                    <th className="px-3 py-2 font-semibold text-right">Stream</th>
                    <th className="px-3 py-2 font-semibold text-right">Relayed</th>
                    <th className="px-3 py-2 font-semibold text-right">Elapsed</th>
                    <th className="px-3 py-2 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0284c7]/30 font-mono tabular-nums">
                  {overview.relay.sessions.map((s) => (
                    <tr key={s.sessionId} className="hover:bg-[#04284d]/50">
                      <td className="px-3 py-2.5 font-semibold text-white">
                        {s.sessionId}
                        {s.hasPin ? ' · PIN' : ''}
                      </td>
                      <td className="px-3 py-2.5 text-zinc-300">
                        {s.hostConnected ? s.hostLabel : 'Waiting host'} · {s.hostKind}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={
                            s.tier === 'pro'
                              ? 'text-emerald-400'
                              : s.tier === 'pack'
                                ? 'text-[#38bdf8]'
                                : 'text-amber-300'
                          }
                        >
                          {s.tier.toUpperCase()} ({s.maxFps} FPS)
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-white">
                        {s.viewerCount} / {s.maxViewers}
                      </td>
                      <td className="px-3 py-2.5 text-right text-zinc-300">
                        {s.width > 0 ? `${s.width}×${s.height}` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right text-zinc-300">
                        {formatBytes(s.bytesRelayed)} ({s.framesRelayed}f)
                      </td>
                      <td className="px-3 py-2.5 text-right text-zinc-300">
                        {formatUptime(s.sessionSecondsUsed)}
                        {s.sessionLimitSec !== null ? ` / ${formatUptime(s.sessionLimitSec)}` : ''}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void handleTerminateSession(s.sessionId)}
                          disabled={actionBusy === `term:${s.sessionId}`}
                          className="sub7-btn inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-red-300 whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          <Ban className="h-3 w-3" />
                          <span>Terminate</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: USERS & BILLING */}
      {subTab === 'accounts' && overview && (
        <div className="space-y-3">
          {/* Users Table */}
          <div className="sub7-panel overflow-hidden">
            <div className="sub7-titlebar flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                <Users className="h-3.5 w-3.5 text-[#38bdf8]" />
                <span>Registered Accounts &amp; Quota Overrides</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[#e0e4ff]">
                Showing {filteredUsers.length} / {overview.accounts.totalUsers}
              </span>
            </div>

            <div className="border-b border-[#0284c7]/40 bg-black p-2.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-zinc-500" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Filter by email, name, or ID..."
                  className="sub7-well w-full min-h-[36px] pl-8 pr-3 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {(['all', 'pro', 'pack', 'free'] as const).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => setTierFilter(tier)}
                    className={`min-h-[34px] px-2.5 py-1 text-xs font-medium capitalize cursor-pointer ${
                      tierFilter === tier ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
                    }`}
                  >
                    {tier}
                  </button>
                ))}
              </div>
            </div>

            {filteredUsers.length === 0 ? (
              <div className="bg-black p-6 text-center text-xs text-zinc-400">
                No user accounts match the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto bg-black">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#0284c7]/60 bg-[#06407a]/50 text-zinc-200">
                      <th className="px-3 py-2 font-semibold">User</th>
                      <th className="px-3 py-2 font-semibold">Plan</th>
                      <th className="px-3 py-2 font-semibold text-right">Daily Free</th>
                      <th className="px-3 py-2 font-semibold text-right">Pack Balance</th>
                      <th className="px-3 py-2 font-semibold text-right">Monthly Data</th>
                      <th className="px-3 py-2 font-semibold text-right">Spent</th>
                      <th className="px-3 py-2 font-semibold text-right">Admin Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#0284c7]/30 font-mono tabular-nums">
                    {filteredUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-[#04284d]/50">
                        <td className="px-3 py-2.5">
                          <div className="font-sans font-semibold text-white">{u.displayName}</div>
                          <div className="text-[11px] text-zinc-400">
                            {u.email}{' '}
                            <span className={u.emailVerified ? 'text-emerald-400' : 'text-amber-400'}>
                              ({u.emailVerified ? 'verified' : 'unverified'})
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={
                              u.planTier === 'pro'
                                ? 'text-emerald-400'
                                : u.planTier === 'pack'
                                  ? 'text-[#38bdf8]'
                                  : 'text-zinc-300'
                            }
                          >
                            {u.planTier.toUpperCase()}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right text-zinc-300">
                          {Math.floor(u.dailySecondsUsed / 60)}m / {Math.floor(u.dailyLimitSec / 60)}m
                        </td>
                        <td className="px-3 py-2.5 text-right text-zinc-300">
                          {(u.packSecondsRemaining / 3600).toFixed(1)}h · {formatBytes(u.packBytesRemaining)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-zinc-300">
                          {formatBytes(u.monthlyBytesUsed)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-white">
                          {formatUsd(u.totalSpentCents)} ({u.ordersCount})
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1">
                            {u.proActive ? (
                              <button
                                type="button"
                                onClick={() => void handleUserAction(u.id, 'revoke_pro')}
                                disabled={actionBusy === `${u.id}:revoke_pro`}
                                className="sub7-btn px-2 py-1 text-[11px] text-amber-300 cursor-pointer disabled:opacity-50"
                              >
                                Revoke Pro
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleUserAction(u.id, 'grant_pro')}
                                disabled={actionBusy === `${u.id}:grant_pro`}
                                className="sub7-btn px-2 py-1 text-[11px] text-emerald-300 cursor-pointer disabled:opacity-50"
                              >
                                +Pro 30d
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleUserAction(u.id, 'add_pack_10h')}
                              disabled={actionBusy === `${u.id}:add_pack_10h`}
                              className="sub7-btn px-2 py-1 text-[11px] text-[#38bdf8] cursor-pointer disabled:opacity-50"
                            >
                              +10h Pack
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleUserAction(u.id, 'reset_daily')}
                              disabled={actionBusy === `${u.id}:reset_daily`}
                              className="sub7-btn px-2 py-1 text-[11px] text-zinc-200 cursor-pointer disabled:opacity-50"
                            >
                              Reset 30m
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleUserAction(u.id, 'revoke_sessions')}
                              disabled={actionBusy === `${u.id}:revoke_sessions`}
                              className="sub7-btn px-2 py-1 text-[11px] text-amber-200 cursor-pointer disabled:opacity-50"
                            >
                              Revoke Auth
                            </button>
                            {confirmDeleteUserId === u.id ? (
                              <button
                                type="button"
                                onClick={() => void handleDeleteUser(u.id)}
                                disabled={actionBusy === `${u.id}:delete`}
                                className="sub7-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-red-300 border-red-400 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>Confirm Delete</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(u.id)}
                                disabled={Boolean(actionBusy)}
                                className="sub7-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] text-red-300 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Register Confirmation Email Test */}
          <div className="sub7-panel overflow-hidden">
            <div className="sub7-titlebar flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                <Mail className="h-3.5 w-3.5 text-[#38bdf8]" />
                <span>Registration Confirmation Email Test</span>
              </span>
              <span className="font-mono text-[11px] text-[#e0e4ff]">
                Mailtrap: {overview.server.mailtrapConfigured ? overview.server.mailtrapMode.toUpperCase() : 'DISABLED'}
              </span>
            </div>
            <form
              onSubmit={(e) => void handleSendTestEmail(e)}
              className="bg-black p-3 flex flex-col gap-2 sm:flex-row sm:items-center"
            >
              <input
                type="email"
                required
                value={testEmailAddress}
                onChange={(e) => setTestEmailAddress(e.target.value)}
                placeholder="recipient@example.com"
                aria-label="Test confirmation email recipient"
                className="sub7-well flex-1 min-h-[36px] px-2.5 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
              />
              <button
                type="submit"
                disabled={testEmailBusy || !overview.server.mailtrapConfigured}
                className="sub7-btn-active inline-flex min-h-[36px] items-center justify-center gap-1.5 px-3.5 py-1 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{testEmailBusy ? 'Sending...' : 'Send Confirmation Email Test'}</span>
              </button>
            </form>
          </div>

          {/* Billing Orders Ledger */}
          <div className="sub7-panel overflow-hidden">
            <div className="sub7-titlebar flex items-center justify-between px-3 py-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                <CreditCard className="h-3.5 w-3.5 text-[#38bdf8]" />
                <span>Recent Billing &amp; Top-Up Ledger</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[#e0e4ff]">
                Total {formatUsd(overview.accounts.totalRevenueCents)} · {overview.accounts.totalOrders} orders
              </span>
            </div>

            {overview.accounts.recentOrders.length === 0 ? (
              <div className="bg-black p-4 text-center text-xs text-zinc-400">
                No Stripe or sandbox orders recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto bg-black">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#0284c7]/60 bg-[#06407a]/50 text-zinc-200">
                      <th className="px-3 py-2 font-semibold">Timestamp</th>
                      <th className="px-3 py-2 font-semibold">User</th>
                      <th className="px-3 py-2 font-semibold">Item</th>
                      <th className="px-3 py-2 font-semibold">Provider</th>
                      <th className="px-3 py-2 font-semibold text-right">Amount</th>
                      <th className="px-3 py-2 font-semibold text-right">Order ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#0284c7]/30 font-mono tabular-nums">
                    {overview.accounts.recentOrders.map((o) => (
                      <tr key={o.orderId} className="hover:bg-[#04284d]/50">
                        <td className="px-3 py-2 text-zinc-400">
                          {new Date(o.createdAt).toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-white">{o.userEmail}</td>
                        <td className="px-3 py-2 text-[#38bdf8]">{o.itemId}</td>
                        <td className="px-3 py-2 text-zinc-300">{o.provider}</td>
                        <td className="px-3 py-2 text-right text-emerald-400">
                          {formatUsd(o.amountCents, o.currency)}
                        </td>
                        <td className="px-3 py-2 text-right text-zinc-500 truncate max-w-[180px]">
                          {o.orderId}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: SERVER AUDIT LOG */}
      {subTab === 'audit' && overview && (
        <div className="sub7-panel overflow-hidden">
          <div className="sub7-titlebar flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
              <Database className="h-3.5 w-3.5 text-[#38bdf8]" />
              <span>Server Audit &amp; Relay Event Feed</span>
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {(['all', 'relay', 'auth', 'billing', 'admin', 'system'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setAuditFilter(cat)}
                  className={`px-2 py-0.5 text-[11px] font-medium capitalize cursor-pointer ${
                    auditFilter === cat
                      ? 'bg-black text-[#38bdf8] border border-white/80'
                      : 'text-white/80 hover:text-white border border-transparent'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {filteredAudit.length === 0 ? (
            <div className="bg-black p-6 text-center text-xs text-zinc-400">
              No server events in this category yet.
            </div>
          ) : (
            <div className="overflow-x-auto bg-black max-h-[480px] overflow-y-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#0284c7]/60 bg-[#06407a]/50 text-zinc-200 sticky top-0">
                    <th className="px-3 py-2 font-semibold">Time</th>
                    <th className="px-3 py-2 font-semibold">Category</th>
                    <th className="px-3 py-2 font-semibold">Event</th>
                    <th className="px-3 py-2 font-semibold">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#0284c7]/30 font-mono tabular-nums">
                  {filteredAudit.map((ev) => (
                    <tr key={ev.id} className="hover:bg-[#04284d]/50">
                      <td className="px-3 py-2 text-zinc-400 whitespace-nowrap">
                        {new Date(ev.ts).toLocaleTimeString()}
                      </td>
                      <td className="px-3 py-2 uppercase text-[#38bdf8]">{ev.category}</td>
                      <td className="px-3 py-2 text-white whitespace-nowrap">{ev.action}</td>
                      <td className="px-3 py-2 font-sans text-zinc-200">{ev.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
