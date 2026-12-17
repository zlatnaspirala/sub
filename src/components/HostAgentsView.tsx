import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, KeyRound, Server, Terminal } from 'lucide-react';
import { AGENT_TEMPLATES, type AgentStackId } from '../data/architectures.ts';
import { useAuth } from '../context/AuthContext.tsx';

interface HostAgentsViewProps {
  defaultSessionId: string;
}

export function HostAgentsView({ defaultSessionId }: HostAgentsViewProps) {
  const { user } = useAuth();
  const [selectedStack, setSelectedStack] = useState<AgentStackId>('direct-screenshots-koffi');
  const [port, setPort] = useState(8080);
  const [sessionId, setSessionId] = useState(() => {
    const clean = defaultSessionId.trim();
    if (clean) return clean;
    return `sub-${Math.random().toString(36).slice(2, 8)}`;
  });
  const [pin, setPin] = useState(() => String(100000 + Math.floor(Math.random() * 900000)));
  const [fps, setFps] = useState(20);
  const [copiedKey, setCopiedKey] = useState<'install' | 'code' | null>(null);
  const [mobilePane, setMobilePane] = useState<'code' | 'setup'>('code');

  useEffect(() => {
    if (defaultSessionId.trim()) {
      setSessionId(defaultSessionId);
    }
  }, [defaultSessionId]);

  const defaultWsUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'ws://localhost:3000/ws';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }, []);

  const [wsUrl, setWsUrl] = useState(defaultWsUrl);

  const template = AGENT_TEMPLATES.find((t) => t.id === selectedStack) ?? AGENT_TEMPLATES[0];
  const isNatRelay = selectedStack === 'nat-relay-agent';
  const isAudioOnly = selectedStack === 'audio-only-agent';

  const generatedCode = useMemo(
    () =>
      template.generateCode({
        port,
        wsUrl: wsUrl.trim() || defaultWsUrl,
        sessionId: sessionId.trim(),
        pin: pin.trim(),
        fps,
        hostKey: user?.hostKey,
      }),
    [template, port, wsUrl, defaultWsUrl, sessionId, pin, fps, user?.hostKey],
  );

  async function handleCopy(kind: 'install' | 'code', text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard API unavailable
    }
  }

  function handleDownload() {
    const blob = new Blob([generatedCode], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = template.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-3 md:space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white md:text-xl">
            Host Code
          </h1>
          <p className="md:hidden mt-0.5 text-xs text-zinc-400">
            Select stack, edit params, export <code className="text-[#38bdf8]">{template.filename}</code>
          </p>
          <p className="hidden md:block mt-0.5 text-xs text-zinc-400">
            Single-process Node.js desktop servers, strict-NAT bridges, and audio-only streamers. Run{' '}
            <code className="text-[#38bdf8]">{template.runCmd}</code> on the target PC and open{' '}
            <code className="text-[#38bdf8]">http://&lt;host-ip&gt;:{port}</code> from any Remote Browser.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleCopy('code', generatedCode)}
            className="sub7-btn inline-flex min-h-[40px] md:min-h-0 items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedKey === 'code' ? <Check className="h-3.5 w-3.5 text-[#38bdf8]" /> : <Copy className="h-3.5 w-3.5 text-[#9ba3ff]" />}
            <span>{copiedKey === 'code' ? 'Copied' : 'Copy Code'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="sub7-btn-active inline-flex min-h-[40px] md:min-h-0 items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="truncate">{template.filename}</span>
          </button>
        </div>
      </div>

      {/* Stack Selector Tabs — compact on mobile, full card on desktop */}
      <div className="grid grid-cols-2 gap-1.5 md:grid-cols-2 lg:grid-cols-3 md:gap-2.5">
        {AGENT_TEMPLATES.map((item) => {
          const active = item.id === selectedStack;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedStack(item.id)}
              className={`min-h-[44px] p-2 md:p-3 text-left cursor-pointer ${
                active ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
              }`}
            >
              <div className={`text-xs md:text-sm font-semibold truncate ${active ? 'text-white' : 'text-[#38bdf8]'}`}>
                {item.title}
              </div>
              <div className={`mt-0.5 font-mono text-[10px] md:text-[11px] truncate ${active ? 'text-[#7dd3fc]' : 'text-zinc-500'}`}>
                {item.platforms}
              </div>
              <p className={`hidden md:block mt-1.5 text-xs leading-relaxed ${active ? 'text-zinc-100' : 'text-zinc-400'}`}>
                {item.subtitle}
              </p>
            </button>
          );
        })}
      </div>

      {/* Parameters Bar */}
      <div className="sub7-panel grid gap-2.5 md:gap-3 p-3 md:p-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {isNatRelay || isAudioOnly ? (
          <>
            <div className="space-y-1 lg:col-span-2">
              <label htmlFor="agent-ws-url" className="block text-xs font-medium text-zinc-400">
                Relay WS {isAudioOnly ? '(or --direct)' : ''}
              </label>
              <input
                id="agent-ws-url"
                type="text"
                value={wsUrl}
                onChange={(e) => setWsUrl(e.target.value)}
                className="sub7-well w-full min-h-[38px] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="agent-session-id" className="block text-xs font-medium text-zinc-400">
                Session ID
              </label>
              <input
                id="agent-session-id"
                type="text"
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="sub7-well w-full min-h-[38px] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
              />
            </div>
          </>
        ) : (
          <>
            <div className="space-y-1 lg:col-span-2">
              <label className="block text-xs font-medium text-zinc-400">
                {selectedStack === 'signaling-bridge' ? 'Bridge Topology' : 'Direct Host'}
              </label>
              <div className="sub7-well px-2.5 py-2 font-mono text-xs text-[#38bdf8] truncate">
                {selectedStack === 'signaling-bridge'
                  ? `Host (WSS) -> Bridge (:${port}) <- Browser`
                  : `Node.js HTTP+WS (:${port}) -> Browser`}
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="host-port" className="block text-xs font-medium text-zinc-400">
                {selectedStack === 'signaling-bridge' ? 'Bridge Port' : 'Listen Port'}
              </label>
              <input
                id="host-port"
                type="number"
                min={1024}
                max={65535}
                value={port}
                onChange={(e) => setPort(Math.max(1024, Math.min(65535, Number(e.target.value) || 8080)))}
                className="sub7-well w-full min-h-[38px] px-2.5 py-1.5 font-mono text-xs text-white tabular-nums focus:border-[#737dff] focus:outline-none"
              />
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label htmlFor="agent-pin" className="block text-xs font-medium text-[#7dd3fc]">
              PIN (Required · 4+ chars)
            </label>
            <input
              id="agent-pin"
              type="text"
              value={pin}
              placeholder="Min 4 chars"
              onChange={(e) => setPin(e.target.value)}
              className="sub7-well w-full min-h-[38px] border-[#38bdf8]/70 px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#737dff] focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="agent-fps" className="block text-xs font-medium text-zinc-400">
              Target FPS
            </label>
            <input
              id="agent-fps"
              type="number"
              min={5}
              max={60}
              value={fps}
              onChange={(e) => setFps(Math.max(5, Math.min(60, Number(e.target.value) || 20)))}
              className="sub7-well w-full min-h-[38px] px-2.5 py-1.5 font-mono text-xs text-white tabular-nums focus:border-[#737dff] focus:outline-none"
            />
          </div>
        </div>
        {(isNatRelay || isAudioOnly) && (
          <div className="sm:col-span-2 lg:col-span-4 border-t border-[#0284c7]/40 pt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <span className="inline-flex items-center gap-1.5 text-zinc-300">
              <KeyRound className="h-3.5 w-3.5 text-[#38bdf8]" />
              <span>
                {user
                  ? `Host Key & Session (${user.defaultSessionId}) ready · ${user.planTier.toUpperCase()}`
                  : 'Free Cloud Relay (15m/session). Sign in under Account & Plans for your personal session & plan.'}
              </span>
            </span>
            <span className="text-[#7dd3fc]">Direct LAN hosts above are always free &amp; unlimited</span>
          </div>
        )}
      </div>

      {/* Mobile Pane Switcher: Code vs Install & Run */}
      <div className="md:hidden grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => setMobilePane('code')}
          className={`min-h-[40px] px-3 py-1.5 text-xs font-semibold cursor-pointer ${
            mobilePane === 'code' ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
          }`}
        >
          Source Code
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('setup')}
          className={`min-h-[40px] px-3 py-1.5 text-xs font-semibold cursor-pointer ${
            mobilePane === 'setup' ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
          }`}
        >
          Install &amp; Run
        </button>
      </div>

      {/* Install Command + Code Preview */}
      <div className="grid gap-3 lg:grid-cols-3">
        <div className={`space-y-3 lg:col-span-1 ${mobilePane === 'setup' ? 'block' : 'hidden md:block'}`}>
          <div className="sub7-panel overflow-hidden">
            <div className="sub7-titlebar flex items-center justify-between px-3 py-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                <Terminal className="h-3.5 w-3.5 text-[#38bdf8]" />
                <span>Install &amp; Run on Host PC</span>
              </span>
              <button
                type="button"
                onClick={() => handleCopy('install', `${template.installCmd} && ${template.runCmd}`)}
                className="sub7-btn px-2 py-0.5 text-[11px] cursor-pointer"
              >
                {copiedKey === 'install' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="p-3 bg-black">
              <pre className="sub7-well overflow-x-auto p-2.5 font-mono text-xs text-[#38bdf8]">
                {template.installCmd}
                {'\n'}
                {template.runCmd}
              </pre>
            </div>
          </div>

          <div className="sub7-panel overflow-hidden">
            <div className="sub7-titlebar px-3 py-2">
              <h2 className="text-sm font-semibold text-white">Quick Notes</h2>
            </div>
            <div className="bg-[#06407a] p-3">
              <ul className="space-y-1.5 text-xs leading-relaxed text-zinc-100 list-disc pl-4">
                {template.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="sub7-panel overflow-hidden">
            <div className="sub7-titlebar flex items-center gap-2 px-3 py-2">
              <Server className="h-4 w-4 text-[#7dd3fc]" />
              <h2 className="text-sm font-semibold text-white">Strict-NAT Bridge</h2>
            </div>
            <div className="bg-black p-3 space-y-2.5">
              <p className="text-xs leading-relaxed text-zinc-300">
                When the host PC cannot open inbound firewall ports, run <code className="text-[#38bdf8]">agent-nat.mjs</code>: it captures the physical monitor via{' '}
                <code className="text-[#38bdf8]">node-screenshots</code>, injects OS input via <code className="text-[#38bdf8]">koffi</code>, and bridges outbound over HTTPS/WSS port 443.
              </p>
              <div className="border-t border-[#0284c7]/50 pt-2 space-y-1.5 text-xs text-zinc-400">
                <div className="flex justify-between gap-2">
                  <span className="shrink-0">Bridge WS</span>
                  <span className="font-mono text-[#38bdf8] truncate">{wsUrl.trim() || defaultWsUrl}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Session ID</span>
                  <span className="font-mono text-white">{sessionId.trim() || '—'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Outbound Port</span>
                  <span className="font-mono text-white">443 (WSS TLS)</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Mouse Cadence</span>
                  <span className="font-mono text-white">60 Hz (16 ms)</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Code Preview */}
        <div className={`sub7-panel overflow-hidden lg:col-span-2 ${mobilePane === 'code' ? 'block' : 'hidden md:block'}`}>
          <div className="sub7-titlebar flex items-center justify-between px-3 py-2">
            <span className="font-mono text-xs font-semibold text-white">{template.filename}</span>
            <span className="font-mono text-xs text-[#7dd3fc]">ESM · Node.js 20+</span>
          </div>
          <pre className="sub7-well m-2.5 max-h-[420px] md:max-h-[540px] overflow-auto p-3 font-mono text-[11px] md:text-xs leading-relaxed text-zinc-200">
            <code>{generatedCode}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
