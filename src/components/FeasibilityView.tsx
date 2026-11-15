import { useState } from 'react';
import { ArrowRight, Check, AlertTriangle } from 'lucide-react';
import { ARCHITECTURE_MATRIX } from '../data/architectures.ts';

interface FeasibilityViewProps {
  onNavigate: (tab: 'studio' | 'agents' | 'pipeline') => void;
}

type MobileSection = 'stacks' | 'pipeline' | 'winapi';

export function FeasibilityView({ onNavigate }: FeasibilityViewProps) {
  const [mobileSection, setMobileSection] = useState<MobileSection>('stacks');

  return (
    <div className="space-y-3 md:space-y-4">
      {/* Direct Technical Answer Hero */}
      <section className="sub7-panel overflow-hidden">
        <div className="sub7-titlebar flex items-center justify-between px-3 py-1.5 md:px-3.5 md:py-2">
          <span className="font-mono text-xs font-medium tracking-wide text-white truncate">
            &raquo; Direct Node.js &rarr; Remote Browser
          </span>
          <span className="font-mono text-[11px] text-[#38bdf8] whitespace-nowrap shrink-0">
            Win32 / X11 / macOS
          </span>
        </div>

        <div className="bg-black p-3 md:p-5">
          <div className="flex flex-col gap-3 md:gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="max-w-3xl space-y-1.5 md:space-y-2">
              <h1 className="text-base font-semibold tracking-tight text-white md:text-2xl [text-wrap:balance]">
                One Node.js process streams your OS desktop and executes remote controls in any browser.
              </h1>
              {/* Short mobile subtitle */}
              <p className="md:hidden text-xs text-zinc-400">
                <code className="text-[#38bdf8]">node-screenshots</code> + <code className="text-[#38bdf8]">koffi</code> DLL FFI over binary WS.
              </p>
              {/* Full desktop technical summary */}
              <p className="hidden md:block text-sm leading-relaxed text-zinc-300">
                A single <code className="text-[#38bdf8]">node desktop-host.mjs</code>{' '}
                process runs on the target machine, serves the Client JS <code className="text-zinc-100">&lt;canvas&gt;</code> viewer,
                captures the OS screen via <code className="text-[#38bdf8]">node-screenshots</code> (Rust N-API) or{' '}
                <code className="text-[#38bdf8]">koffi</code> (<code className="text-zinc-100">gdi32.dll BitBlt</code>), and
                injects mouse clicks, dragging, scroll, and keys via <code className="text-[#38bdf8]">koffi</code> (
                <code className="text-zinc-100">user32.dll</code> / <code className="text-zinc-100">libXtst</code>).
              </p>
            </div>

            <div className="grid grid-cols-2 md:flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('agents')}
                className="sub7-btn-active inline-flex min-h-[40px] md:min-h-0 items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#737dff] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Get Host Code</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('studio')}
                className="sub7-btn inline-flex min-h-[40px] md:min-h-0 items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#737dff] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Remote Desktop</span>
              </button>
            </div>
          </div>

          {/* Three clean boundary columns (desktop only — zero mobile prose walls) */}
          <div className="hidden md:grid mt-4 gap-4 border-t border-[#0284c7] pt-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#38bdf8]">
                <Check className="h-4 w-4 shrink-0" />
                <span>Direct Node.js &rarr; Remote Browser</span>
              </div>
              <p className="text-sm text-zinc-400">
                One <code className="text-zinc-200">node</code> process runs <code className="text-zinc-200">http</code> +{' '}
                <code className="text-zinc-200">ws</code>, captures pixels, and executes remote mouse/keyboard events straight on the host OS.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Check className="h-4 w-4 shrink-0 text-[#9ba3ff]" />
                <span>Strict-NAT Outbound Bridge</span>
              </div>
              <p className="text-sm text-zinc-400">
                When zero inbound ports are open, <code className="text-zinc-200">agent-nat.mjs</code> connects outbound over port 443 (<code className="text-zinc-200">wss://</code>) to the Signaling &amp; Bridge server.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Why Not Pure Built-in node:* Only</span>
              </div>
              <p className="text-sm text-zinc-400">
                Node.js stdlib (<code className="text-zinc-200">node:fs</code>, <code className="text-zinc-200">node:net</code>,{' '}
                <code className="text-zinc-200">node:zlib</code>) has no OS display or HID bindings, so it pairs with an N-API addon or <code className="text-zinc-200">koffi</code> FFI to touch OS pixels/input.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Mobile Tabbed View (active controls + short 1-line labels) */}
      <div className="md:hidden space-y-2.5">
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              ['stacks', 'Stacks'],
              ['pipeline', 'Pipeline'],
              ['winapi', 'Win32 API'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMobileSection(id)}
              className={`min-h-[40px] px-2 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                mobileSection === id ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {mobileSection === 'stacks' && (
          <div className="sub7-panel divide-y divide-[#0284c7]/40 bg-black">
            {ARCHITECTURE_MATRIX.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => onNavigate(row.verdict === 'Direct Node -> Browser' ? 'agents' : 'studio')}
                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-[#04284d] cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">{row.name}</div>
                  <div className="mt-0.5 text-[11px] text-zinc-400 truncate">
                    {row.captureLayer} · {row.inputLayer}
                  </div>
                </div>
                <span className="font-mono text-xs text-[#38bdf8] tabular-nums whitespace-nowrap shrink-0">
                  {row.typicalLatency}
                </span>
              </button>
            ))}
          </div>
        )}

        {mobileSection === 'pipeline' && (
          <div className="space-y-2">
            <div className="sub7-panel grid grid-cols-2 gap-px bg-[#0284c7]">
              <div className="bg-black p-2.5">
                <div className="font-mono text-[11px] text-[#38bdf8]">01. Screen Grab</div>
                <div className="text-xs font-semibold text-white mt-0.5">node-screenshots</div>
              </div>
              <div className="bg-black p-2.5">
                <div className="font-mono text-[11px] text-[#38bdf8]">02. Encode</div>
                <div className="text-xs font-semibold text-white mt-0.5">In-process JPEG/WebP</div>
              </div>
              <div className="bg-black p-2.5">
                <div className="font-mono text-[11px] text-[#38bdf8]">03. Canvas</div>
                <div className="text-xs font-semibold text-white mt-0.5">createImageBitmap()</div>
              </div>
              <div className="bg-black p-2.5">
                <div className="font-mono text-[11px] text-[#38bdf8]">04. OS Input</div>
                <div className="text-xs font-semibold text-white mt-0.5">koffi Win32 / X11</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('pipeline')}
              className="sub7-btn w-full min-h-[42px] px-3 py-2 text-xs font-medium cursor-pointer"
            >
              Open Bandwidth Calculator &rarr;
            </button>
          </div>
        )}

        {mobileSection === 'winapi' && (
          <div className="space-y-2">
            <div className="sub7-panel divide-y divide-[#0284c7] bg-[#06407a]">
              <div className="p-2.5 flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-white">winmm.dll</span>
                <span className="text-[11px] text-[#7dd3fc]">Open / Close CD Tray</span>
              </div>
              <div className="p-2.5 flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-white">user32.dll</span>
                <span className="text-[11px] text-[#7dd3fc]">Rotate Screen 0°–270°</span>
              </div>
              <div className="p-2.5 flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-white">kernel32.dll</span>
                <span className="text-[11px] text-[#7dd3fc]">Lock / Sleep / Mute / Beep</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('studio')}
              className="sub7-btn-active w-full min-h-[42px] px-3 py-2 text-xs font-semibold cursor-pointer"
            >
              Open Win32 Controls in Remote Desktop &rarr;
            </button>
          </div>
        )}
      </div>

      {/* Desktop Sections (hidden on mobile) */}
      <div className="hidden md:block space-y-4">
        {/* Architecture Comparison Table */}
        <section className="space-y-2">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">01. Node.js Native Desktop Architectures</h2>
              <p className="text-xs text-zinc-400">
                Compare direct Node.js N-API/FFI capture stacks, pure stdlib boundaries, and WebRTC transport.
              </p>
            </div>
            <span className="font-mono text-xs text-[#38bdf8]">6 architectures · Direct WS binary</span>
          </div>

          <div className="sub7-panel overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-left text-xs">
              <thead>
                <tr className="sub7-titlebar text-[11px] font-medium text-white">
                  <th className="px-3 py-2">Stack</th>
                  <th className="px-3 py-2">Screen Capture</th>
                  <th className="px-3 py-2">Input Injection</th>
                  <th className="px-3 py-2">Client JS Decoder</th>
                  <th className="px-3 py-2">External Binaries</th>
                  <th className="px-3 py-2 text-right">LAN Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0284c7]/40 bg-black">
                {ARCHITECTURE_MATRIX.map((row) => (
                  <tr key={row.id} className="align-top transition-colors hover:bg-[#04284d]">
                    <td className="px-3 py-2">
                      <div className="font-medium text-white">{row.name}</div>
                      <div className="mt-0.5 text-[11px] text-zinc-400">
                        <span
                          className={
                            row.verdict === 'Direct Node -> Browser'
                              ? 'text-[#38bdf8]'
                              : row.verdict === 'Transport Only'
                                ? 'text-amber-300'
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
                    <td className="px-3 py-2 text-right font-mono text-xs text-white tabular-nums whitespace-nowrap">
                      {row.typicalLatency}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Four-Stage Pipeline Breakdown */}
        <section className="space-y-2">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">02. Native Node.js &amp; Client JS Pipeline</h2>
              <p className="text-xs text-zinc-400">
                End-to-end data flow from OS framebuffer capture to Remote Browser canvas decoding and HID injection.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('pipeline')}
              className="sub7-btn px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Bandwidth Calculator &rarr;
            </button>
          </div>

          <div className="sub7-panel grid gap-px overflow-hidden bg-[#0284c7] md:grid-cols-4">
            <div className="bg-black p-3.5 space-y-1.5">
              <div className="font-mono text-xs font-medium text-[#38bdf8]">01. Screen Grab</div>
              <div className="text-base font-semibold text-white">node-screenshots / BitBlt</div>
              <p className="text-xs text-zinc-400">
                Call <code className="text-[#38bdf8]">monitor.captureImage()</code> in Node.js (Rust DXGI/CoreGraphics/X11) or{' '}
                <code className="text-[#38bdf8]">koffi</code> <code className="text-zinc-200">gdi32.dll BitBlt</code>.
              </p>
            </div>

            <div className="bg-black p-3.5 space-y-1.5">
              <div className="font-mono text-xs font-medium text-[#38bdf8]">02. Frame Encoding</div>
              <div className="text-base font-semibold text-white">In-Process JPEG / WebP</div>
              <p className="text-xs text-zinc-400">
                Encode directly in Node.js via <code className="text-[#38bdf8]">image.toJpeg()</code> or{' '}
                <code className="text-[#38bdf8]">sharp(rgba).jpeg()</code> with a 13-byte binary header over{' '}
                <code className="text-zinc-200">ws</code>.
              </p>
            </div>

            <div className="bg-black p-3.5 space-y-1.5">
              <div className="font-mono text-xs font-medium text-[#38bdf8]">03. Client JS Decode</div>
              <div className="text-base font-semibold text-white">createImageBitmap() + Canvas</div>
              <p className="text-xs text-zinc-400">
                Remote browser receives binary <code className="text-zinc-200">ArrayBuffer</code>, decodes off-thread via{' '}
                <code className="text-[#38bdf8]">createImageBitmap()</code>, and draws to <code className="text-zinc-200">&lt;canvas&gt;</code>.
              </p>
            </div>

            <div className="bg-black p-3.5 space-y-1.5">
              <div className="font-mono text-xs font-medium text-[#38bdf8]">04. Mouse &amp; Keys</div>
              <div className="text-base font-semibold text-white">koffi OS FFI Driver</div>
              <p className="text-xs text-zinc-400">
                Invoke <code className="text-[#38bdf8]">koffi.load(&apos;user32.dll&apos;)</code> or{' '}
                <code className="text-zinc-200">libXtst</code> to execute <code className="text-zinc-200">SetCursorPos</code>,{' '}
                <code className="text-zinc-200">mouse_event</code>, and <code className="text-zinc-200">keybd_event</code>.
              </p>
            </div>
          </div>
        </section>

        {/* Native Windows API via koffi */}
        <section className="space-y-2">
          <div>
            <h2 className="text-base font-semibold text-white">03. Native Windows API Calls from Node.js (Zero PowerShell)</h2>
            <p className="text-xs text-zinc-400">
              Using <code className="text-[#38bdf8]">koffi</code> C FFI, Node.js loads Windows system DLLs in-process and calls Win32 functions directly:
            </p>
          </div>

          <div className="sub7-panel grid gap-px overflow-hidden bg-[#0284c7] md:grid-cols-3">
            <div className="bg-[#06407a] p-3.5 space-y-1.5">
              <div className="font-mono text-xs font-semibold text-white">winmm.dll · Open / Close CD Tray</div>
              <p className="text-xs text-zinc-100">
                Bind <code className="text-[#7dd3fc]">mciSendStringA</code> and execute{' '}
                <code className="text-[#7dd3fc]">&quot;set cdaudio door open&quot;</code> or{' '}
                <code className="text-[#7dd3fc]">&quot;set cdaudio door closed&quot;</code> directly from JS.
              </p>
            </div>

            <div className="bg-[#06407a] p-3.5 space-y-1.5">
              <div className="font-mono text-xs font-semibold text-white">user32.dll · Rotate Screen (0°–270°)</div>
              <p className="text-xs text-zinc-100">
                Read <code className="text-[#7dd3fc]">DEVMODEA</code> via <code className="text-[#7dd3fc]">EnumDisplaySettingsA</code>, set{' '}
                <code className="text-[#7dd3fc]">dmDisplayOrientation</code> (swap width/height on 90°/270°), and commit with{' '}
                <code className="text-[#7dd3fc]">ChangeDisplaySettingsA</code>.
              </p>
            </div>

            <div className="bg-[#06407a] p-3.5 space-y-1.5">
              <div className="font-mono text-xs font-semibold text-white">user32.dll + kernel32.dll · Hardware &amp; Session</div>
              <p className="text-xs text-zinc-100">
                Trigger <code className="text-[#7dd3fc]">LockWorkStation()</code>, monitor sleep (<code className="text-[#7dd3fc]">PostMessageA SC_MONITORPOWER</code>),{' '}
                <code className="text-[#7dd3fc]">VK_VOLUME_MUTE</code>, or <code className="text-[#7dd3fc]">Beep(freq, ms)</code> — wired live in the{' '}
                <strong className="text-white">Remote Desktop</strong> sidebar.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
