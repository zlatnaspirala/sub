import { ArrowRight, Check, AlertTriangle } from 'lucide-react';
import { ARCHITECTURE_MATRIX } from '../data/architectures.ts';

interface FeasibilityViewProps {
  onNavigate: (tab: 'studio' | 'agents' | 'pipeline') => void;
}

export function FeasibilityView({ onNavigate }: FeasibilityViewProps) {
  return (
    <div className="space-y-5">
      {/* Direct Technical Answer Hero */}
      <section className="rounded-lg border border-zinc-800 bg-[#0B0C0F]/90 p-4 md:p-5 backdrop-blur-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-3xl space-y-2.5">
            <p className="font-mono text-xs font-medium tracking-wide text-emerald-400">
              Direct Node.js &rarr; Remote Browser Architecture
            </p>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-50 md:text-2xl [text-wrap:balance]">
              Yes — one single Node.js process can stream your OS desktop and execute remote controls directly in any browser.
            </h1>
            <p className="text-sm leading-relaxed text-zinc-300">
              You do <strong className="font-semibold text-zinc-100">not</strong> need a Host browser tab or an intermediate
              browser-to-browser hop. A single <code className="text-emerald-400">node desktop-host.mjs</code>{' '}
              process runs on the target machine, serves the Client JS <code className="text-zinc-200">&lt;canvas&gt;</code> viewer,
              captures the OS screen via <code className="text-emerald-400">node-screenshots</code> (Rust N-API) or{' '}
              <code className="text-emerald-400">koffi</code> (<code className="text-zinc-200">gdi32.dll BitBlt</code>), and
              injects mouse clicks, dragging, scroll, and keys via <code className="text-emerald-400">koffi</code> (
              <code className="text-zinc-200">user32.dll</code> / <code className="text-zinc-200">libXtst</code>).
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('agents')}
              className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Get desktop-host.mjs</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('studio')}
              className="inline-flex items-center gap-2 rounded-md border border-zinc-700 bg-zinc-900/90 px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Test Direct Node &rarr; Browser</span>
            </button>
          </div>
        </div>

        {/* Three clean boundary columns */}
        <div className="mt-4 grid gap-4 border-t border-zinc-800 pt-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-400">
              <Check className="h-4 w-4 shrink-0" />
              <span>Direct Node.js &rarr; Remote Browser</span>
            </div>
            <p className="text-sm text-zinc-400">
              One <code className="text-zinc-200">node</code> process runs <code className="text-zinc-200">http</code> +{' '}
              <code className="text-zinc-200">ws</code>, captures pixels, and executes remote mouse/keyboard events straight on the host OS.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Check className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>Strict-NAT Outbound Bridge</span>
            </div>
            <p className="text-sm text-zinc-400">
              When zero inbound ports are open, <code className="text-zinc-200">agent-nat.mjs</code> connects outbound over port 443 (<code className="text-zinc-200">wss://</code>) to the Signaling &amp; Bridge server.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-400">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Why Not Pure Built-in node:* Only</span>
            </div>
            <p className="text-sm text-zinc-400">
              Node.js stdlib (<code className="text-zinc-200">node:fs</code>, <code className="text-zinc-200">node:net</code>,{' '}
              <code className="text-zinc-200">node:zlib</code>) has no OS display or HID bindings, so it pairs with an N-API addon or <code className="text-zinc-200">koffi</code> FFI to touch OS pixels/input.
            </p>
          </div>
        </div>
      </section>

      {/* Architecture Comparison Table */}
      <section className="space-y-2.5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">01. Node.js Native Desktop Architectures</h2>
            <p className="text-xs text-zinc-400">
              Compare direct Node.js N-API/FFI capture stacks, pure stdlib boundaries, and WebRTC transport.
            </p>
          </div>
          <span className="font-mono text-xs text-zinc-500">6 architectures · Direct WS binary</span>
        </div>

        <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-[#0B0C0F]/90 backdrop-blur-sm">
          <table className="w-full min-w-[900px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-900/60 text-[11px] font-medium text-zinc-400">
                <th className="px-3 py-2">Stack</th>
                <th className="px-3 py-2">Screen Capture</th>
                <th className="px-3 py-2">Input Injection</th>
                <th className="px-3 py-2">Client JS Decoder</th>
                <th className="px-3 py-2">External Binaries</th>
                <th className="px-3 py-2 text-right">LAN Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {ARCHITECTURE_MATRIX.map((row) => (
                <tr key={row.id} className="align-top transition-colors hover:bg-zinc-900/50">
                  <td className="px-3 py-2">
                    <div className="font-medium text-zinc-100">{row.name}</div>
                    <div className="mt-0.5 text-[11px] text-zinc-400">
                      <span
                        className={
                          row.verdict === 'Direct Node -> Browser'
                            ? 'text-emerald-400'
                            : row.verdict === 'Transport Only'
                              ? 'text-amber-400'
                              : 'text-zinc-300'
                        }
                      >
                        {row.verdict}
                      </span>
                      <span aria-hidden="true" className="mx-1.5 text-zinc-600">
                        ·
                      </span>
                      <span>{row.encoding}</span>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-zinc-300">{row.captureLayer}</td>
                  <td className="px-3 py-2 text-zinc-300">{row.inputLayer}</td>
                  <td className="px-3 py-2 text-zinc-300">{row.clientDecoder}</td>
                  <td className="px-3 py-2 text-zinc-300">{row.externalBinaries}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs text-zinc-200 tabular-nums whitespace-nowrap">
                    {row.typicalLatency}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Four-Stage Pipeline Breakdown */}
      <section className="space-y-2.5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">02. Native Node.js &amp; Client JS Pipeline</h2>
            <p className="text-xs text-zinc-400">
              End-to-end data flow from OS framebuffer capture to Remote Browser canvas decoding and HID injection.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('pipeline')}
            className="text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer text-left"
          >
            Open Bandwidth Calculator &rarr;
          </button>
        </div>

        <div className="grid gap-px overflow-hidden rounded-lg border border-zinc-800 bg-zinc-800 md:grid-cols-4">
          <div className="bg-[#0B0C0F]/95 p-3.5 space-y-1.5">
            <div className="font-mono text-xs font-medium text-zinc-500">01. Screen Grab</div>
            <div className="text-base font-semibold text-zinc-100">node-screenshots / BitBlt</div>
            <p className="text-sm text-zinc-400">
              Call <code className="text-emerald-400">monitor.captureImage()</code> in Node.js (Rust DXGI/CoreGraphics/X11) or{' '}
              <code className="text-emerald-400">koffi</code> <code className="text-zinc-200">gdi32.dll BitBlt</code>.
            </p>
          </div>

          <div className="bg-[#0B0C0F]/95 p-3.5 space-y-1.5">
            <div className="font-mono text-xs font-medium text-zinc-500">02. Frame Encoding</div>
            <div className="text-sm font-semibold text-zinc-100">In-Process JPEG / WebP</div>
            <p className="text-xs text-zinc-400">
              Encode directly in Node.js via <code className="text-emerald-400">image.toJpeg()</code> or{' '}
              <code className="text-emerald-400">sharp(rgba).jpeg()</code> with a 13-byte binary header over{' '}
              <code className="text-zinc-200">ws</code>.
            </p>
          </div>

          <div className="bg-[#0B0C0F]/95 p-3.5 space-y-1.5">
            <div className="font-mono text-xs font-medium text-zinc-500">03. Client JS Decode</div>
            <div className="text-sm font-semibold text-zinc-100">createImageBitmap() + Canvas</div>
            <p className="text-xs text-zinc-400">
              Remote browser receives binary <code className="text-zinc-200">ArrayBuffer</code>, decodes off-thread via{' '}
              <code className="text-emerald-400">createImageBitmap()</code>, and draws to <code className="text-zinc-200">&lt;canvas&gt;</code>.
            </p>
          </div>

          <div className="bg-[#0B0C0F]/95 p-3.5 space-y-1.5">
            <div className="font-mono text-xs font-medium text-zinc-500">04. Mouse &amp; Keys</div>
            <div className="text-sm font-semibold text-zinc-100">koffi OS FFI Driver</div>
            <p className="text-xs text-zinc-400">
              Invoke <code className="text-emerald-400">koffi.load(&apos;user32.dll&apos;)</code> or{' '}
              <code className="text-zinc-200">libXtst</code> to execute <code className="text-zinc-200">SetCursorPos</code>,{' '}
              <code className="text-zinc-200">mouse_event</code>, and <code className="text-zinc-200">keybd_event</code>.
            </p>
          </div>
        </div>
      </section>

      {/* Native Windows API via koffi */}
      <section className="space-y-2.5">
        <div>
          <h2 className="text-base font-semibold text-zinc-100">03. Native Windows API Calls from Node.js (Zero PowerShell)</h2>
          <p className="text-xs text-zinc-400">
            Yes — using <code className="text-emerald-400">koffi</code> C FFI, Node.js loads Windows system DLLs in-process and calls Win32 functions directly:
          </p>
        </div>

        <div className="grid gap-px overflow-hidden rounded-lg border border-zinc-800 bg-zinc-800 md:grid-cols-3">
          <div className="bg-[#0B0C0F]/95 p-3.5 space-y-1.5">
            <div className="font-mono text-xs text-emerald-400">winmm.dll · Open / Close CD Tray</div>
            <p className="text-xs text-zinc-400">
              Bind <code className="text-zinc-200">mciSendStringA</code> and execute{' '}
              <code className="text-emerald-400">&quot;set cdaudio door open&quot;</code> or{' '}
              <code className="text-emerald-400">&quot;set cdaudio door closed&quot;</code> directly from JS.
            </p>
          </div>

          <div className="bg-[#0B0C0F]/95 p-3.5 space-y-1.5">
            <div className="font-mono text-xs text-emerald-400">user32.dll · Rotate Screen (0°–270°)</div>
            <p className="text-xs text-zinc-400">
              Read <code className="text-zinc-200">DEVMODEA</code> via <code className="text-zinc-200">EnumDisplaySettingsA</code>, set{' '}
              <code className="text-zinc-200">dmDisplayOrientation</code> (swap width/height on 90°/270°), and commit with{' '}
              <code className="text-emerald-400">ChangeDisplaySettingsA</code>.
            </p>
          </div>

          <div className="bg-[#0B0C0F]/95 p-3.5 space-y-1.5">
            <div className="font-mono text-xs text-emerald-400">user32.dll + kernel32.dll · Hardware &amp; Session</div>
            <p className="text-xs text-zinc-400">
              Trigger <code className="text-zinc-200">LockWorkStation()</code>, monitor sleep (<code className="text-zinc-200">PostMessageA SC_MONITORPOWER</code>),{' '}
              <code className="text-zinc-200">VK_VOLUME_MUTE</code>, or <code className="text-zinc-200">Beep(freq, ms)</code> — wired live in the{' '}
              <strong className="text-zinc-200">Remote Desktop</strong> sidebar.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
