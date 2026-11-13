import { useMemo, useState } from 'react';
import { Check, Copy, Download, Terminal } from 'lucide-react';
import { AGENT_TEMPLATES, type AgentStackId } from '../data/architectures.ts';

interface HostAgentsViewProps {
  defaultSessionId: string;
}

export function HostAgentsView({ defaultSessionId }: HostAgentsViewProps) {
  const [selectedStack, setSelectedStack] = useState<AgentStackId>('direct-screenshots-koffi');
  const [port, setPort] = useState(8080);
  const [sessionId, setSessionId] = useState(defaultSessionId);
  const [pin, setPin] = useState('');
  const [fps, setFps] = useState(20);
  const [copiedKey, setCopiedKey] = useState<'install' | 'code' | null>(null);

  const defaultWsUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'ws://localhost:3000/ws';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }, []);

  const [wsUrl, setWsUrl] = useState(defaultWsUrl);

  const template = AGENT_TEMPLATES.find((t) => t.id === selectedStack) ?? AGENT_TEMPLATES[0];
  const isNatRelay = selectedStack === 'nat-relay-agent';

  const generatedCode = useMemo(
    () =>
      template.generateCode({
        port,
        wsUrl: wsUrl.trim() || defaultWsUrl,
        sessionId: sessionId.trim() || 'desk-main',
        pin: pin.trim(),
        fps,
      }),
    [template, port, wsUrl, defaultWsUrl, sessionId, pin, fps],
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
    <div className="space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-50">
            Direct Node.js &rarr; Remote Browser Host Code
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Single-process Node.js desktop servers — no Host browser tab, no C#, and no FFmpeg. Run{' '}
            <code className="text-sky-300">{template.runCmd}</code> on the target PC and open{' '}
            <code className="text-sky-300">http://&lt;host-ip&gt;:{port}</code> from any Remote Browser.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleCopy('code', generatedCode)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedKey === 'code' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedKey === 'code' ? 'Copied' : 'Copy Code'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download {template.filename}</span>
          </button>
        </div>
      </div>

      {/* Stack Selector Tabs */}
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {AGENT_TEMPLATES.map((item) => {
          const active = item.id === selectedStack;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedStack(item.id)}
              className={`rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                active
                  ? 'border-sky-500/70 bg-slate-900 text-slate-50'
                  : 'border-slate-800 bg-slate-900/40 text-slate-300 hover:border-slate-700 hover:bg-slate-900/70'
              }`}
            >
              <div className="text-sm font-semibold text-slate-100">{item.title}</div>
              <div className="mt-1 text-xs text-slate-400">{item.platforms}</div>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">{item.subtitle}</p>
            </button>
          );
        })}
      </div>

      {/* Parameters Bar */}
      <div className="grid gap-4 rounded-xl border border-slate-800 bg-slate-900/50 p-5 sm:grid-cols-2 lg:grid-cols-4">
        {isNatRelay ? (
          <>
            <div className="space-y-1.5 lg:col-span-2">
              <label htmlFor="agent-ws-url" className="block text-xs font-medium text-slate-400">
                Relay WebSocket Endpoint
              </label>
              <input
                id="agent-ws-url"
                type="text"
                value={wsUrl}
                onChange={(e) => setWsUrl(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="agent-session-id" className="block text-xs font-medium text-slate-400">
                Session ID
              </label>
              <input
                id="agent-session-id"
                type="text"
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </>
        ) : (
          <>
            <div className="space-y-1.5 lg:col-span-2">
              <label className="block text-xs font-medium text-slate-400">
                {selectedStack === 'signaling-bridge' ? 'Signaling & Bridge Topology' : 'Direct Host Architecture'}
              </label>
              <div className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-emerald-300">
                {selectedStack === 'signaling-bridge'
                  ? `Host (Outbound WSS) -> Bridge (:${port}) <- Remote Browser`
                  : `Node.js HTTP + WS Server (:${port}) -> Remote Browser`}
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="host-port" className="block text-xs font-medium text-slate-400">
                {selectedStack === 'signaling-bridge' ? 'Bridge Listen Port' : 'Host Listen Port'}
              </label>
              <input
                id="host-port"
                type="number"
                min={1024}
                max={65535}
                value={port}
                onChange={(e) => setPort(Math.max(1024, Math.min(65535, Number(e.target.value) || 8080)))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-sky-500 focus:outline-none"
              />
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="agent-pin" className="block text-xs font-medium text-slate-400">
              PIN (Optional)
            </label>
            <input
              id="agent-pin"
              type="text"
              value={pin}
              placeholder="None"
              onChange={(e) => setPin(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="agent-fps" className="block text-xs font-medium text-slate-400">
              Target FPS
            </label>
            <input
              id="agent-fps"
              type="number"
              min={5}
              max={60}
              value={fps}
              onChange={(e) => setFps(Math.max(5, Math.min(60, Number(e.target.value) || 20)))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-sky-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Install Command + Notes */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-1">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-300">
                <Terminal className="h-3.5 w-3.5 text-sky-400" />
                <span>Install &amp; Run on Host PC</span>
              </span>
              <button
                type="button"
                onClick={() => handleCopy('install', `${template.installCmd} && ${template.runCmd}`)}
                className="text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                {copiedKey === 'install' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-emerald-300">
              {template.installCmd}
              {'\n'}
              {template.runCmd}
            </pre>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-100">How It Works</h2>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-400 list-disc pl-4">
              {template.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        </div>

        {/* Code Preview */}
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/80 px-4 py-2.5">
            <span className="font-mono text-xs text-slate-300">{template.filename}</span>
            <span className="text-xs text-slate-500">ESM · Node.js 20+</span>
          </div>
          <pre className="max-h-[540px] overflow-auto p-4 font-mono text-xs leading-relaxed text-slate-200">
            <code>{generatedCode}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
