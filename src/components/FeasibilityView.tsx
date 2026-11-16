import { useState } from 'react';
import { ArrowRight, Monitor, Sliders, Terminal } from 'lucide-react';
import subProjectIcon from '../assets/images/sub_project_icon_1794856053770.jpg';

interface FeasibilityViewProps {
  onNavigate: (tab: 'studio' | 'agents' | 'pipeline') => void;
}

const APP_VERSION = '1.0.0';

export function FeasibilityView({ onNavigate }: FeasibilityViewProps) {
  const [imgError, setImgError] = useState(false);

  return (
    <div className="flex flex-1 items-center justify-center py-4 md:py-10">
      <section className="sub7-panel w-full max-w-lg overflow-hidden">
        {/* Sub7 Window Header */}
        <div className="sub7-titlebar flex items-center justify-between px-3.5 py-2">
          <span className="font-mono text-xs font-semibold tracking-wide text-white">
            &raquo; sub
          </span>
          <span className="font-mono text-xs text-[#7dd3fc] tabular-nums">
            v{APP_VERSION}
          </span>
        </div>

        {/* Centered Cobalt Splash with Icon, Version & Tagline */}
        <div className="bg-[#06407a] px-5 py-7 md:px-8 md:py-9 flex flex-col items-center text-center space-y-4">
          <div className="sub7-well h-24 w-24 md:h-28 md:w-28 overflow-hidden border border-[#38bdf8] bg-black p-1">
            {imgError ? (
              <div className="flex h-full w-full items-center justify-center bg-black font-mono text-3xl font-bold text-[#38bdf8]">
                sub
              </div>
            ) : (
              <img
                src={subProjectIcon}
                alt="sub project icon"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="h-full w-full object-cover"
              />
            )}
          </div>

          <div className="space-y-1.5">
            <h1 className="text-2xl md:text-3xl font-bold tracking-wide text-white">
              sub
            </h1>
            <div className="font-mono text-xs text-[#7dd3fc] tabular-nums">
              version {APP_VERSION}
            </div>
            <p className="pt-1 text-sm md:text-base font-medium text-white [text-wrap:balance]">
              magic remote controlling of machine
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('studio')}
            className="sub7-btn-active inline-flex min-h-[44px] items-center justify-center gap-2 px-6 py-2.5 text-xs md:text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#737dff] whitespace-nowrap cursor-pointer"
          >
            <Monitor className="h-4 w-4 shrink-0" />
            <span>Open Remote Desktop</span>
            <ArrowRight className="h-4 w-4 shrink-0" />
          </button>
        </div>

        {/* Direct Active Navigation Strip */}
        <div className="grid grid-cols-2 gap-px border-t border-[#0284c7] bg-[#0284c7]">
          <button
            type="button"
            onClick={() => onNavigate('agents')}
            className="bg-black hover:bg-[#04284d] inline-flex min-h-[44px] items-center justify-center gap-2 px-3 py-2.5 text-xs font-medium text-[#38bdf8] hover:text-white transition-colors whitespace-nowrap cursor-pointer"
          >
            <Terminal className="h-3.5 w-3.5 shrink-0" />
            <span>Host Code</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('pipeline')}
            className="bg-black hover:bg-[#04284d] inline-flex min-h-[44px] items-center justify-center gap-2 px-3 py-2.5 text-xs font-medium text-[#38bdf8] hover:text-white transition-colors whitespace-nowrap cursor-pointer"
          >
            <Sliders className="h-3.5 w-3.5 shrink-0" />
            <span>Pipeline Math</span>
          </button>
        </div>
      </section>
    </div>
  );
}
