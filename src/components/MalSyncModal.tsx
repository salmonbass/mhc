import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, RefreshCw, Unlink, Upload, X } from 'lucide-react';
import type { MalOAuthStatus } from '../hooks/useMalSync';
import { fetchMalUserList, parseAndResolveMalXml } from '../lib/anilist';
import type { WatchlistEntry } from '../types/anime';

interface MalSyncModalProps {
  open: boolean;
  linkedUsername: string;
  malStatus: MalOAuthStatus;
  malBackendUnavailable: boolean;
  malConnecting: boolean;
  malSyncing: boolean;
  lastSyncedAt: number | null;
  malSyncError: string | null;
  onClose: () => void;
  onRefreshStatus: () => Promise<void>;
  onConnectOAuth: (sameTabRedirect?: boolean) => Promise<void>;
  onDisconnectOAuth: () => Promise<void>;
  onReconcileNow: () => Promise<{ pulled: number; pushed: number } | null>;
  onImportEntries: (
    items: Array<Partial<WatchlistEntry> & { anilistId: number }>,
    mode: 'merge' | 'overwrite'
  ) => Promise<number>;
  onSaveUsername: (username: string) => Promise<void>;
}

export function MalSyncModal({
  open,
  linkedUsername,
  malStatus,
  malBackendUnavailable,
  malConnecting,
  malSyncing,
  lastSyncedAt,
  malSyncError,
  onClose,
  onRefreshStatus,
  onConnectOAuth,
  onDisconnectOAuth,
  onReconcileNow,
  onImportEntries,
  onSaveUsername,
}: MalSyncModalProps) {
  const [tab, setTab] = useState<'oauth' | 'username' | 'xml'>('oauth');
  const [usernameInput, setUsernameInput] = useState(linkedUsername);
  const [syncMode, setSyncMode] = useState<'merge' | 'overwrite'>('merge');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const xmlInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setUsernameInput(linkedUsername);
      setError(null);
      setResultMsg(null);
      void onRefreshStatus();
    }
  }, [linkedUsername, onRefreshStatus, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  if (!open) return null;

  const callbackUrl =
    malStatus.redirectUri || `${window.location.origin}/auth/mal/callback`;

  const handleCopyCallback = async () => {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleTwoWaySync = async () => {
    setError(null);
    setResultMsg(null);
    const res = await onReconcileNow();
    if (res) {
      setResultMsg(
        `Two-way sync complete: ${res.pulled} updated from MyAnimeList, ${res.pushed} pushed to MyAnimeList.`
      );
    }
  };

  const handleUsernameSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usernameInput.trim()) return;
    setBusy(true);
    setError(null);
    setResultMsg(null);
    try {
      const data = await fetchMalUserList(usernameInput);
      const count = await onImportEntries(data.entries, syncMode);
      if (data.username) {
        await onSaveUsername(data.username);
      }
      setResultMsg(
        `Imported ${count} of ${data.totalMalCount} MyAnimeList titles from @${data.username || usernameInput}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync MyAnimeList.');
    } finally {
      setBusy(false);
    }
  };

  const handleXmlUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError(null);
    setResultMsg(null);
    try {
      const text = await file.text();
      const data = await parseAndResolveMalXml(text);
      const count = await onImportEntries(data.entries, syncMode);
      setResultMsg(
        `Imported ${count} of ${data.totalMalCount} titles from your MyAnimeList XML export.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import MAL XML.');
    } finally {
      setBusy(false);
    }
  };

  const displayedError = error || malSyncError;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-[#0F1722] border border-[#6D9BC7] dark:border-[#345982] rounded-sm overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mal-sync-title"
      >
        <div className="bg-[linear-gradient(180deg,#70A3D1_0%,#4982B8_100%)] dark:bg-[linear-gradient(180deg,#2C5582_0%,#1A3657_100%)] px-4 py-3 flex items-center justify-between gap-4 border-b border-[#3D6E9E] dark:border-[#2A496B] text-white">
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
            className="p-1.5 bg-[linear-gradient(180deg,#FFFFFF_0%,#DCE5EF_100%)] dark:bg-[linear-gradient(180deg,#2A3B52_0%,#1A2738_100%)] border border-[#5B7C9E] dark:border-[#3E5878] text-[#1A2430] dark:text-[#E6EEF6] rounded-xs hover:brightness-105"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-5 space-y-4 bg-white dark:bg-[#0F1722] text-[#1A2430] dark:text-[#E6EEF6]">
          {/* Folder Tabs */}
          <div className="grid grid-cols-3 gap-1 border-b border-[#B7C8DA] dark:border-[#2E4866] bg-[#F4F8FC] dark:bg-[#131E2C] px-1 pt-1">
            {([
              { id: 'oauth', label: 'Two-Way OAuth' },
              { id: 'username', label: 'Public Import' },
              { id: 'xml', label: 'XML Export' },
            ] as const).map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`py-2 text-xs font-bold border-t border-x rounded-t-xs transition-colors ${
                    active
                      ? 'bg-white dark:bg-[#0F1722] border-[#8EA8C3] dark:border-[#3A5A7D] text-[#111111] dark:text-white -mb-[1px]'
                      : 'bg-[linear-gradient(180deg,#FFFFFF_0%,#E6EEF6_100%)] dark:bg-[linear-gradient(180deg,#223247_0%,#182433_100%)] border-[#B8C9DA] dark:border-[#2B435F] text-[#355A82] dark:text-[#93ADC7]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {tab === 'oauth' && (
            <div className="space-y-4">
              {malBackendUnavailable ? (
                <div className="bg-[#FFF7ED] dark:bg-amber-950/30 border border-[#FDBA74] dark:border-amber-700/60 p-4 space-y-2.5 text-xs text-[#9A3412] dark:text-amber-200 leading-relaxed">
                  <p className="font-bold">
                    Backend server routes are not active on this host.
                  </p>
                  <p>
                    Two-Way MAL OAuth requires the Node server (<code className="font-mono font-bold">server.ts</code>).
                    If deploying on Render, use a <strong className="font-semibold">Web Service</strong> (not a Static Site)
                    with Build Command <code className="font-mono font-bold">npm install && npm run build</code> and Start
                    Command <code className="font-mono font-bold">npm start</code>.
                  </p>
                  <button
                    type="button"
                    onClick={() => void onRefreshStatus()}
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
                        Episode updates, scores, status changes, and removals sync automatically in both directions.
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
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold text-[#991B1B] dark:text-rose-300 bg-white dark:bg-[#192330] border border-[#DC2626]/40 rounded-xs"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      Disconnect
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTwoWaySync()}
                      disabled={malSyncing}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] text-[#2F1D00] dark:text-[#1C0F00] rounded-xs hover:brightness-105 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${malSyncing ? 'animate-spin' : ''}`} />
                      {malSyncing ? 'Syncing...' : 'Sync Both Ways Now'}
                    </button>
                  </div>
                </div>
              ) : malStatus.configured ? (
                <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9EB6CE] dark:border-[#2E4866] p-4 space-y-3">
                  <p className="text-xs text-[#24374A] dark:text-[#C7DAEE] leading-relaxed">
                    Authorize MHC with your MyAnimeList account so any episode watched, score
                    changed, or status updated here or on MyAnimeList updates both lists automatically.
                  </p>
                  {malStatus.hasSecret === false && (
                    <p className="text-[11px] text-[#9A3412] dark:text-amber-300 bg-[#FFF7ED] dark:bg-amber-950/30 border border-[#FDBA74] dark:border-amber-700/50 px-2.5 py-1.5">
                      Note: <code className="font-mono font-bold">MAL_CLIENT_SECRET</code> is not set. If your MAL app type is <strong className="font-semibold">web</strong>, token exchange requires saving <code className="font-mono font-bold">MAL_CLIENT_SECRET</code> in server secrets.
                    </p>
                  )}
                  <div className="flex items-center gap-2 bg-white dark:bg-[#090E14] border border-[#B7C8DA] dark:border-[#2E4866] px-2.5 py-1.5">
                    <span className="text-[11px] font-bold text-[#4C5F73] dark:text-[#93ADC7] shrink-0">
                      Callback URL:
                    </span>
                    <code className="flex-1 text-[11px] font-mono text-[#004C99] dark:text-[#7CC4FA] truncate">
                      {callbackUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyCallback()}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs shrink-0"
                    >
                      {copiedUri ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      {copiedUri ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={() => void onConnectOAuth(false)}
                      disabled={malConnecting}
                      className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] text-[#2F1D00] dark:text-[#1C0F00] rounded-xs hover:brightness-105 shadow-xs disabled:opacity-60"
                    >
                      {malConnecting ? 'Opening MyAnimeList...' : 'Connect MyAnimeList Account'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onConnectOAuth(true)}
                      disabled={malConnecting}
                      title="Use if popup login is blocked on your browser or phone"
                      className="px-3 py-2.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs hover:brightness-105 whitespace-nowrap disabled:opacity-60"
                    >
                      Same-Tab Login
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9EB6CE] dark:border-[#2E4866] p-4 space-y-3 text-xs text-[#24374A] dark:text-[#C7DAEE] leading-relaxed">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-[#1E4770] dark:text-[#E6EEF6]">
                        One-time MyAnimeList API App Setup
                      </p>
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
                      <div className="flex items-center gap-2 bg-white dark:bg-[#090E14] border border-[#8EA8C3] dark:border-[#35506E] px-2.5 py-2">
                        <code className="flex-1 text-[11px] font-mono text-[#004C99] dark:text-[#7CC4FA] truncate">
                          {callbackUrl}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopyCallback()}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs shrink-0"
                        >
                          {copiedUri ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedUri ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                    <p>
                      3. Save <code className="font-mono font-bold">MAL_CLIENT_ID</code> and{' '}
                      <code className="font-mono font-bold">MAL_CLIENT_SECRET</code> in your
                      environment secrets, then click Check Server Secrets below.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        setBusy(true);
                        await onRefreshStatus();
                        setBusy(false);
                      }}
                      disabled={busy}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs whitespace-nowrap shrink-0"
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
                <button
                  type="button"
                  onClick={() => setSyncMode('merge')}
                  className={`px-3 py-2 text-xs text-left border transition-colors ${
                    syncMode === 'merge'
                      ? 'bg-[#EEF4FA] dark:bg-[#17283D] border-[#4982B8] text-[#111111] dark:text-white'
                      : 'bg-white dark:bg-[#090E14] border-[#C2D2E2] dark:border-[#2E4866] text-[#4C5F73] dark:text-[#93ADC7]'
                  }`}
                >
                  <span className="font-bold block">Merge progress</span>
                  <span className="text-[11px]">Keep highest watched ep &amp; notes</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSyncMode('overwrite')}
                  className={`px-3 py-2 text-xs text-left border transition-colors ${
                    syncMode === 'overwrite'
                      ? 'bg-[#EEF4FA] dark:bg-[#17283D] border-[#4982B8] text-[#111111] dark:text-white'
                      : 'bg-white dark:bg-[#090E14] border-[#C2D2E2] dark:border-[#2E4866] text-[#4C5F73] dark:text-[#93ADC7]'
                  }`}
                >
                  <span className="font-bold block">Overwrite from MAL</span>
                  <span className="text-[11px]">Match MAL status &amp; scores</span>
                </button>
              </div>
            </div>
          )}

          {tab === 'username' && (
            <form onSubmit={handleUsernameSync} className="space-y-4">
              <div>
                <label
                  htmlFor="mal-username-input"
                  className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5"
                >
                  MyAnimeList username or profile URL
                </label>
                <input
                  id="mal-username-input"
                  type="text"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  placeholder="e.g. TrainRat or myanimelist.net/profile/..."
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] placeholder:text-[#6E849C] focus:outline-none"
                />
                <p className="mt-1.5 text-[11px] text-[#4C5F73] dark:text-[#93ADC7]">
                  Pulls public MAL lists into MHC (read-only; use Two-Way OAuth to write updates back).
                </p>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy || !usernameInput.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] text-[#2F1D00] dark:text-[#1C0F00] rounded-xs hover:brightness-105 disabled:opacity-50 whitespace-nowrap shrink-0"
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
                  and export your Anime List.
                </p>
                <p>2. Unzip the `.xml.gz` archive and choose the `.xml` file below.</p>
              </div>

              <input
                ref={xmlInputRef}
                type="file"
                accept=".xml,text/xml,application/xml"
                onChange={(e) => void handleXmlUpload(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => xmlInputRef.current?.click()}
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] text-[#2F1D00] dark:text-[#1C0F00] rounded-xs hover:brightness-105 disabled:opacity-50"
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
