import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  KeyRound,
  LogOut,
  Mail,
  RefreshCw,
  Save,
  ShieldCheck,
  UserCheck,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type { BillingItemId } from '../types/protocol.ts';

interface AccountBillingViewProps {
  onNavigateToStudio?: () => void;
  onNavigateToAgents?: () => void;
  onSessionIdChange?: (sessionId: string) => void;
}

function formatDuration(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const rem = clamped % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

function formatGb(bytes: number): string {
  return (Math.max(0, bytes) / (1024 * 1024 * 1024)).toFixed(2);
}

function formatCurrencyCents(amountCents: number, currency = 'usd'): string {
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

function isSafeHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function AccountBillingView({
  onNavigateToStudio,
  onNavigateToAgents,
  onSessionIdChange,
}: AccountBillingViewProps) {
  const {
    user,
    orders,
    catalog,
    freeConfig,
    stripeConfigured,
    devSandboxAllowed,
    mailtrapConfigured,
    mailtrapMode,
    loadingPlans,
    authBusy,
    login,
    register,
    verifyEmail,
    resendVerificationCode,
    logout,
    refreshProfile,
    rotateHostKey,
    saveSessionName,
    startCheckout,
    applySandboxOrder,
  } = useAuth();

  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [sessionDraft, setSessionDraft] = useState(user?.defaultSessionId ?? '');
  const [savingSession, setSavingSession] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [emailDeliveryInfo, setEmailDeliveryInfo] = useState<{
    mode: 'live' | 'sandbox' | 'disabled';
    fromEmail?: string | null;
    messageIds?: string[];
  } | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [busyItem, setBusyItem] = useState<BillingItemId | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<'key' | 'session' | null>(null);

  useEffect(() => {
    setSessionDraft(user?.defaultSessionId ?? '');
  }, [user?.defaultSessionId]);

  const needsEmailVerification = Boolean(user && mailtrapConfigured && !user.emailVerified);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (authMode === 'login') {
      const res = await login(email, password);
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error || 'Authentication failed.' });
        return;
      }
      setPassword('');
      setFeedback({ ok: true, text: 'Signed in.' });
      return;
    }

    const res = await register(email, password, displayName);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error || 'Registration failed.' });
      return;
    }
    setPassword('');
    if (res.verificationError) {
      setEmailDeliveryInfo(null);
      setFeedback({
        ok: false,
        text: `Account created, but we could not send the confirmation email: ${res.verificationError}`,
      });
    } else if (res.verificationSent) {
      const activeMode = res.mailtrapMode ?? mailtrapMode;
      setEmailDeliveryInfo({
        mode: activeMode,
        fromEmail: res.verificationFromEmail,
        messageIds: res.verificationMessageIds,
      });
      setFeedback({
        ok: true,
        text:
          activeMode === 'sandbox'
            ? `Account created. 6-digit confirmation email sent via Mailtrap Sandbox for ${email.trim()} — check your Mailtrap Testing Inbox.`
            : `Account created. Enter the 6-digit confirmation code sent to ${email.trim()}.`,
      });
    } else {
      setEmailDeliveryInfo(null);
      setFeedback({ ok: true, text: 'Account created and signed in.' });
    }
  }

  async function handleVerifyCodeSubmit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const res = await verifyEmail(verificationCode);
    if (!res.ok) {
      setFeedback({ ok: false, text: res.error || 'Code verification failed.' });
      return;
    }
    setVerificationCode('');
    setEmailDeliveryInfo(null);
    setFeedback({ ok: true, text: 'Email verified. Host Relay Key and Cloud Relay plans are now active.' });
  }

  async function handleResendCode() {
    setFeedback(null);
    const res = await resendVerificationCode();
    if (res.ok) {
      const activeMode = res.mode ?? mailtrapMode;
      setEmailDeliveryInfo({
        mode: activeMode,
        fromEmail: res.fromEmail,
        messageIds: res.messageIds,
      });
      setFeedback({
        ok: true,
        text:
          activeMode === 'sandbox'
            ? `Sent fresh 6-digit confirmation email via Mailtrap Sandbox for ${user?.email ?? 'your email'} — check your Mailtrap Testing Inbox.`
            : `Sent a fresh 6-digit confirmation code to ${user?.email ?? 'your email'}.`,
      });
      return;
    }
    setFeedback({
      ok: false,
      text: res.error || 'Failed to resend confirmation code.',
    });
  }

  async function handleCopyText(kind: 'key' | 'session', value: string | undefined) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTarget(kind);
      window.setTimeout(() => setCopiedTarget(null), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleSaveSession(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!user) return;
    setFeedback(null);
    setSavingSession(true);
    const res = await saveSessionName(sessionDraft);
    setSavingSession(false);
    if (!res.ok || !res.sessionId) {
      setFeedback({ ok: false, text: res.error || 'Could not save session name.' });
      return;
    }
    setSessionDraft(res.sessionId);
    onSessionIdChange?.(res.sessionId);
    setFeedback({
      ok: true,
      text: `Saved session "${res.sessionId}" for ${user.displayName}.`,
    });
  }

  async function handleRotateKey() {
    setFeedback(null);
    const res = await rotateHostKey();
    setFeedback({
      ok: res.ok,
      text: res.ok ? 'Rotated Host Relay Key. Update agent-nat.mjs with the new key.' : res.error || 'Rotation failed.',
    });
  }

  async function handleCheckout(itemId: BillingItemId) {
    setFeedback(null);
    setCheckoutUrl(null);
    setBusyItem(itemId);
    const res = await startCheckout(itemId);
    setBusyItem(null);
    if (res.ok && res.checkoutUrl && isSafeHttpsUrl(res.checkoutUrl)) {
      setCheckoutUrl(res.checkoutUrl);
      setFeedback({ ok: true, text: 'Stripe Checkout session ready. Click Open Stripe Checkout below.' });
      return;
    }
    setFeedback({ ok: false, text: res.error || 'Unable to start checkout.' });
  }

  async function handleSandboxApply(itemId: BillingItemId) {
    setFeedback(null);
    setCheckoutUrl(null);
    setBusyItem(itemId);
    const res = await applySandboxOrder(itemId);
    setBusyItem(null);
    setFeedback({
      ok: res.ok,
      text: res.ok
        ? 'Plan preview activated on your account.'
        : res.error || 'Sandbox apply failed.',
    });
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-white md:text-xl">
          Account &amp; Plans
        </h1>
        <p className="mt-0.5 text-xs text-zinc-400">
          Direct LAN control is always free and unlimited. Sign in to save your personal session name and manage Cloud Relay access.
        </p>
      </div>

      {feedback && (
        <div
          className={`sub7-panel px-3.5 py-2.5 text-xs font-mono ${
            feedback.ok ? 'border-[#38bdf8] text-[#7dd3fc]' : 'border-amber-400 text-amber-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{feedback.text}</span>
            {checkoutUrl && isSafeHttpsUrl(checkoutUrl) && (
              <a
                href={checkoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="sub7-btn-active inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <span>Open Stripe Checkout</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </div>
      )}

      {/* Auth or Signed-In Account Overview */}
      <div className="grid gap-4 lg:grid-cols-12 items-stretch">
        <div className="sub7-panel lg:col-span-5 flex flex-col overflow-hidden">
          <div className="sub7-titlebar flex items-center justify-between px-3.5 py-2">
            <div className="flex items-center gap-2">
              {user ? <UserCheck className="h-4 w-4 text-[#7dd3fc]" /> : <KeyRound className="h-4 w-4 text-[#7dd3fc]" />}
              <h2 className="text-sm font-semibold text-white">
                {user ? 'Your Account' : authMode === 'login' ? 'Sign In' : 'Create Account'}
              </h2>
            </div>
            {user ? (
              <button
                type="button"
                onClick={() => void logout()}
                className="sub7-btn inline-flex items-center gap-1 px-2 py-0.5 text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="h-3 w-3" />
                <span>Sign Out</span>
              </button>
            ) : (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setAuthMode('login')}
                  className={`px-2 py-0.5 text-[11px] whitespace-nowrap cursor-pointer ${
                    authMode === 'login' ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('register')}
                  className={`px-2 py-0.5 text-[11px] whitespace-nowrap cursor-pointer ${
                    authMode === 'register' ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
                  }`}
                >
                  Register
                </button>
              </div>
            )}
          </div>

          {user ? (
            <div className="bg-[#06407a] p-4 space-y-3 flex-1">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{user.displayName}</div>
                  <div className="font-mono text-xs text-[#7dd3fc] truncate">
                    {user.email}{' '}
                    <span className={user.emailVerified ? 'text-emerald-300' : 'text-amber-300'}>
                      ({user.emailVerified ? 'verified' : 'unverified'})
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshProfile()}
                  title="Refresh usage & quota"
                  className="sub7-btn inline-flex items-center gap-1 px-2 py-1 text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Sync</span>
                </button>
              </div>

              {needsEmailVerification && (
                <form
                  onSubmit={(e) => void handleVerifyCodeSubmit(e)}
                  className="sub7-well border border-amber-400/70 p-3 space-y-2.5"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                    <Mail className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                    <span>Confirm Your Email Address</span>
                  </div>
                  <p className="text-[11px] text-zinc-200 leading-relaxed">
                    Enter the 6-digit confirmation code sent to <strong className="text-white">{user.email}</strong>.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      required
                      value={verificationCode}
                      onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="sub7-well min-h-[38px] flex-1 px-2.5 py-1.5 font-mono text-sm tracking-[0.35em] text-center text-white focus:border-[#737dff] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={authBusy || verificationCode.length !== 6}
                      className="sub7-btn-active min-h-[38px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      Verify Code
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-zinc-400">
                      {mailtrapMode === 'sandbox' ? 'Mailtrap Sandbox Inbox · 15m TTL' : 'Expires in 15 min'}
                    </span>
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={() => void handleResendCode()}
                      className="text-[#7dd3fc] hover:text-white underline cursor-pointer disabled:opacity-50"
                    >
                      Resend Code
                    </button>
                  </div>
                  {emailDeliveryInfo && (
                    <div className="border-t border-[#0284c7]/40 pt-2 font-mono text-[10px] text-zinc-300 space-y-0.5">
                      <div>
                        Service: Mailtrap ({emailDeliveryInfo.mode})
                        {emailDeliveryInfo.fromEmail ? ` · From: ${emailDeliveryInfo.fromEmail}` : ''}
                      </div>
                      {emailDeliveryInfo.messageIds && emailDeliveryInfo.messageIds.length > 0 && (
                        <div className="text-[#7dd3fc] truncate">
                          Message ID: {emailDeliveryInfo.messageIds.join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                </form>
              )}

              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                <div className="sub7-well p-2.5">
                  <div className="text-[10px] text-zinc-400">ACTIVE TIER</div>
                  <div className="mt-0.5 text-sm font-bold text-[#38bdf8] uppercase">
                    {user.planTier === 'pro' ? 'Pro Monthly' : user.planTier === 'pack' ? 'Top-Up Pack' : 'Free Tier'}
                  </div>
                </div>
                <div className="sub7-well p-2.5">
                  <div className="text-[10px] text-zinc-400">FREE DAILY LEFT</div>
                  <div className="mt-0.5 text-sm font-bold text-white tabular-nums">
                    {user.planTier === 'free' ? formatDuration(user.dailyRemainingSec) : 'Unlimited'}
                  </div>
                </div>
                <div className="sub7-well p-2.5">
                  <div className="text-[10px] text-zinc-400">PACK TIME LEFT</div>
                  <div className="mt-0.5 text-sm font-bold text-white tabular-nums">
                    {formatDuration(user.packSecondsRemaining)}
                  </div>
                </div>
                <div className="sub7-well p-2.5">
                  <div className="text-[10px] text-zinc-400">PACK DATA LEFT</div>
                  <div className="mt-0.5 text-sm font-bold text-white tabular-nums">
                    {formatGb(user.packBytesRemaining)} GB
                  </div>
                </div>
              </div>

              <form onSubmit={(e) => void handleSaveSession(e)} className="sub7-well p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <label htmlFor="acc-session-name" className="font-mono text-zinc-300">
                    Your Session Name
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleCopyText('session', sessionDraft)}
                    className="inline-flex items-center gap-1 text-[#38bdf8] hover:text-white cursor-pointer"
                  >
                    {copiedTarget === 'session' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedTarget === 'session' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="acc-session-name"
                    type="text"
                    value={sessionDraft}
                    onChange={(e) =>
                      setSessionDraft(e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, ''))
                    }
                    placeholder="sub-k7m4p9x2"
                    className="sub7-well min-h-[34px] flex-1 px-2.5 py-1 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={
                      savingSession ||
                      sessionDraft.trim().length < 2 ||
                      sessionDraft.trim() === user.defaultSessionId
                    }
                    className="sub7-btn-active min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap cursor-pointer disabled:opacity-40"
                  >
                    <Save className="h-3 w-3" />
                    <span>{savingSession ? 'Saving...' : 'Save'}</span>
                  </button>
                </div>
                <p className="text-[11px] text-zinc-400">
                  Editing your session name in Remote Desktop and clicking Connect also saves it for your account.
                </p>
              </form>

              <div className="sub7-well p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono text-zinc-300">Host Relay Key</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={needsEmailVerification}
                      onClick={() => void handleCopyText('key', user.hostKey)}
                      className="inline-flex items-center gap-1 text-[#38bdf8] hover:text-white cursor-pointer disabled:opacity-40"
                    >
                      {copiedTarget === 'key' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedTarget === 'key' ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={needsEmailVerification}
                      onClick={() => void handleRotateKey()}
                      className="inline-flex items-center gap-1 text-zinc-300 hover:text-white cursor-pointer disabled:opacity-40"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>Rotate</span>
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto font-mono text-xs text-[#7dd3fc] select-all">
                  {needsEmailVerification ? 'Verify your email confirmation code to activate your Host Relay Key.' : user.hostKey}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                {onNavigateToStudio && (
                  <button
                    type="button"
                    onClick={onNavigateToStudio}
                    className="sub7-btn-active min-h-[40px] px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Open Remote Desktop
                  </button>
                )}
                {onNavigateToAgents && (
                  <button
                    type="button"
                    onClick={onNavigateToAgents}
                    className="sub7-btn min-h-[40px] px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer"
                  >
                    Host Code (Key Synced)
                  </button>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleAuthSubmit(e)} className="bg-[#06407a] p-4 space-y-3 flex-1">
              {authMode === 'register' && (
                <div className="space-y-1">
                  <label htmlFor="acc-name" className="block text-xs font-medium text-zinc-200">
                    Display Name
                  </label>
                  <input
                    id="acc-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="nidza"
                    className="sub7-well w-full min-h-[40px] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="acc-email" className="block text-xs font-medium text-zinc-200">
                  Email
                </label>
                <input
                  id="acc-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="sub7-well w-full min-h-[40px] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="acc-pass" className="block text-xs font-medium text-zinc-200">
                  Password (min 8 chars)
                </label>
                <input
                  id="acc-pass"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="sub7-well w-full min-h-[40px] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={authBusy}
                className="sub7-btn-active w-full min-h-[42px] px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {authBusy
                  ? 'Working...'
                  : authMode === 'login'
                    ? 'Sign In'
                    : 'Create Account'}
              </button>

              <p className="text-[11px] text-zinc-300 leading-relaxed">
                Get your personal remote session name, synced host key, and Cloud Relay plan across devices.
              </p>
              {authMode === 'register' && (
                <div className="sub7-well px-2.5 py-2 font-mono text-[11px] text-zinc-200">
                  {mailtrapConfigured
                    ? mailtrapMode === 'sandbox'
                      ? 'Confirmation email test: Mailtrap Sandbox active (codes deliver to your Mailtrap Testing Inbox).'
                      : 'Confirmation email test: Mailtrap Live Sending active (codes deliver to your email inbox).'
                    : 'Email verification is disabled (MAILTRAP_API_TOKEN not configured).'}
                </div>
              )}
            </form>
          )}
        </div>

        {/* Plans & Pay-As-You-Go Top-Up Packs */}
        <div className="sub7-panel lg:col-span-7 flex flex-col overflow-hidden">
          <div className="sub7-titlebar flex items-center justify-between px-3.5 py-2">
            <div className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-[#7dd3fc]" />
              <h2 className="text-sm font-semibold text-white">Free Tier · Top-Up Packs · Pro Monthly</h2>
            </div>
            <span className="font-mono text-[11px] text-[#7dd3fc]">Direct LAN Always Free</span>
          </div>

          <div className="bg-black p-3.5 grid gap-3 sm:grid-cols-2 flex-1">
            {/* Free Card */}
            <div className="sub7-panel sm:col-span-2 p-3.5 flex flex-col justify-between space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">Free &amp; Direct LAN</h3>
                  <span className="font-mono text-sm font-bold text-[#38bdf8] tabular-nums">$0</span>
                </div>
                <p className="text-xs text-zinc-400">For local network control and quick relay trials</p>
                <ul className="pt-1 space-y-1 font-mono text-[11px] text-zinc-200">
                  <li>Direct LAN: Unlimited time &amp; all features</li>
                  <li>
                    Cloud Relay: {Math.round(freeConfig.sessionLimitSec / 60)}m/session ·{' '}
                    {Math.round(freeConfig.dailyLimitSec / 60)}m/day · {freeConfig.maxFps} FPS
                  </li>
                  <li>1 viewer max · Screen + Mouse/Keyboard + Ping + PIN Lock</li>
                  <li className="text-zinc-500">Locked on Cloud: Audio, Webcam, Timers, Kill, Pranks</li>
                </ul>
              </div>
              <div className="border-t border-[#0284c7]/40 pt-2 font-mono text-[11px] text-[#7dd3fc]">
                Active automatically — no card required
              </div>
            </div>

            {loadingPlans && catalog.length === 0 ? (
              <div className="sub7-panel p-3.5 flex items-center justify-center font-mono text-xs text-zinc-400">
                Loading plans...
              </div>
            ) : (
              catalog.map((item) => {
                const isBusy = busyItem === item.id;
                const isCurrentPro = item.id === 'pro_monthly' && user?.proActive;
                const displayPrice =
                  item.priceFormatted ||
                  formatCurrencyCents(
                    typeof item.amountCents === 'number' ? item.amountCents : Math.round(item.priceUsd * 100),
                    item.currency,
                  );
                const shortSuffix =
                  item.shortInterval ?? (item.kind === 'subscription' ? '/mo' : '');
                return (
                  <div key={item.id} className="sub7-panel p-3.5 flex flex-col justify-between space-y-3">
                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-sm font-semibold text-white">{item.name}</h3>
                        <span className="font-mono text-sm font-bold text-[#7dd3fc] tabular-nums whitespace-nowrap">
                          {displayPrice}{' '}
                          <span className="text-[10px] font-normal text-zinc-400">{item.intervalLabel}</span>
                        </span>
                      </div>
                      <p className="text-xs text-zinc-300 leading-relaxed">{item.summary}</p>
                    </div>

                    <div className="space-y-1.5 pt-1">
                      <button
                        type="button"
                        disabled={!user || needsEmailVerification || isBusy || isCurrentPro}
                        onClick={() => void handleCheckout(item.id)}
                        className="sub7-btn-active w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {!user
                            ? 'Sign In to Purchase'
                            : needsEmailVerification
                              ? 'Verify Email First'
                              : isCurrentPro
                                ? 'Pro Active'
                                : isBusy
                                  ? 'Preparing...'
                                  : item.kind === 'subscription'
                                    ? `Subscribe — ${displayPrice}${shortSuffix}`
                                    : `Buy Top-Up — ${displayPrice}`}
                        </span>
                      </button>

                      {!stripeConfigured && devSandboxAllowed && user && !needsEmailVerification && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSandboxApply(item.id)}
                          className="sub7-nav-btn w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-[11px] font-mono cursor-pointer disabled:opacity-50"
                        >
                          <Zap className="h-3 w-3 shrink-0" />
                          <span>Dev Sandbox Preview (No Charge)</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Billing & Top-Up History */}
      <div className="sub7-panel overflow-hidden">
        <div className="sub7-titlebar flex items-center justify-between px-3.5 py-2">
          <h2 className="text-sm font-semibold text-white">Billing &amp; Credit History</h2>
          <span className="font-mono text-[11px] text-[#7dd3fc] tabular-nums">{orders.length} records</span>
        </div>

        <div className="bg-black overflow-x-auto">
          {!user ? (
            <div className="px-4 py-5 text-xs font-mono text-zinc-400">
              Sign in above to view your Host Relay Key, remaining relay credits, and order history.
            </div>
          ) : orders.length === 0 ? (
            <div className="px-4 py-5 text-xs font-mono text-zinc-400">
              No purchases or top-up packs yet. Choose a plan or top-up pack above when ready.
            </div>
          ) : (
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-[#0284c7] text-[11px] text-zinc-400">
                <tr>
                  <th className="px-3.5 py-2 font-medium">Order ID</th>
                  <th className="px-3.5 py-2 font-medium">Plan / Pack</th>
                  <th className="px-3.5 py-2 font-medium">Provider</th>
                  <th className="px-3.5 py-2 text-right font-medium">Amount</th>
                  <th className="px-3.5 py-2 font-medium">Status</th>
                  <th className="px-3.5 py-2 text-right font-medium">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0284c7]/30 text-zinc-200">
                {orders.map((order) => (
                  <tr key={order.orderId} className="hover:bg-[#04284d]/50">
                    <td className="px-3.5 py-2 truncate max-w-[180px] text-[#7dd3fc]">{order.orderId}</td>
                    <td className="px-3.5 py-2 whitespace-nowrap">{order.itemId}</td>
                    <td className="px-3.5 py-2 uppercase text-zinc-400">{order.provider}</td>
                    <td className="px-3.5 py-2 text-right tabular-nums">
                      {formatCurrencyCents(order.amountCents, order.currency)}
                    </td>
                    <td className="px-3.5 py-2 uppercase text-[#38bdf8]">{order.status}</td>
                    <td className="px-3.5 py-2 text-right tabular-nums whitespace-nowrap text-zinc-400">
                      {new Date(order.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
