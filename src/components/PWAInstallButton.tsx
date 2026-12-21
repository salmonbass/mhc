import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, PlusSquare, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { BTN_SILVER, MODAL_HEADER, MODAL_WRAP, TAP_BTN, TAP_ICON_BTN } from '../lib/ui';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold shadow-xs whitespace-nowrap shrink-0 ${BTN_SILVER}`}
      >
        <Download className="w-3.5 h-3.5 text-[#004C99] dark:text-[#7CC4FA]" />
        Install App
      </button>
    );
  }

  if (!isIOS) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setShowIOSGuide(true)}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold shadow-xs whitespace-nowrap shrink-0 ${BTN_SILVER}`}
      >
        <Smartphone className="w-3.5 h-3.5 text-[#004C99] dark:text-[#7CC4FA]" />
        Add to iPhone
      </button>

      {showIOSGuide &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={MODAL_WRAP}
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm bg-white dark:bg-[#0F1722] border border-[#6D9BC7] dark:border-[#345982] rounded-t-lg sm:rounded-sm overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="ios-install-title"
            >
              <div className={`${MODAL_HEADER} px-4 py-3 flex items-center justify-between gap-3`}>
                <h2 id="ios-install-title" className="text-sm font-bold text-white">
                  Install MHC on iPhone / iPad
                </h2>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close iOS install instructions"
                  className={`p-1.5 ${TAP_ICON_BTN} ${BTN_SILVER}`}
                >
                  <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                </button>
              </div>

              <div className="p-4 space-y-3 mhc-safe-bottom text-xs text-[#1A2430] dark:text-[#E6EEF6] leading-relaxed">
                <p>Install MHC to your iPhone Home Screen for a full-screen, app-like experience:</p>
                <ol className="space-y-2 bg-[#F4F8FC] dark:bg-[#131E2C] border border-[#B7C8DA] dark:border-[#2E4866] p-3">
                  <li>
                    1. Open this site in <strong>Safari</strong> on your iPhone (Chrome or in-app browsers cannot add PWAs on iOS).
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span>2.</span>
                    <span>
                      Tap the <strong>Share</strong> icon <Share className="w-3.5 h-3.5 inline -mt-0.5 text-[#004C99] dark:text-[#7CC4FA]" /> in Safari’s bottom bar.
                    </span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span>3.</span>
                    <span>
                      Scroll down, tap <strong>Add to Home Screen</strong> <PlusSquare className="w-3.5 h-3.5 inline -mt-0.5 text-[#004C99] dark:text-[#7CC4FA]" />, then tap <strong>Add</strong>.
                    </span>
                  </li>
                </ol>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className={`w-full py-2 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
                >
                  Got it
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 sm:right-auto z-50 mhc-safe-bottom flex items-center gap-2 bg-[#FFF7ED] dark:bg-amber-950 border border-[#D97706] px-3 py-1.5 text-xs font-bold text-[#9A3412] dark:text-amber-200 rounded-xs shadow-lg">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline Mode — Cached watchlist active</span>
    </div>
  );
}
