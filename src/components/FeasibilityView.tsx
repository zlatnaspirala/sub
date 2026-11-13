import { ArrowRight, Check, AlertTriangle } from 'lucide-react';
import { ARCHITECTURE_MATRIX } from '../data/architectures.ts';

interface FeasibilityViewProps {
  onNavigate: (tab: 'studio' | 'agents' | 'pipeline') => void;
}

export function FeasibilityView({ onNavigate }: FeasibilityViewProps) {
  return (
    <div className="space-y-10">
      {/* Direct Technical Answer Hero */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 md:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-3xl space-y-4">
            <p className="text-xs font-medium tracking-wide text-sky-400">
              Direct Node.js &rarr; Remote Browser Architecture
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-50 md:text-3xl [text-wrap:balance]">
              Yes — one single Node.js process can replace C# + FFmpeg and stream directly to any Remote Browser.
            </h1>
            <p className="text-sm leading-relaxed text-slate-300 md:text-base">
              You do <strong className="font-semibold text-slate-100">not</strong> need a Host browser tab or an intermediate
              browser-to-browser hop. Just like your C# server, a single <code className="text-sky-300">node desktop-host.mjs</code>{' '}
              process runs on the target PC, serves the Client JS <code className="text-slate-200">&lt;canvas&gt;</code> viewer,
              captures the OS screen via <code className="text-sky-300">node-screenshots</code> (Rust N-API) or{' '}
              <code className="text-sky-300">koffi</code> (<code className="text-slate-200">gdi32.dll BitBlt</code>), and
              injects mouse clicks, dragging, scroll, and keys via <code className="text-sky-300">koffi</code> (
              <code className="text-slate-200">user32.dll</code> / <code className="text-slate-200">libXtst</code>).
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('agents')}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Get desktop-host.mjs</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('studio')}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Test Direct Node &rarr; Browser</span>
            </button>
          </div>
        </div>

        {/* Three clean boundary columns */}
        <div className="mt-8 grid gap-6 border-t border-slate-800 pt-6 md:grid-cols-3">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-400">
              <Check className="h-4 w-4 shrink-0" />
              <span>Direct Node.js &rarr; Remote Browser</span>
            </div>
            <p className="text-sm text-slate-400">
              One <code className="text-slate-200">node</code> process runs <code className="text-slate-200">http</code> +{' '}
              <code className="text-slate-200">ws</code>, captures pixels, and executes remote mouse/keyboard events straight on the host OS.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-sky-400">
              <Check className="h-4 w-4 shrink-0" />
              <span>Replaces C# + FFmpeg 1:1</span>
            </div>
            <p className="text-sm text-slate-400">
              <code className="text-slate-200">node-screenshots</code> replaces FFmpeg <code className="text-slate-200">gdigrab</code>;{' '}
              <code className="text-slate-200">koffi</code> replaces C# P/Invoke (<code className="text-slate-200">SetCursorPos</code>,{' '}
              <code className="text-slate-200">mouse_event</code>, <code className="text-slate-200">keybd_event</code>).
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-400">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Why Not Pure Built-in node:* Only</span>
            </div>
            <p className="text-sm text-slate-400">
              Node.js stdlib (<code className="text-slate-200">node:fs</code>, <code className="text-slate-200">node:net</code>,{' '}
              <code className="text-slate-200">node:zlib</code>) has no OS display or HID bindings, so it always needs an N-API addon or FFI call to touch OS pixels/input.
            </p>
          </div>
        </div>
      </section>

      {/* Architecture Comparison Table */}
      <section className="space-y-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">01. Node.js Native Stacks vs. C# + FFmpeg</h2>
            <p className="text-sm text-slate-400">
              Every option below runs directly as Node.js &rarr; Remote Browser without spawning C# or FFmpeg.
            </p>
          </div>
          <span className="text-xs text-slate-500">5 architectures · Direct WS binary</span>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/40">
          <table className="w-full min-w-[900px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-900/80 text-xs font-medium text-slate-400">
                <th className="px-4 py-3">Stack</th>
                <th className="px-4 py-3">Screen Capture</th>
                <th className="px-4 py-3">Input Injection</th>
                <th className="px-4 py-3">Client JS Decoder</th>
                <th className="px-4 py-3">External Binaries</th>
                <th className="px-4 py-3 text-right">LAN Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {ARCHITECTURE_MATRIX.map((row) => (
                <tr key={row.id} className="align-top transition-colors hover:bg-slate-900/70">
                  <td className="px-4 py-3.5">
                    <div className="font-medium text-slate-100">{row.name}</div>
                    <div className="mt-1 text-xs text-slate-400">
                      <span
                        className={
                          row.verdict === 'Direct Node -> Browser'
                            ? 'text-emerald-400'
                            : row.verdict === 'Transport Only'
                              ? 'text-amber-400'
                              : 'text-sky-400'
                        }
                      >
                        {row.verdict}
                      </span>
                      <span aria-hidden="true" className="mx-1.5 text-slate-600">
                        ·
                      </span>
                      <span>{row.encoding}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-slate-300">{row.captureLayer}</td>
                  <td className="px-4 py-3.5 text-slate-300">{row.inputLayer}</td>
                  <td className="px-4 py-3.5 text-slate-300">{row.clientDecoder}</td>
                  <td className="px-4 py-3.5 text-slate-300">{row.externalBinaries}</td>
                  <td className="px-4 py-3.5 text-right font-mono text-xs text-slate-200 tabular-nums whitespace-nowrap">
                    {row.typicalLatency}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* C# -> Node.js 1:1 Mapping */}
      <section className="space-y-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">02. C# + FFmpeg &rarr; Node.js 1:1 Replacement Map</h2>
            <p className="text-sm text-slate-400">
              How each piece of your existing C# + FFmpeg setup translates directly into Node.js + Client JS.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('pipeline')}
            className="text-sm font-medium text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer text-left"
          >
            Open Bandwidth Calculator &rarr;
          </button>
        </div>

        <div className="grid gap-px overflow-hidden rounded-xl border border-slate-800 bg-slate-800 md:grid-cols-4">
          <div className="bg-slate-900/90 p-5 space-y-2">
            <div className="text-xs font-medium text-slate-400">01. Screen Grab</div>
            <div className="text-base font-semibold text-slate-100">FFmpeg / BitBlt &rarr; node-screenshots</div>
            <p className="text-sm text-slate-400">
              Instead of spawning <code className="text-slate-200">ffmpeg.exe</code>, call{' '}
              <code className="text-sky-300">monitor.captureImage()</code> in Node.js (Rust DXGI/CoreGraphics/X11) or{' '}
              <code className="text-sky-300">koffi</code> <code className="text-slate-200">gdi32.dll BitBlt</code>.
            </p>
          </div>

          <div className="bg-slate-900/90 p-5 space-y-2">
            <div className="text-xs font-medium text-slate-400">02. Frame Encoding</div>
            <div className="text-base font-semibold text-slate-100">In-Process JPEG / WebP</div>
            <p className="text-sm text-slate-400">
              Encode directly in Node.js via <code className="text-sky-300">image.toJpeg()</code> or{' '}
              <code className="text-sky-300">sharp(rgba).jpeg()</code> with a 13-byte binary header over{' '}
              <code className="text-slate-200">ws</code>.
            </p>
          </div>

          <div className="bg-slate-900/90 p-5 space-y-2">
            <div className="text-xs font-medium text-slate-400">03. Client JS Decode</div>
            <div className="text-base font-semibold text-slate-100">createImageBitmap() + Canvas</div>
            <p className="text-sm text-slate-400">
              Remote browser receives binary <code className="text-slate-200">ArrayBuffer</code>, decodes off-thread via{' '}
              <code className="text-sky-300">createImageBitmap()</code>, and draws to <code className="text-slate-200">&lt;canvas&gt;</code>.
            </p>
          </div>

          <div className="bg-slate-900/90 p-5 space-y-2">
            <div className="text-xs font-medium text-slate-400">04. Mouse &amp; Keys</div>
            <div className="text-base font-semibold text-slate-100">C# P/Invoke &rarr; koffi FFI</div>
            <p className="text-sm text-slate-400">
              Replace C# <code className="text-slate-200">[DllImport(&quot;user32.dll&quot;)]</code> with{' '}
              <code className="text-sky-300">koffi.load(&apos;user32.dll&apos;)</code> calling{' '}
              <code className="text-slate-200">SetCursorPos</code>, <code className="text-slate-200">mouse_event</code>, and{' '}
              <code className="text-slate-200">keybd_event</code>.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
