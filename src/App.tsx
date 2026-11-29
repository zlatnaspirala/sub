import { useCallback, useEffect, useRef, useState } from 'react';
import { CreditCard, FolderOpen, LayoutGrid, Monitor, Sliders, Terminal } from 'lucide-react';
import { DiscreteArtBackground } from './components/DiscreteArtBackground.tsx';
import { FeasibilityView } from './components/FeasibilityView.tsx';
import { LiveStudioView, type ConnectionMode } from './components/LiveStudioView.tsx';
import { RemoteFilesView } from './components/RemoteFilesView.tsx';
import { HostAgentsView } from './components/HostAgentsView.tsx';
import { PipelineMathView } from './components/PipelineMathView.tsx';
import { AccountBillingView } from './components/AccountBillingView.tsx';
import { AdminMonitorView } from './components/AdminMonitorView.tsx';
import { OfflineIndicator, PWAInstallPrompt } from './components/PWAInstallPrompt.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import type { PeerRole } from './types/protocol.ts';

type AppTab = 'feasibility' | 'studio' | 'files' | 'agents' | 'pipeline' | 'account' | 'admin';

function isSubAdminPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return normalized === '/sub-admin';
}

function getInitialRouteState(): {
  tab: AppTab;
  role: PeerRole;
  sessionId: string;
  hasExplicitSessionParam: boolean;
  mode: ConnectionMode;
  wsUrl?: string;
  isStandaloneClient: boolean;
} {
  if (typeof window === 'undefined') {
    return {
      tab: 'feasibility',
      role: 'host',
      sessionId: 'desk-main',
      hasExplicitSessionParam: false,
      mode: 'nat-relay',
      isStandaloneClient: false,
    };
  }
  const params = new URLSearchParams(window.location.search);
  const viewParam = params.get('view');
  const roleParam = params.get('role');
  const sessionParam = params.get('session');
  const modeParam = params.get('mode');
  const wsParam = params.get('ws');
  const clientParam = params.get('client');
  const onAdminRoute = isSubAdminPath(window.location.pathname);

  const isStandaloneClient = clientParam === '1' || clientParam === 'true';
  const tab: AppTab = isStandaloneClient
    ? 'studio'
    : onAdminRoute || viewParam === 'admin'
      ? 'admin'
      : viewParam === 'studio' ||
          viewParam === 'files' ||
          viewParam === 'agents' ||
          viewParam === 'pipeline' ||
          viewParam === 'account' ||
          viewParam === 'feasibility'
        ? viewParam
        : 'feasibility';
  const role: PeerRole = roleParam === 'viewer' ? 'viewer' : 'host';
  const trimmedSession = sessionParam?.trim() || '';
  const hasExplicitSessionParam = trimmedSession.length > 0;
  const sessionId = trimmedSession || 'desk-main';
  const mode: ConnectionMode = modeParam === 'direct-node' ? 'direct-node' : 'nat-relay';
  const wsUrl = wsParam?.trim() || undefined;

  return { tab, role, sessionId, hasExplicitSessionParam, mode, wsUrl, isStandaloneClient };
}

function AppShell() {
  const [initial] = useState(getInitialRouteState);
  const [activeTab, setActiveTab] = useState<AppTab>(initial.tab);
  const [sessionId, setSessionId] = useState<string>(initial.sessionId);
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>(initial.mode);
  const [directWsUrl, setDirectWsUrl] = useState<string | undefined>(initial.wsUrl);
  const [standaloneClient, setStandaloneClient] = useState<boolean>(initial.isStandaloneClient);
  const [cookieAgreed, setCookieAgreed] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('sub_cookie_consent') === '1';
    } catch {
      return false;
    }
  });
  const { user } = useAuth();
  const prevUserIdRef = useRef<string | null>(null);

  const handleAcceptCookies = () => {
    setCookieAgreed(true);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('sub_cookie_consent', '1');
      }
    } catch {
      // Ignore storage errors in restricted browsing contexts
    }
  };

  useEffect(() => {
    const nextUserId = user?.id ?? null;
    if (nextUserId !== prevUserIdRef.current) {
      if (user?.defaultSessionId && !initial.hasExplicitSessionParam) {
        setSessionId(user.defaultSessionId);
      } else if (!user && prevUserIdRef.current !== null) {
        setSessionId(initial.hasExplicitSessionParam ? initial.sessionId : 'desk-main');
      }
      prevUserIdRef.current = nextUserId;
    }
  }, [initial.hasExplicitSessionParam, initial.sessionId, user]);

  const navigateToTab = useCallback((nextTab: AppTab) => {
    setStandaloneClient(false);
    setActiveTab(nextTab);
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (nextTab === 'admin') {
      if (!isSubAdminPath(url.pathname)) {
        url.pathname = '/sub-admin';
        url.searchParams.delete('view');
        window.history.pushState({}, '', url.toString());
      }
    } else if (isSubAdminPath(url.pathname) || url.searchParams.get('view') === 'admin') {
      url.pathname = '/';
      url.searchParams.delete('view');
      window.history.pushState({}, '', url.toString());
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      const next = getInitialRouteState();
      setStandaloneClient(next.isStandaloneClient);
      setActiveTab(next.tab);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navItems: Array<{ id: Exclude<AppTab, 'admin'>; label: string; mobileLabel: string; icon: typeof LayoutGrid }> = [
    { id: 'feasibility', label: 'Overview', mobileLabel: 'Overview', icon: LayoutGrid },
    { id: 'studio', label: 'Remote Desktop', mobileLabel: 'Desktop', icon: Monitor },
    { id: 'files', label: 'Files', mobileLabel: 'Files', icon: FolderOpen },
    { id: 'agents', label: 'Host Code', mobileLabel: 'Host', icon: Terminal },
    { id: 'pipeline', label: 'Pipeline Math', mobileLabel: 'Math', icon: Sliders },
    { id: 'account', label: 'Account & Plans', mobileLabel: 'Plans', icon: CreditCard },
  ];

  const exitStandaloneClient = () => {
    setStandaloneClient(false);
    setActiveTab('studio');
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('client');
      window.history.replaceState({}, '', url.toString());
    }
  };

  return (
    <div className="relative min-h-screen bg-black text-white flex flex-col">
      <DiscreteArtBackground />

      {/* Sub7 2.1.5 Periwinkle Window Title Bar (Top Bar Contract: 3 zones) */}
      <header className="relative z-30 sub7-winbar sticky top-0">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-3 py-1.5 sm:px-4">
          <a
            href="#feasibility"
            onClick={(e) => {
              e.preventDefault();
              navigateToTab('feasibility');
            }}
            className="text-base font-bold tracking-wide text-white whitespace-nowrap shrink-0"
          >
            &raquo; sub
          </a>

          {standaloneClient ? (
            <nav className="hidden md:flex items-center gap-4 text-xs font-medium text-white/90">
              <span className="font-mono text-xs whitespace-nowrap shrink-0">
                standalone remote client
              </span>
            </nav>
          ) : (
            <nav className="hidden md:flex items-center gap-2 text-xs font-medium">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateToTab(item.id)}
                  className={`px-2.5 py-0.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === item.id
                      ? 'bg-[#06407a] text-white border border-white/70'
                      : 'text-white/90 hover:text-white border border-transparent hover:border-white/40'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          )}

          <div className="flex items-center gap-2 shrink-0">
            {standaloneClient ? (
              <button
                type="button"
                onClick={exitStandaloneClient}
                className="sub7-btn px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Full Workbench
              </button>
            ) : (
              <>
                <PWAInstallPrompt disabled={activeTab === 'admin'} />
                <button
                  type="button"
                  onClick={() => navigateToTab(activeTab === 'account' ? 'studio' : 'account')}
                  className="sub7-btn px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {user
                    ? `${user.displayName} · ${user.planTier.toUpperCase()}`
                    : activeTab === 'account'
                      ? 'Remote Desktop'
                      : 'Sign In / Plans'}
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <OfflineIndicator />

      <main
        className={`relative z-10 mx-auto w-full max-w-[1440px] flex-1 flex flex-col px-2.5 py-2.5 sm:px-4 md:py-3 ${
          !standaloneClient ? 'pb-16 md:pb-3' : ''
        }`}
      >
        {activeTab === 'feasibility' && !standaloneClient && (
          <FeasibilityView onNavigate={(tab) => navigateToTab(tab)} />
        )}
        {(activeTab === 'studio' || standaloneClient) && (
          <LiveStudioView
            initialRole={initial.role}
            initialSessionId={sessionId}
            initialMode={connectionMode}
            initialWsUrl={directWsUrl}
            isStandaloneClient={standaloneClient}
            onSessionIdChange={setSessionId}
            onModeChange={setConnectionMode}
            onDirectWsUrlChange={setDirectWsUrl}
            onNavigateToFiles={() => navigateToTab('files')}
            onNavigateToAgents={() => navigateToTab('agents')}
            onNavigateToAccount={() => navigateToTab('account')}
          />
        )}
        {activeTab === 'files' && !standaloneClient && (
          <RemoteFilesView
            initialSessionId={sessionId}
            initialMode={connectionMode}
            initialWsUrl={directWsUrl}
            onSessionIdChange={setSessionId}
            onModeChange={setConnectionMode}
            onDirectWsUrlChange={setDirectWsUrl}
            onNavigateToAgents={() => navigateToTab('agents')}
            onNavigateToStudio={() => navigateToTab('studio')}
          />
        )}
        {activeTab === 'agents' && !standaloneClient && <HostAgentsView defaultSessionId={sessionId} />}
        {activeTab === 'pipeline' && !standaloneClient && <PipelineMathView />}
        {activeTab === 'account' && !standaloneClient && (
          <AccountBillingView
            onNavigateToStudio={() => navigateToTab('studio')}
            onNavigateToAgents={() => navigateToTab('agents')}
            onSessionIdChange={setSessionId}
          />
        )}
        {activeTab === 'admin' && !standaloneClient && (
          <AdminMonitorView onNavigateToStudio={() => navigateToTab('studio')} />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (Sub7 Win32 wireframe dock) */}
      {!standaloneClient && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 grid grid-cols-6 border-t border-[#737dff] bg-black/95 backdrop-blur-sm"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateToTab(item.id)}
                className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 border-r last:border-r-0 border-[#0284c7]/40 px-1 py-1 text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#06407a] text-white border-t-2 border-t-[#38bdf8]'
                    : 'text-[#38bdf8] hover:bg-[#04284d]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.mobileLabel}</span>
              </button>
            );
          })}
        </nav>
      )}

      <footer
        className={`relative z-10 border-t border-[#7f8794] bg-black text-xs text-zinc-200 ${
          !standaloneClient ? 'pb-12 md:pb-0' : ''
        }`}
      >
        {!cookieAgreed && (
          <div className="border-b border-[#0284c7]/50 bg-[#041426] px-3 py-1.5">
            <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-300">
              <span>
                We use essential cookies and local storage for sessions and preferences.{' '}
                <a
                  href="https://maximumroulette.com/private-policy.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#7dd3fc] hover:text-white underline underline-offset-2"
                >
                  Privacy Policy
                </a>
              </span>
              <button
                type="button"
                onClick={handleAcceptCookies}
                className="sub7-btn px-2.5 py-0.5 text-[11px] font-medium text-white shrink-0 cursor-pointer"
              >
                Agree
              </button>
            </div>
          </div>
        )}
        <div className="mx-auto flex max-w-[1440px] flex-col sm:flex-row">
          <div className="border-b sm:border-b-0 sm:border-r border-[#7f8794] px-3 py-1.5 font-mono text-zinc-300 shrink-0">
            sub v1.0.0
          </div>
          <div className="flex-1 border-b sm:border-b-0 sm:border-r border-[#7f8794] px-3 py-1.5 font-mono text-zinc-300">
            magic remote controlling of machine
          </div>
          <div className="flex flex-wrap items-center gap-3 px-3 py-1.5 font-mono text-[#7dd3fc] shrink-0">
            <span>
              created by{' '}
              <a
                href="https://maximumroulette.com"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-white underline underline-offset-2"
              >
                nidza · Maximum Roulette
              </a>
            </span>
            <span className="text-zinc-600">|</span>
            <a
              href="https://maximumroulette.com/private-policy.html"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-white underline underline-offset-2"
            >
              Privacy Policy
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
