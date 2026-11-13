import { useState } from 'react';
import { FeasibilityView } from './components/FeasibilityView.tsx';
import { LiveStudioView } from './components/LiveStudioView.tsx';
import { HostAgentsView } from './components/HostAgentsView.tsx';
import { PipelineMathView } from './components/PipelineMathView.tsx';
import type { PeerRole } from './types/protocol.ts';

type AppTab = 'feasibility' | 'studio' | 'agents' | 'pipeline';

function getInitialRouteState(): { tab: AppTab; role: PeerRole; sessionId: string } {
  if (typeof window === 'undefined') {
    return { tab: 'feasibility', role: 'host', sessionId: 'desk-main' };
  }
  const params = new URLSearchParams(window.location.search);
  const viewParam = params.get('view');
  const roleParam = params.get('role');
  const sessionParam = params.get('session');

  const tab: AppTab =
    viewParam === 'studio' || viewParam === 'agents' || viewParam === 'pipeline' || viewParam === 'feasibility'
      ? viewParam
      : 'feasibility';
  const role: PeerRole = roleParam === 'viewer' ? 'viewer' : 'host';
  const sessionId = sessionParam?.trim() || 'desk-main';

  return { tab, role, sessionId };
}

export default function App() {
  const [initial] = useState(getInitialRouteState);
  const [activeTab, setActiveTab] = useState<AppTab>(initial.tab);
  const [sessionId, setSessionId] = useState<string>(initial.sessionId);

  const navItems: Array<{ id: AppTab; label: string }> = [
    { id: 'feasibility', label: 'Overview' },
    { id: 'studio', label: 'Live Node -> Browser' },
    { id: 'agents', label: 'Host Code' },
    { id: 'pipeline', label: 'Pipeline Math' },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Bar Contract: [Brand title, one line] — [4 nav links, single-line] — [1 primary action] */}
      <header className="border-b border-slate-800/90 bg-slate-950/90 backdrop-blur sticky top-0 z-30">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
          <a
            href="#feasibility"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('feasibility');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0"
          >
            NodeDesk
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer pb-0.5 ${
                  activeTab === item.id
                    ? 'text-slate-50 border-b border-sky-400'
                    : 'hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab(activeTab === 'studio' ? 'agents' : 'studio')}
              className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {activeTab === 'studio' ? 'Get Host Code' : 'Test Node -> Browser'}
            </button>
          </div>
        </div>

        {/* Mobile Secondary Navigation */}
        <div className="flex md:hidden items-center gap-4 overflow-x-auto border-t border-slate-900 px-6 py-2 text-xs font-medium text-slate-400">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === item.id ? 'text-sky-400' : 'hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">
        {activeTab === 'feasibility' && (
          <FeasibilityView onNavigate={(tab) => setActiveTab(tab)} />
        )}
        {activeTab === 'studio' && (
          <LiveStudioView
            initialRole={initial.role}
            initialSessionId={sessionId}
            onSessionIdChange={setSessionId}
            onNavigateToAgents={() => setActiveTab('agents')}
          />
        )}
        {activeTab === 'agents' && <HostAgentsView defaultSessionId={sessionId} />}
        {activeTab === 'pipeline' && <PipelineMathView />}
      </main>

      <footer className="border-t border-slate-900 py-5 px-6">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <span>NodeDesk — Node.js &amp; Client JS Remote Desktop Workbench</span>
          <span>Binary WebSocket Frame Protocol · Express + ws</span>
        </div>
      </footer>
    </div>
  );
}
