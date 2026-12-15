import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { BillingItemId, PlanTier } from '../types/protocol.ts';

export interface AccountProfile {
  id: string;
  email: string;
  displayName: string;
  hostKey: string;
  defaultSessionId: string;
  emailVerified: boolean;
  planTier: PlanTier;
  proActive: boolean;
  proExpiresAt: number | null;
  packSecondsRemaining: number;
  packBytesRemaining: number;
  dailyRemainingSec: number;
  dailyLimitSec: number;
  freeSessionLimitSec: number;
  freeMaxFps: number;
  monthlyBytesUsed: number;
  monthlyBytesCap: number;
  lockedFeatures: string[];
  createdAt: number;
}

export interface BillingOrder {
  orderId: string;
  userId: string;
  itemId: BillingItemId;
  amountCents: number;
  currency: string;
  provider: 'stripe' | 'sandbox';
  status: 'paid' | 'refunded';
  createdAt: number;
}

export interface PlanCatalogItem {
  id: BillingItemId;
  name: string;
  kind: 'subscription' | 'pack';
  priceUsd: number;
  amountCents?: number;
  currency?: string;
  priceFormatted?: string;
  intervalLabel: string;
  shortInterval?: string;
  summary: string;
  addSeconds: number;
  addBytes: number;
  stripePriceConfigured: boolean;
  priceSource?: 'stripe' | 'env-amount' | 'fallback';
}

export interface FreePlanConfig {
  sessionLimitSec: number;
  dailyLimitSec: number;
  maxFps: number;
  maxViewers: number;
  lockedFeatures: string[];
}

interface AuthContextValue {
  token: string | null;
  user: AccountProfile | null;
  orders: BillingOrder[];
  catalog: PlanCatalogItem[];
  freeConfig: FreePlanConfig;
  storageBackend: 'mongodb' | 'standalone-file';
  dbName: string;
  stripeConfigured: boolean;
  devSandboxAllowed: boolean;
  mailtrapConfigured: boolean;
  mailtrapMode: 'live' | 'sandbox' | 'disabled';
  loadingPlans: boolean;
  authBusy: boolean;
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  register: (
    email: string,
    password: string,
    displayName: string,
  ) => Promise<{
    ok: boolean;
    error?: string;
    verificationSent?: boolean;
    verificationError?: string | null;
    verificationFromEmail?: string | null;
    verificationMessageIds?: string[];
    mailtrapMode?: 'live' | 'sandbox' | 'disabled';
  }>;
  verifyEmail: (code: string) => Promise<{ ok: boolean; error?: string }>;
  resendVerificationCode: () => Promise<{
    ok: boolean;
    error?: string;
    mode?: 'live' | 'sandbox' | 'disabled';
    fromEmail?: string;
    messageIds?: string[];
  }>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  rotateHostKey: () => Promise<{ ok: boolean; error?: string }>;
  saveSessionName: (
    sessionId: string,
  ) => Promise<{ ok: boolean; sessionId?: string; error?: string }>;
  startCheckout: (
    itemId: BillingItemId,
  ) => Promise<{ ok: boolean; checkoutUrl?: string; error?: string }>;
  applySandboxOrder: (itemId: BillingItemId) => Promise<{ ok: boolean; error?: string }>;
  adminToken: string | null;
  setAdminToken: (next: string | null) => void;
}

const DEFAULT_FREE_CONFIG: FreePlanConfig = {
  sessionLimitSec: 900,
  dailyLimitSec: 1800,
  maxFps: 12,
  maxViewers: 1,
  lockedFeatures: ['audio', 'webcam', 'monitor', 'admintask_kill', 'timers', 'autoclicker', 'funny', 'pranks', 'recording', 'pin'],
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Held strictly in React memory (never persisted to localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [user, setUser] = useState<AccountProfile | null>(null);
  const [orders, setOrders] = useState<BillingOrder[]>([]);
  const [catalog, setCatalog] = useState<PlanCatalogItem[]>([]);
  const [freeConfig, setFreeConfig] = useState<FreePlanConfig>(DEFAULT_FREE_CONFIG);
  const [storageBackend, setStorageBackend] = useState<'mongodb' | 'standalone-file'>('standalone-file');
  const [dbName, setDbName] = useState('sub_standalone');
  const [stripeConfigured, setStripeConfigured] = useState(false);
  const [devSandboxAllowed, setDevSandboxAllowed] = useState(false);
  const [mailtrapConfigured, setMailtrapConfigured] = useState(false);
  const [mailtrapMode, setMailtrapMode] = useState<'live' | 'sandbox' | 'disabled'>('disabled');
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);

  const loadPlans = useCallback(async () => {
    setLoadingPlans(true);
    try {
      const res = await fetch('/api/plans');
      if (!res.ok) return;
      const data = (await res.json()) as {
        freeConfig?: FreePlanConfig;
        catalog?: PlanCatalogItem[];
        stripeConfigured?: boolean;
        devSandboxAllowed?: boolean;
        mailtrapConfigured?: boolean;
        mailtrapMode?: 'live' | 'sandbox' | 'disabled';
        storageBackend?: 'mongodb' | 'standalone-file';
        dbName?: string;
      };
      if (data.freeConfig) setFreeConfig(data.freeConfig);
      if (Array.isArray(data.catalog)) setCatalog(data.catalog);
      setStripeConfigured(Boolean(data.stripeConfigured));
      setDevSandboxAllowed(Boolean(data.devSandboxAllowed));
      setMailtrapConfigured(Boolean(data.mailtrapConfigured));
      if (data.mailtrapMode) setMailtrapMode(data.mailtrapMode);
      if (data.storageBackend) setStorageBackend(data.storageBackend);
      if (data.dbName) setDbName(data.dbName);
    } catch {
      // ignore network error
    } finally {
      setLoadingPlans(false);
    }
  }, []);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  const refreshProfile = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        setToken(null);
        setUser(null);
        setOrders([]);
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as {
        user: AccountProfile;
        orders?: BillingOrder[];
        mailtrapConfigured?: boolean;
        mailtrapMode?: 'live' | 'sandbox' | 'disabled';
        storageBackend?: 'mongodb' | 'standalone-file';
        dbName?: string;
      };
      setUser(data.user);
      if (Array.isArray(data.orders)) setOrders(data.orders);
      if (typeof data.mailtrapConfigured === 'boolean') setMailtrapConfigured(data.mailtrapConfigured);
      if (data.mailtrapMode) setMailtrapMode(data.mailtrapMode);
      if (data.storageBackend) setStorageBackend(data.storageBackend);
      if (data.dbName) setDbName(data.dbName);
    } catch {
      // ignore
    }
  }, [token]);

  const login = useCallback(async (email: string, password: string) => {
    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as {
        token?: string;
        user?: AccountProfile;
        orders?: BillingOrder[];
        error?: string;
        mailtrapConfigured?: boolean;
        mailtrapMode?: 'live' | 'sandbox' | 'disabled';
        storageBackend?: 'mongodb' | 'standalone-file';
        dbName?: string;
      };
      if (!res.ok || !data.token || !data.user) {
        return { ok: false, error: data.error || 'Sign in failed.' };
      }
      setToken(data.token);
      setUser(data.user);
      setOrders(Array.isArray(data.orders) ? data.orders : []);
      if (typeof data.mailtrapConfigured === 'boolean') setMailtrapConfigured(data.mailtrapConfigured);
      if (data.mailtrapMode) setMailtrapMode(data.mailtrapMode);
      if (data.storageBackend) setStorageBackend(data.storageBackend);
      if (data.dbName) setDbName(data.dbName);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error while signing in.' };
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const register = useCallback(async (email: string, password: string, displayName: string) => {
    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, displayName }),
      });
      const data = (await res.json()) as {
        token?: string;
        user?: AccountProfile;
        orders?: BillingOrder[];
        error?: string;
        mailtrapConfigured?: boolean;
        mailtrapMode?: 'live' | 'sandbox' | 'disabled';
        verificationSent?: boolean;
        verificationError?: string | null;
        verificationFromEmail?: string | null;
        verificationMessageIds?: string[];
        storageBackend?: 'mongodb' | 'standalone-file';
        dbName?: string;
      };
      if (!res.ok || !data.token || !data.user) {
        return { ok: false, error: data.error || 'Registration failed.' };
      }
      setToken(data.token);
      setUser(data.user);
      setOrders(Array.isArray(data.orders) ? data.orders : []);
      if (typeof data.mailtrapConfigured === 'boolean') setMailtrapConfigured(data.mailtrapConfigured);
      if (data.mailtrapMode) setMailtrapMode(data.mailtrapMode);
      if (data.storageBackend) setStorageBackend(data.storageBackend);
      if (data.dbName) setDbName(data.dbName);
      return {
        ok: true,
        verificationSent: data.verificationSent,
        verificationError: data.verificationError,
        verificationFromEmail: data.verificationFromEmail,
        verificationMessageIds: data.verificationMessageIds,
        mailtrapMode: data.mailtrapMode,
      };
    } catch {
      return { ok: false, error: 'Network error during registration.' };
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const verifyEmail = useCallback(
    async (code: string) => {
      if (!token) return { ok: false, error: 'Sign in first.' };
      setAuthBusy(true);
      try {
        const res = await fetch('/api/auth/verify-email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ code }),
        });
        const data = (await res.json()) as {
          user?: AccountProfile;
          orders?: BillingOrder[];
          error?: string;
        };
        if (!res.ok || !data.user) {
          return { ok: false, error: data.error || 'Verification failed.' };
        }
        setUser(data.user);
        if (Array.isArray(data.orders)) setOrders(data.orders);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error while verifying code.' };
      } finally {
        setAuthBusy(false);
      }
    },
    [token],
  );

  const resendVerificationCode = useCallback(async () => {
    if (!token) return { ok: false, error: 'Sign in first.' };
    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as {
        user?: AccountProfile;
        error?: string;
        mode?: 'live' | 'sandbox' | 'disabled';
        fromEmail?: string;
        messageIds?: string[];
      };
      if (!res.ok) {
        return { ok: false, error: data.error || 'Failed to resend confirmation code.' };
      }
      if (data.user) setUser(data.user);
      return {
        ok: true,
        mode: data.mode,
        fromEmail: data.fromEmail,
        messageIds: data.messageIds,
      };
    } catch {
      return { ok: false, error: 'Network error requesting confirmation code.' };
    } finally {
      setAuthBusy(false);
    }
  }, [token]);

  const logout = useCallback(async () => {
    const activeToken = token;
    setToken(null);
    setUser(null);
    setOrders([]);
    if (!activeToken) return;
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${activeToken}` },
      });
    } catch {
      // ignore
    }
  }, [token]);

  const rotateHostKey = useCallback(async () => {
    if (!token) return { ok: false, error: 'Sign in first.' };
    try {
      const res = await fetch('/api/auth/rotate-host-key', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as { user?: AccountProfile; error?: string };
      if (!res.ok || !data.user) return { ok: false, error: data.error || 'Failed to rotate key.' };
      setUser(data.user);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error.' };
    }
  }, [token]);

  const saveSessionName = useCallback(
    async (sessionId: string) => {
      if (!token) return { ok: false, error: 'Sign in first.' };
      try {
        const res = await fetch('/api/auth/session-name', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ sessionId }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          sessionId?: string;
          user?: AccountProfile;
          error?: string;
        };
        if (!res.ok || !data.user) {
          return { ok: false, error: data.error || 'Failed to save session name.' };
        }
        setUser(data.user);
        return { ok: true, sessionId: data.sessionId ?? data.user.defaultSessionId };
      } catch {
        return { ok: false, error: 'Network error while saving session name.' };
      }
    },
    [token],
  );

  const startCheckout = useCallback(
    async (itemId: BillingItemId) => {
      if (!token) return { ok: false, error: 'Sign in or create an account first.' };
      try {
        const res = await fetch('/api/billing/checkout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ itemId }),
        });
        const data = (await res.json()) as {
          checkoutUrl?: string;
          error?: string;
        };
        if (!res.ok || !data.checkoutUrl) {
          return { ok: false, error: data.error || 'Checkout unavailable.' };
        }
        return { ok: true, checkoutUrl: data.checkoutUrl };
      } catch {
        return { ok: false, error: 'Network error starting checkout.' };
      }
    },
    [token],
  );

  const applySandboxOrder = useCallback(
    async (itemId: BillingItemId) => {
      if (!token) return { ok: false, error: 'Sign in or create an account first.' };
      try {
        const res = await fetch('/api/billing/sandbox-apply', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ itemId }),
        });
        const data = (await res.json()) as {
          user?: AccountProfile;
          orders?: BillingOrder[];
          error?: string;
        };
        if (!res.ok || !data.user) {
          return { ok: false, error: data.error || 'Sandbox purchase failed.' };
        }
        setUser(data.user);
        if (Array.isArray(data.orders)) setOrders(data.orders);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error applying sandbox pack.' };
      }
    },
    [token],
  );

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        orders,
        catalog,
        freeConfig,
        storageBackend,
        dbName,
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
        adminToken,
        setAdminToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
