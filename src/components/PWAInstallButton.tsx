import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Install app"
        title="Install app"
        className={`glass-btn inline-flex items-center justify-center gap-1.5 rounded-xl font-medium text-slate-800 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
          compact ? 'h-9 w-9' : 'h-9 px-3 text-xs whitespace-nowrap'
        }`}
      >
        <Download className="h-3.5 w-3.5 text-blue-600 dark:text-blue-300" aria-hidden="true" />
        {!compact && <span className="hidden sm:inline">Install</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Install app on iOS"
          title="Install on iPhone or iPad"
          className={`glass-btn inline-flex items-center justify-center gap-1.5 rounded-xl font-medium text-slate-800 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
            compact ? 'h-9 w-9' : 'h-9 px-3 text-xs whitespace-nowrap'
          }`}
        >
          <Download className="h-3.5 w-3.5 text-blue-600 dark:text-blue-300" aria-hidden="true" />
          {!compact && <span className="hidden sm:inline">Install</span>}
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-4 backdrop-blur-md sm:items-center dark:bg-black/65"
            role="dialog"
            aria-modal="true"
            aria-label="Install Memory Atlas on iPhone or iPad"
          >
            <div className="glass-modal animate-modal-in w-full max-w-sm rounded-3xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Add to Home Screen
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close instructions"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-900/10 dark:text-slate-400 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-4 space-y-3 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-blue-500/15 font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                    1
                  </span>
                  <span>
                    Tap the <strong className="inline-flex items-center gap-1">Share <Share className="inline h-3.5 w-3.5" aria-hidden="true" /></strong> button in Safari&apos;s toolbar.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-blue-500/15 font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                    2
                  </span>
                  <span>
                    Scroll down and tap <strong>Add to Home Screen</strong>.
                  </span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="btn-primary-glow mt-5 h-10 w-full rounded-xl text-xs font-semibold"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
