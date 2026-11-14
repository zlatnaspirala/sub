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
  const isAudioOnly = selectedStack === 'audio-only-agent';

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
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-50">
            Direct Node.js &rarr; Remote Browser Host Code
          </h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            Single-process Node.js desktop servers, strict-NAT bridges, and audio-only streamers. Run{' '}
            <code className="text-emerald-400">{template.runCmd}</code> on the target PC and open{' '}
            <code className="text-emerald-400">http://&lt;host-ip&gt;:{port}</code> from any Remote Browser.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleCopy('code', generatedCode)}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedKey === 'code' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedKey === 'code' ? 'Copied' : 'Copy Code'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download {template.filename}</span>
          </button>
        </div>
      </div>

      {/* Stack Selector Tabs */}
      <div className="grid gap-2.5 md:grid-cols-2 lg:grid-cols-3">
        {AGENT_TEMPLATES.map((item) => {
          const active = item.id === selectedStack;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedStack(item.id)}
              className={`rounded-lg border p-3 text-left transition-colors cursor-pointer backdrop-blur-sm ${
                active
                  ? 'border-emerald-500/80 bg-[#0F1214]/95 text-zinc-50'
                  : 'border-zinc-800 bg-[#0B0C0F]/85 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900/80'
              }`}
            >
              <div className="text-sm font-semibold text-zinc-100">{item.title}</div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-500">{item.platforms}</div>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{item.subtitle}</p>
            </button>
          );
        })}
      </div>

      {/* Parameters Bar */}
      <div className="grid gap-3 rounded-lg border border-zinc-800 bg-[#0B0C0F]/90 p-3.5 backdrop-blur-sm sm:grid-cols-2 lg:grid-cols-4">
        {isNatRelay || isAudioOnly ? (
          <>
            <div className="space-y-1.5 lg:col-span-2">
              <label htmlFor="agent-ws-url" className="block text-xs font-medium text-zinc-400">
                Relay WebSocket Endpoint {isAudioOnly ? '(or pass --direct for LAN Port)' : ''}
              </label>
              <input
                id="agent-ws-url"
                type="text"
                value={wsUrl}
                onChange={(e) => setWsUrl(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-[#050507] px-3 py-2 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="agent-session-id" className="block text-xs font-medium text-zinc-400">
                Session ID
              </label>
              <input
                id="agent-session-id"
                type="text"
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-[#050507] px-3 py-2 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </>
        ) : (
          <>
            <div className="space-y-1.5 lg:col-span-2">
              <label className="block text-xs font-medium text-zinc-400">
                {selectedStack === 'signaling-bridge' ? 'Signaling & Bridge Topology' : 'Direct Host Architecture'}
              </label>
              <div className="rounded-lg border border-zinc-800 bg-[#050507] px-3 py-2 font-mono text-xs text-emerald-400">
                {selectedStack === 'signaling-bridge'
                  ? `Host (Outbound WSS) -> Bridge (:${port}) <- Remote Browser`
                  : `Node.js HTTP + WS Server (:${port}) -> Remote Browser`}
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="host-port" className="block text-xs font-medium text-zinc-400">
                {selectedStack === 'signaling-bridge' ? 'Bridge Listen Port' : 'Host Listen Port'}
              </label>
              <input
                id="host-port"
                type="number"
                min={1024}
                max={65535}
                value={port}
                onChange={(e) => setPort(Math.max(1024, Math.min(65535, Number(e.target.value) || 8080)))}
                className="w-full rounded-lg border border-zinc-700 bg-[#050507] px-3 py-2 font-mono text-xs text-zinc-100 tabular-nums focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="agent-pin" className="block text-xs font-medium text-zinc-400">
              PIN (Optional)
            </label>
            <input
              id="agent-pin"
              type="text"
              value={pin}
              placeholder="None"
              onChange={(e) => setPin(e.target.value)}
              className="w-full rounded-lg border border-zinc-700 bg-[#050507] px-3 py-2 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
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
              className="w-full rounded-lg border border-zinc-700 bg-[#050507] px-3 py-2 font-mono text-xs text-zinc-100 tabular-nums focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Install Command + Notes */}
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-1">
          <div className="rounded-lg border border-zinc-800 bg-[#0B0C0F]/90 p-3 space-y-2 backdrop-blur-sm">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-xs font-medium text-zinc-300">
                <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                <span>Install &amp; Run on Host PC</span>
              </span>
              <button
                type="button"
                onClick={() => handleCopy('install', `${template.installCmd} && ${template.runCmd}`)}
                className="text-xs text-emerald-400 hover:text-emerald-300 cursor-pointer"
              >
                {copiedKey === 'install' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-md border border-zinc-800 bg-[#050507] p-2.5 font-mono text-xs text-emerald-400">
              {template.installCmd}
              {'\n'}
              {template.runCmd}
            </pre>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-[#0B0C0F]/90 p-3 space-y-2 backdrop-blur-sm">
            <h2 className="text-sm font-semibold text-zinc-100">How It Works</h2>
            <ul className="space-y-1.5 text-xs leading-relaxed text-zinc-400 list-disc pl-4">
              {template.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        </div>

        {/* Code Preview */}
        <div className="overflow-hidden rounded-lg border border-zinc-800 bg-[#07080A]/95 lg:col-span-2 backdrop-blur-sm">
          <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/70 px-3 py-2">
            <span className="font-mono text-xs text-zinc-300">{template.filename}</span>
            <span className="font-mono text-xs text-zinc-500">ESM · Node.js 20+</span>
          </div>
          <pre className="max-h-[540px] overflow-auto p-3 font-mono text-xs leading-relaxed text-zinc-200">
            <code>{generatedCode}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
