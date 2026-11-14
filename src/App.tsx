import { useState } from 'react';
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

  const navItems: Array<{ id: AppTab; label: string }> = [
    { id: 'feasibility', label: 'Overview' },
    { id: 'studio', label: 'Remote Desktop' },
    { id: 'agents', label: 'Host Code' },
    { id: 'pipeline', label: 'Pipeline Math' },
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
    <div className="relative min-h-screen bg-[#050507] text-zinc-100 flex flex-col">
      <DiscreteArtBackground />

      {/* Top Bar Contract: [Brand title, one line] — [nav links, single-line] — [1 primary action] */}
      <header className="relative z-30 border-b border-zinc-800/90 bg-[#050507]/85 backdrop-blur sticky top-0">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-3 py-2 sm:px-4">
          <a
            href="#feasibility"
            onClick={(e) => {
              e.preventDefault();
              setStandaloneClient(false);
              setActiveTab('feasibility');
            }}
            className="font-display text-lg font-bold tracking-wider text-zinc-50 whitespace-nowrap shrink-0"
          >
            sub<span className="text-emerald-400">.</span>
          </a>

          {standaloneClient ? (
            <nav className="hidden md:flex items-center gap-4 text-sm font-medium text-zinc-400">
              <span className="font-mono text-xs text-emerald-400 whitespace-nowrap shrink-0">
                Standalone Remote Client
              </span>
            </nav>
          ) : (
            <nav className="hidden md:flex items-center gap-5 text-xs font-medium text-zinc-400">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer pb-0.5 ${
                    activeTab === item.id
                      ? 'text-zinc-50 border-b border-emerald-400'
                      : 'hover:text-zinc-100'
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
                className="rounded-md border border-zinc-700 bg-zinc-900/90 px-3 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:border-zinc-500 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Full Workbench
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab(activeTab === 'studio' ? 'agents' : 'studio')}
                className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {activeTab === 'studio' ? 'Get Host Code' : 'Remote Desktop'}
              </button>
            )}
          </div>
        </div>

        {/* Mobile Secondary Navigation */}
        {!standaloneClient && (
          <div className="flex md:hidden items-center gap-4 overflow-x-auto border-t border-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-400">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === item.id ? 'text-emerald-400' : 'hover:text-zinc-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </header>

      <main className="relative z-10 mx-auto w-full max-w-[1440px] flex-1 px-3 py-4 sm:px-4">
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

      <footer className="relative z-10 border-t border-zinc-900 bg-[#050507]/80 py-2.5 px-3 sm:px-4">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-1 text-xs text-zinc-500 sm:flex-row sm:items-center sm:justify-between">
          <span>sub — Node.js &amp; Client JS Remote Desktop Workbench</span>
          <span>Binary WebSocket Frame Protocol · Express + ws</span>
        </div>
      </footer>
    </div>
  );
}
