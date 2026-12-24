import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, ExternalLink, KeyRound, RefreshCw, Unlink, Upload, X } from 'lucide-react';
import { isEmbeddedInIframe, type MalOAuthStatus } from '../hooks/useMalSync';
import { fetchMalUserList, parseAndResolveMalXml } from '../lib/anilist';
import { fetchMalMangaUserList, parseAndResolveMalMangaXml } from '../lib/mangaApi';
import {
  BTN_GOLD,
  BTN_SILVER,
  INPUT_CLS,
  MODAL_HEADER,
  MODAL_WRAP,
  TAB_BAR_CLS,
  TAP_BTN,
  TAP_ICON_BTN,
  folderTabCls,
} from '../lib/ui';
import type { WatchlistEntry } from '../types/anime';
import type { MangaEntry } from '../types/manga';

interface MalSyncModalProps {
  open: boolean;
  linkedUsername: string;
  malStatus: MalOAuthStatus;
  malBackendUnavailable: boolean;
  malRedirectUriMismatch?: boolean;
  malConnecting: boolean;
  malPendingAuthUrl: string | null;
  malSyncing: boolean;
  lastSyncedAt: number | null;
  malSyncError: string | null;
  onClose: () => void;
  onRefreshStatus: (fresh?: boolean) => Promise<unknown>;
  onCancelConnect?: () => void;
  onConnectOAuth: (mode?: 'auto' | 'popup' | 'redirect', options?: { omitRedirectUri?: boolean }) => Promise<void>;
  onGenerateManualAuthLink: (options?: { omitRedirectUri?: boolean }) => Promise<string | null>;
  onCompleteManualOAuth: (value: string) => Promise<boolean>;
  onConnectWithAccessToken: (accessToken: string, refreshToken?: string) => Promise<boolean>;
  onDisconnectOAuth: () => Promise<void>;
  onReconcileNow: () => Promise<{ pulled: number; pushed: number; mangaPulled?: number; mangaPushed?: number } | null>;
  onImportEntries: (items: Array<Partial<WatchlistEntry> & { anilistId: number }>, mode: 'merge' | 'overwrite') => Promise<number>;
  onImportMangaEntries?: (items: Array<Partial<MangaEntry> & { mangaKey: string }>, mode: 'merge' | 'overwrite') => Promise<number>;
  mangaEnabled?: boolean;
  onSaveUsername: (username: string) => Promise<void>;
}

const MODAL_TABS = [
  { id: 'oauth', label: 'Two-Way OAuth' },
  { id: 'username', label: 'Public Import' },
  { id: 'xml', label: 'XML Export' },
] as const;

export function MalSyncModal({
  open,
  linkedUsername,
  malStatus,
  malBackendUnavailable,
  malRedirectUriMismatch = false,
  malConnecting,
  malPendingAuthUrl,
  malSyncing,
  lastSyncedAt,
  malSyncError,
  onClose,
  onRefreshStatus,
  onCancelConnect,
  onConnectOAuth,
  onGenerateManualAuthLink,
  onCompleteManualOAuth,
  onConnectWithAccessToken,
  onDisconnectOAuth,
  onReconcileNow,
  onImportEntries,
  onImportMangaEntries,
  mangaEnabled = Boolean(onImportMangaEntries),
  onSaveUsername,
}: MalSyncModalProps) {
  const [tab, setTab] = useState<'oauth' | 'username' | 'xml'>('oauth');
  const [usernameInput, setUsernameInput] = useState(linkedUsername);
  const [publicScope, setPublicScope] = useState<'both' | 'anime' | 'manga'>(() => (mangaEnabled ? 'both' : 'anime'));
  const [syncMode, setSyncMode] = useState<'merge' | 'overwrite'>('merge');
  const [busy, setBusy] = useState(false);
  const [manualBusy, setManualBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [manualCodeInput, setManualCodeInput] = useState('');
  const [accessTokenInput, setAccessTokenInput] = useState('');
  const [copiedAuthLink, setCopiedAuthLink] = useState(false);
  const xmlInputRef = useRef<HTMLInputElement | null>(null);
  const inIframe = isEmbeddedInIframe();

  useEffect(() => {
    if (open) {
      setUsernameInput(linkedUsername);
      setError(null);
      setResultMsg(null);
      void onRefreshStatus(true);
    }
  }, [linkedUsername, onRefreshStatus, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  if (!open) return null;

  const callbackUrl = malStatus.redirectUri || `${window.location.origin}/auth/mal/callback`;
  const hasMismatch = malRedirectUriMismatch || malStatus.redirectUriRegistered === false;

  const copyText = async (value: string, setCopied: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const runManualAction = async (action: () => Promise<boolean>, resetInput: () => void) => {
    setError(null);
    setResultMsg(null);
    setManualBusy(true);
    try {
      if (await action()) {
        resetInput();
        setShowManual(false);
        setResultMsg('Connected to MyAnimeList!');
      }
    } finally {
      setManualBusy(false);
    }
  };

  const runImportAction = async (fn: () => Promise<string>, fallbackErr: string) => {
    setBusy(true);
    setError(null);
    setResultMsg(null);
    try {
      setResultMsg(await fn());
    } catch (err) {
      setError(err instanceof Error ? err.message : fallbackErr);
    } finally {
      setBusy(false);
    }
  };

  const displayedError = error || malSyncError;

  const callbackBox = (
    <div className="flex items-center gap-2 bg-white dark:bg-[#090E14] border border-[#B7C8DA] dark:border-[#2E4866] px-2.5 py-1.5">
      <span className="text-[11px] font-bold text-[#4C5F73] dark:text-[#93ADC7] shrink-0">Callback URL:</span>
      <code className="flex-1 text-[11px] font-mono text-[#004C99] dark:text-[#7CC4FA] truncate">{callbackUrl}</code>
      <button
        type="button"
        onClick={() => void copyText(callbackUrl, setCopiedUri)}
        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold shrink-0 ${BTN_SILVER}`}
      >
        {copiedUri ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
        {copiedUri ? 'Copied' : 'Copy'}
      </button>
    </div>
  );

  return (
    <div className={MODAL_WRAP} onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto bg-white dark:bg-[#0F1722] border border-[#6D9BC7] dark:border-[#345982] rounded-t-lg sm:rounded-sm shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mal-sync-title"
      >
        <div className={`${MODAL_HEADER} px-4 py-3 flex items-center justify-between gap-4 sticky top-0 z-10`}>
          <div>
            <h2 id="mal-sync-title" className="text-base font-bold text-white drop-shadow-xs">
              MyAnimeList Sync
            </h2>
            <p className="text-[11px] text-[#DCE9F5] mt-0.5">
              Connect via OAuth for live two-way sync, or import via username or XML.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close MyAnimeList modal"
            className={`p-1.5 ${TAP_ICON_BTN} ${BTN_SILVER}`}
          >
            <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 mhc-safe-bottom bg-white dark:bg-[#0F1722] text-[#1A2430] dark:text-[#E6EEF6]">
          <div className={`${TAB_BAR_CLS} grid grid-cols-3`}>
            {MODAL_TABS.map((item) => (
              <button key={item.id} type="button" onClick={() => setTab(item.id)} className={folderTabCls(tab === item.id)}>
                {item.label}
              </button>
            ))}
          </div>

          {tab === 'oauth' && (
            <div className="space-y-3">
              {malBackendUnavailable ? (
                <div className="bg-[#FFF7ED] dark:bg-amber-950/30 border border-[#FDBA74] dark:border-amber-700/60 p-4 space-y-2.5 text-xs text-[#9A3412] dark:text-amber-200 leading-relaxed">
                  <p className="font-bold">Backend server routes are not active on this host.</p>
                  <p>
                    Two-Way MAL OAuth requires running <code className="font-mono font-bold">server.ts</code> as a Node Web Service.
                  </p>
                  <button
                    type="button"
                    onClick={() => void onRefreshStatus(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-white dark:bg-[#192330] border border-[#D97706]/50 text-[#9A3412] dark:text-amber-300 rounded-xs"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry Server Check
                  </button>
                </div>
              ) : malStatus.connected ? (
                <div className="bg-[#EEF7F0] dark:bg-[#11241B] border border-[#6EB884] dark:border-[#2F754B] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-[#14532D] dark:text-emerald-300">
                        Connected as @{malStatus.username || linkedUsername || 'MyAnimeList user'}
                      </p>
                      <p className="text-xs text-[#276749] dark:text-emerald-200/80 mt-0.5">
                        {mangaEnabled
                          ? 'Anime & Manga updates, scores, status changes, and removals sync automatically in both directions.'
                          : 'Anime updates, scores, status changes, and removals sync automatically in both directions.'}
                      </p>
                    </div>
                    {lastSyncedAt && (
                      <span className="text-[11px] font-mono text-[#276749] dark:text-emerald-300/80 shrink-0">
                        Synced {new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void onDisconnectOAuth()}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold text-[#991B1B] dark:text-rose-300 bg-white dark:bg-[#192330] border border-[#DC2626]/40 rounded-xs`}
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      Disconnect
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        setError(null);
                        setResultMsg(null);
                        const res = await onReconcileNow();
                        if (res) {
                          setResultMsg(
                            mangaEnabled
                              ? `Two-way sync complete: Anime (${res.pulled} pulled, ${res.pushed} pushed) · Manga (${res.mangaPulled ?? 0} pulled, ${res.mangaPushed ?? 0} pushed).`
                              : `Two-way sync complete: ${res.pulled} pulled, ${res.pushed} pushed.`
                          );
                        }
                      }}
                      disabled={malSyncing}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 ${TAP_BTN} text-xs font-bold disabled:opacity-50 ${BTN_GOLD}`}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${malSyncing ? 'animate-spin' : ''}`} />
                      {malSyncing ? 'Syncing...' : 'Sync Both Ways Now'}
                    </button>
                  </div>
                </div>
              ) : malStatus.configured ? (
                <div className="space-y-3">
                  <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9EB6CE] dark:border-[#2E4866] p-4 space-y-3">
                    <p className="text-xs text-[#24374A] dark:text-[#C7DAEE] leading-relaxed">
                      Authorize MHC with your MyAnimeList account to enable automatic two-way sync.
                    </p>
                    {callbackBox}
                    {hasMismatch && (
                      <div className="bg-[#FFF7ED] dark:bg-amber-950/30 border border-[#FDBA74] dark:border-amber-700/60 p-3 space-y-1.5 text-[11px] text-[#9A3412] dark:text-amber-200 leading-relaxed">
                        <p className="font-bold">Your MyAnimeList app is currently pointing to a different Redirect URL.</p>
                        <p>
                          Copy the Callback URL above, set it as your <strong>App Redirect URL</strong> at{' '}
                          <a
                            href="https://myanimelist.net/apiconfig"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 underline font-bold"
                          >
                            myanimelist.net/apiconfig
                            <ExternalLink className="w-3 h-3" />
                          </a>
                          , click Save, and then click Re-check or Connect below.
                        </p>
                        <button
                          type="button"
                          onClick={() => void onRefreshStatus(true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-white dark:bg-[#192330] border border-[#D97706]/50 rounded-xs"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Re-check MAL App URL
                        </button>
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row gap-2">
                      <button
                        type="button"
                        onClick={() => void onConnectOAuth('popup')}
                        disabled={malConnecting}
                        className={`flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 ${TAP_BTN} text-xs font-bold shadow-xs disabled:opacity-60 ${BTN_GOLD}`}
                      >
                        {malConnecting ? 'Waiting for MyAnimeList...' : 'Connect MyAnimeList Account'}
                      </button>
                      {malConnecting && onCancelConnect && (
                        <button
                          type="button"
                          onClick={onCancelConnect}
                          className={`px-3 py-2.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap ${BTN_SILVER}`}
                        >
                          Cancel
                        </button>
                      )}
                      {!inIframe && !malConnecting && (
                        <button
                          type="button"
                          onClick={() => void onConnectOAuth('redirect')}
                          className={`px-3 py-2.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap ${BTN_SILVER}`}
                        >
                          Same-Tab Login
                        </button>
                      )}
                    </div>

                    {malPendingAuthUrl && (
                      <div className="pt-1 flex items-center justify-between gap-2 text-[11px] text-[#355A82] dark:text-[#93ADC7]">
                        <a
                          href={malPendingAuthUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 underline font-bold text-[#004C99] dark:text-[#7CC4FA]"
                        >
                          Open MAL authorize page manually
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <button
                          type="button"
                          onClick={async () => {
                            const url = malPendingAuthUrl || (await onGenerateManualAuthLink());
                            if (url) await copyText(url, setCopiedAuthLink);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs"
                        >
                          {copiedAuthLink ? 'Link Copied' : 'Copy Login Link'}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="border border-[#B7C8DA] dark:border-[#2E4866] bg-[#F8FAFD] dark:bg-[#101824]">
                    <button
                      type="button"
                      onClick={() => setShowManual((v) => !v)}
                      className="w-full px-3.5 py-2 flex items-center justify-between text-xs font-bold text-[#244363] dark:text-[#B4CCE4] hover:bg-[#EDF3F9] dark:hover:bg-[#162233]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5" />
                        Manual Connect (Paste Callback URL or Token)
                      </span>
                      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showManual ? 'rotate-180' : ''}`} />
                    </button>

                    {showManual && (
                      <div className="p-3.5 pt-2 border-t border-[#D2DFEC] dark:border-[#243B54] space-y-3.5 text-xs">
                        {hasMismatch && (
                          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#EEF4FA] dark:bg-[#162233] border border-[#B7C8DA] dark:border-[#2E4866] p-2.5 text-[11px]">
                            <span className="text-[#24374A] dark:text-[#C7DAEE]">
                              Keeping Render URL on MAL? Open MAL with your saved URL, click Allow, then paste the redirected{' '}
                              <code className="font-mono">?code=...</code> URL below:
                            </span>
                            <button
                              type="button"
                              onClick={() => void onConnectOAuth('popup', { omitRedirectUri: true })}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold ${BTN_GOLD}`}
                            >
                              Open with saved URL
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          </div>
                        )}

                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (manualCodeInput.trim()) {
                              void runManualAction(() => onCompleteManualOAuth(manualCodeInput), () => setManualCodeInput(''));
                            }
                          }}
                          className="space-y-1.5"
                        >
                          <label htmlFor="mal-manual-code" className="block font-bold text-[#355A82] dark:text-[#93ADC7]">
                            1. Paste Connection Code or Callback URL
                          </label>
                          <div className="flex gap-2">
                            <input
                              id="mal-manual-code"
                              type="text"
                              value={manualCodeInput}
                              onChange={(e) => setManualCodeInput(e.target.value)}
                              placeholder="Paste connection code or ?code=... URL"
                              className={`flex-1 min-w-0 px-2.5 py-1.5 text-xs ${INPUT_CLS}`}
                            />
                            <button
                              type="submit"
                              disabled={manualBusy || !manualCodeInput.trim()}
                              className={`px-3 py-1.5 text-xs font-bold disabled:opacity-50 shrink-0 ${BTN_GOLD}`}
                            >
                              {manualBusy ? 'Connecting...' : 'Connect'}
                            </button>
                          </div>
                        </form>

                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (accessTokenInput.trim()) {
                              void runManualAction(
                                () => onConnectWithAccessToken(accessTokenInput),
                                () => setAccessTokenInput('')
                              );
                            }
                          }}
                          className="space-y-1.5 pt-2 border-t border-[#E2ECF5] dark:border-[#1E3147]"
                        >
                          <label htmlFor="mal-access-token" className="block font-bold text-[#355A82] dark:text-[#93ADC7]">
                            2. Or Connect with a MAL OAuth Access Token
                          </label>
                          <div className="flex gap-2">
                            <input
                              id="mal-access-token"
                              type="password"
                              value={accessTokenInput}
                              onChange={(e) => setAccessTokenInput(e.target.value)}
                              placeholder="Paste your MAL Bearer access token..."
                              className={`flex-1 min-w-0 px-2.5 py-1.5 text-xs ${INPUT_CLS}`}
                            />
                            <button
                              type="submit"
                              disabled={manualBusy || !accessTokenInput.trim()}
                              className={`px-3 py-1.5 text-xs font-bold disabled:opacity-50 shrink-0 ${BTN_SILVER}`}
                            >
                              {manualBusy ? 'Verifying...' : 'Verify & Link'}
                            </button>
                          </div>
                        </form>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9EB6CE] dark:border-[#2E4866] p-4 space-y-3 text-xs text-[#24374A] dark:text-[#C7DAEE] leading-relaxed">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-[#1E4770] dark:text-[#E6EEF6]">One-time MyAnimeList API App Setup</p>
                      <span className="text-[11px] font-mono text-[#B45309] dark:text-amber-400">
                        MAL_CLIENT_ID not detected yet
                      </span>
                    </div>
                    <p>
                      1. Create a client at{' '}
                      <a
                        href="https://myanimelist.net/apiconfig"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#004C99] dark:text-[#7CC4FA] underline font-bold"
                      >
                        myanimelist.net/apiconfig
                        <ExternalLink className="w-3 h-3" />
                      </a>{' '}
                      (App Type: <strong>web</strong>).
                    </p>
                    <div>
                      <p className="mb-1.5">2. Add this App Redirect URL in your MAL app settings:</p>
                      {callbackBox}
                    </div>
                    <p>
                      3. Save <code className="font-mono font-bold">MAL_CLIENT_ID</code> and{' '}
                      <code className="font-mono font-bold">MAL_CLIENT_SECRET</code> in your environment secrets, then click Check Server Secrets below.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        setBusy(true);
                        await onRefreshStatus(true);
                        setBusy(false);
                      }}
                      disabled={busy}
                      className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                      Check Server Secrets
                    </button>
                    <button
                      type="button"
                      disabled
                      className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-bold bg-[#E5E7EB] dark:bg-[#1E293B] border border-[#CBD5E1] dark:border-[#334155] text-[#64748B] rounded-xs cursor-not-allowed"
                    >
                      Connect MyAnimeList Account
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab !== 'oauth' && (
            <div>
              <label className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5">
                Conflict handling
              </label>
              <div className="grid grid-cols-2 gap-2">
                {([
                  { id: 'merge', title: 'Merge progress', desc: 'Keep highest watched ep & notes' },
                  { id: 'overwrite', title: 'Overwrite from MAL', desc: 'Match MAL status & scores' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSyncMode(opt.id)}
                    className={`px-3 py-2 text-xs text-left border transition-colors ${
                      syncMode === opt.id
                        ? 'bg-[#EEF4FA] dark:bg-[#17283D] border-[#4982B8] text-[#111111] dark:text-white'
                        : 'bg-white dark:bg-[#090E14] border-[#C2D2E2] dark:border-[#2E4866] text-[#4C5F73] dark:text-[#93ADC7]'
                    }`}
                  >
                    <span className="font-bold block">{opt.title}</span>
                    <span className="text-[11px]">{opt.desc}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'username' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!usernameInput.trim()) return;
                void runImportAction(async () => {
                  let resolvedName = usernameInput.trim();
                  let animeCount = 0;
                  let mangaCount = 0;

                  const effectiveScope = mangaEnabled ? publicScope : 'anime';
                  if (effectiveScope === 'anime' || effectiveScope === 'both') {
                    const animeData = await fetchMalUserList(usernameInput);
                    animeCount = await onImportEntries(animeData.entries, syncMode);
                    if (animeData.username) resolvedName = animeData.username;
                  }
                  if (mangaEnabled && (effectiveScope === 'manga' || effectiveScope === 'both') && onImportMangaEntries) {
                    const mangaData = await fetchMalMangaUserList(usernameInput);
                    mangaCount = await onImportMangaEntries(mangaData.entries, syncMode);
                    if (mangaData.username) resolvedName = mangaData.username;
                  }
                  if (resolvedName) await onSaveUsername(resolvedName);
                  return mangaEnabled
                    ? `Imported ${animeCount} anime and ${mangaCount} manga titles from @${resolvedName}.`
                    : `Imported ${animeCount} anime titles from @${resolvedName}.`;
                }, 'Failed to sync MyAnimeList.');
              }}
              className="space-y-4"
            >
              <div>
                {mangaEnabled && (
                  <>
                    <label className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5">
                      Lists to import
                    </label>
                    <div className="grid grid-cols-3 gap-2 mb-3">
                      {(
                        [
                          { id: 'both', label: 'Anime + Manga' },
                          { id: 'anime', label: 'Anime Only' },
                          { id: 'manga', label: 'Manga Only' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPublicScope(opt.id)}
                          className={`px-2.5 py-1.5 text-xs font-bold border transition-colors ${
                            publicScope === opt.id
                              ? 'bg-[#EEF4FA] dark:bg-[#17283D] border-[#4982B8] text-[#111111] dark:text-white'
                              : 'bg-white dark:bg-[#090E14] border-[#C2D2E2] dark:border-[#2E4866] text-[#4C5F73] dark:text-[#93ADC7]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                <label htmlFor="mal-username-input" className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5">
                  MyAnimeList username or profile URL
                </label>
                <input
                  id="mal-username-input"
                  type="text"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  placeholder="e.g. TrainRat or myanimelist.net/profile/..."
                  className={`w-full px-3 py-2 text-xs ${INPUT_CLS}`}
                />
                <p className="mt-1.5 text-[11px] text-[#4C5F73] dark:text-[#93ADC7]">
                  Pulls public MAL lists into MHC (read-only; use Two-Way OAuth to write updates back).
                </p>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy || !usernameInput.trim()}
                  className={`inline-flex items-center gap-2 px-4 py-2 ${TAP_BTN} text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0 ${BTN_GOLD}`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  {busy ? 'Importing...' : 'Import Public List'}
                </button>
              </div>
            </form>
          )}

          {tab === 'xml' && (
            <div className="space-y-4">
              <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9EB6CE] dark:border-[#2E4866] p-4 space-y-2 text-xs text-[#24374A] dark:text-[#C7DAEE] leading-relaxed">
                <p>
                  1. Open the{' '}
                  <a
                    href="https://myanimelist.net/panel.php?go=export"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#004C99] dark:text-[#7CC4FA] underline font-bold"
                  >
                    MyAnimeList Export page
                    <ExternalLink className="w-3 h-3" />
                  </a>{' '}
                  {mangaEnabled ? 'and export your Anime List or Manga List.' : 'and export your Anime List.'}
                </p>
                <p>
                  {mangaEnabled
                    ? '2. Unzip the `.xml.gz` archive and choose the `.xml` file below (auto-detects anime or manga XML).'
                    : '2. Unzip the `.xml.gz` archive and choose the `.xml` file below.'}
                </p>
              </div>

              <input
                ref={xmlInputRef}
                type="file"
                accept=".xml,text/xml,application/xml"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  void runImportAction(async () => {
                    const xmlText = await file.text();
                    const hasManga = /<manga>/i.test(xmlText) && /<manga_mangadb_id>/i.test(xmlText);
                    const hasAnime = /<anime>/i.test(xmlText) && /<series_animedb_id>/i.test(xmlText);
                    if (hasManga && !hasAnime && onImportMangaEntries) {
                      const data = await parseAndResolveMalMangaXml(xmlText);
                      const count = await onImportMangaEntries(data.entries, syncMode);
                      return `Imported ${count} of ${data.totalMalCount} manga titles from your MyAnimeList XML export.`;
                    }
                    const data = await parseAndResolveMalXml(xmlText);
                    const count = await onImportEntries(data.entries, syncMode);
                    return `Imported ${count} of ${data.totalMalCount} anime titles from your MyAnimeList XML export.`;
                  }, 'Failed to import MAL XML.');
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => xmlInputRef.current?.click()}
                disabled={busy}
                className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 ${TAP_BTN} text-xs font-bold disabled:opacity-50 ${BTN_GOLD}`}
              >
                <Upload className="w-3.5 h-3.5" />
                {busy ? 'Resolving titles...' : 'Choose MyAnimeList .xml File'}
              </button>
            </div>
          )}

          {displayedError && (
            <div className="bg-[#FEF2F2] dark:bg-rose-950/40 border border-[#FCA5A5] dark:border-rose-700/60 p-3 text-xs text-[#991B1B] dark:text-rose-300">
              {displayedError}
            </div>
          )}

          {resultMsg && (
            <div className="bg-[#EEF7F0] dark:bg-emerald-950/40 border border-[#6EB884] dark:border-emerald-700/60 p-3 text-xs text-[#14532D] dark:text-emerald-300">
              {resultMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
