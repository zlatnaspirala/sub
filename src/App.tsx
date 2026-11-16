import { useState } from 'react';
import { LayoutGrid, Monitor, Sliders, Terminal } from 'lucide-react';
import { DiscreteArtBackground } from './components/DiscreteArtBackground.tsx';
import { FeasibilityView } from './components/FeasibilityView.tsx';
import { LiveStudioView, type ConnectionMode } from './components/LiveStudioView.tsx';
import { HostAgentsView } from './components/HostAgentsView.tsx';
import { PipelineMathView } from './components/PipelineMathView.tsx';
import type { PeerRole } from './types/protocol.ts';

type AppTab = 'feasibility' | 'studio' | 'agents' | 'pipeline';

function getInitialRouteState(): {
  tab: AppTab;
  role: PeerRole;
  sessionId: string;
  mode: ConnectionMode;
  wsUrl?: string;
  isStandaloneClient: boolean;
} {
  if (typeof window === 'undefined') {
    return {
      tab: 'feasibility',
      role: 'host',
      sessionId: 'desk-main',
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

  const isStandaloneClient = clientParam === '1' || clientParam === 'true';
  const tab: AppTab = isStandaloneClient
    ? 'studio'
    : viewParam === 'studio' || viewParam === 'agents' || viewParam === 'pipeline' || viewParam === 'feasibility'
      ? viewParam
      : 'feasibility';
  const role: PeerRole = roleParam === 'viewer' ? 'viewer' : 'host';
  const sessionId = sessionParam?.trim() || 'desk-main';
  const mode: ConnectionMode = modeParam === 'direct-node' ? 'direct-node' : 'nat-relay';
  const wsUrl = wsParam?.trim() || undefined;

  return { tab, role, sessionId, mode, wsUrl, isStandaloneClient };
}

export default function App() {
  const [initial] = useState(getInitialRouteState);
  const [activeTab, setActiveTab] = useState<AppTab>(initial.tab);
  const [sessionId, setSessionId] = useState<string>(initial.sessionId);
  const [standaloneClient, setStandaloneClient] = useState<boolean>(initial.isStandaloneClient);

  const navItems: Array<{ id: AppTab; label: string; mobileLabel: string; icon: typeof LayoutGrid }> = [
    { id: 'feasibility', label: 'Overview', mobileLabel: 'Overview', icon: LayoutGrid },
    { id: 'studio', label: 'Remote Desktop', mobileLabel: 'Desktop', icon: Monitor },
    { id: 'agents', label: 'Host Code', mobileLabel: 'Host', icon: Terminal },
    { id: 'pipeline', label: 'Pipeline Math', mobileLabel: 'Math', icon: Sliders },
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
              setStandaloneClient(false);
              setActiveTab('feasibility');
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
                  onClick={() => setActiveTab(item.id)}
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

          <div className="flex items-center shrink-0">
            {standaloneClient ? (
              <button
                type="button"
                onClick={exitStandaloneClient}
                className="sub7-btn px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Full Workbench
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === 'studio' ? 'agents' : 'studio')}
                className="sub7-btn px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                {activeTab === 'studio' ? 'Get Host Code' : 'Remote Desktop'}
              </button>
            )}
          </div>
        </div>
      </header>

      <main
        className={`relative z-10 mx-auto w-full max-w-[1440px] flex-1 flex flex-col px-2.5 py-2.5 sm:px-4 md:py-3 ${
          !standaloneClient ? 'pb-16 md:pb-3' : ''
        }`}
      >
        {activeTab === 'feasibility' && !standaloneClient && (
          <FeasibilityView onNavigate={(tab) => setActiveTab(tab)} />
        )}
        {(activeTab === 'studio' || standaloneClient) && (
          <LiveStudioView
            initialRole={initial.role}
            initialSessionId={sessionId}
            initialMode={initial.mode}
            initialWsUrl={initial.wsUrl}
            isStandaloneClient={standaloneClient}
            onSessionIdChange={setSessionId}
            onNavigateToAgents={() => {
              setStandaloneClient(false);
              setActiveTab('agents');
            }}
          />
        )}
        {activeTab === 'agents' && !standaloneClient && <HostAgentsView defaultSessionId={sessionId} />}
        {activeTab === 'pipeline' && !standaloneClient && <PipelineMathView />}
      </main>

      {/* Mobile Bottom Tab Bar (Sub7 Win32 wireframe dock) */}
      {!standaloneClient && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 grid grid-cols-4 border-t border-[#737dff] bg-black/95 backdrop-blur-sm"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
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

      <footer className="hidden md:block relative z-10 border-t border-[#7f8794] bg-black text-xs text-zinc-200">
        <div className="mx-auto flex max-w-[1440px] flex-col sm:flex-row">
          <div className="border-b sm:border-b-0 sm:border-r border-[#7f8794] px-3 py-1.5 font-mono text-zinc-300 shrink-0">
            sub v1.0.0
          </div>
          <div className="flex-1 border-b sm:border-b-0 sm:border-r border-[#7f8794] px-3 py-1.5 font-mono text-zinc-300">
            magic remote controlling of machine
          </div>
          <div className="px-3 py-1.5 font-mono text-[#7dd3fc] shrink-0">
            created by nidza with google studio
          </div>
        </div>
      </footer>
    </div>
  );
}
