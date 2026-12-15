import { useState } from 'react';
import { Download, Share, WifiOff, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { useOnlineStatus } from '../hooks/useOnlineStatus.ts';

interface PWAInstallControlsProps {
  disabled?: boolean;
}

export function PWAInstallPrompt({ disabled = false }: PWAInstallControlsProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (disabled || isInstalled) {
    return null;
  }

  // Chromium / Android / Desktop native PWA install trigger (no extra DOM popup)
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        title="Install sub app"
        className="sub7-btn inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5 text-[#7dd3fc] shrink-0" />
        <span>Install App</span>
      </button>
    );
  }

  // iOS Safari flow (beforeinstallprompt is not supported by WebKit)
  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="sub7-btn inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Share className="h-3.5 w-3.5 text-[#7dd3fc] shrink-0" />
          <span>Install App</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
            <div className="w-full max-w-sm sub7-panel overflow-hidden">
              <div className="sub7-titlebar flex items-center justify-between px-3.5 py-2">
                <span className="text-xs font-semibold text-white">&raquo; Install on iPhone / iPad</span>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close install instructions"
                  className="text-zinc-200 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="bg-[#06407a] p-4 space-y-3 text-xs text-zinc-100">
                <p className="leading-relaxed">
                  1. Tap the <strong className="text-white">Share</strong> button in Safari&apos;s toolbar.
                  <br />
                  2. Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.
                </p>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="sub7-btn-active w-full min-h-[36px] px-3 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-16 left-3 z-50 md:bottom-11 md:left-4 sub7-panel border-amber-400 bg-black px-3 py-2 text-xs font-mono text-amber-200 inline-flex items-center gap-2 shadow-lg">
      <WifiOff className="h-3.5 w-3.5 text-amber-300 shrink-0" />
      <span>Offline Mode — Cached app shell active</span>
    </div>
  );
}
