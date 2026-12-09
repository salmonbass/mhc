import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAnimeById } from '../lib/anilist';
import { resolveMangaMalId } from '../lib/mangaApi';
import type { WatchStatus, WatchlistEntry } from '../types/anime';
import type { MangaEntry, MangaReadStatus } from '../types/manga';

const MAL_SESSION_STORAGE_KEY = 'mhc_mal_session_v1';
const MAL_OAUTH_STORAGE_EVENT_KEY = 'mhc_mal_oauth_result_v1';

export interface MalOAuthStatus {
  configured: boolean;
  hasSecret?: boolean;
  connected: boolean;
  username: string;
  redirectUri: string;
  redirectUriRegistered?: boolean | null;
}

interface MalMeEntry {
  anilistId: number;
  malId: number;
  title: string;
  titleRomaji: string;
  coverImage: string;
  bannerImage: string;
  format: string;
  releaseStatus: string;
  watchStatus: WatchStatus;
  currentEpisode: number;
  totalEpisodes: number;
  rating: number;
  preferredLang: 'sub' | 'dub';
  notes: string;
  genres: string[];
  nextAiringEpisode: number;
  nextAiringAt: number;
  malUpdatedAtMs: number;
}

interface MalMeMangaEntry {
  mangaKey: string;
  anilistId: number;
  malId: number;
  sourceId: string;
  sourceMangaId: string;
  sourceUrl: string;
  title: string;
  titleRomaji: string;
  coverImage: string;
  bannerImage: string;
  format: string;
  releaseStatus: string;
  readStatus: MangaReadStatus;
  currentChapter: number;
  totalChapters: number;
  rating: number;
  notes: string;
  genres: string[];
  malUpdatedAtMs: number;
}

interface OAuthCallbackPayload {
  type?: string;
  username?: string;
  sessionToken?: string;
  error?: string;
}

interface UseMalSyncOptions {
  entries: WatchlistEntry[];
  entryMap: Map<number, WatchlistEntry>;
  mangaEntries?: MangaEntry[];
  mangaByMalMap?: Map<number, MangaEntry>;
  mangaByAnilistMap?: Map<number, MangaEntry>;
  readyForSync?: boolean;
  onImportEntries: (items: Array<Partial<WatchlistEntry> & { anilistId: number }>, mode: 'merge' | 'overwrite') => Promise<number>;
  onImportMangaEntries?: (items: Array<Partial<MangaEntry> & { mangaKey: string }>, mode: 'merge' | 'overwrite') => Promise<number>;
  onSaveUsername: (username: string) => Promise<void>;
}

const readStoredToken = (): string | null => {
  try {
    const val = window.localStorage.getItem(MAL_SESSION_STORAGE_KEY);
    return val?.trim() || null;
  } catch {
    return null;
  }
};

const writeStoredToken = (token: string | null) => {
  try {
    if (token?.trim()) window.localStorage.setItem(MAL_SESSION_STORAGE_KEY, token.trim());
    else window.localStorage.removeItem(MAL_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
};

export function isEmbeddedInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function useMalSync({
  entries,
  entryMap,
  mangaEntries = [],
  mangaByMalMap,
  mangaByAnilistMap,
  readyForSync = true,
  onImportEntries,
  onImportMangaEntries,
  onSaveUsername,
}: UseMalSyncOptions) {
  const [status, setStatus] = useState<MalOAuthStatus>({
    configured: false,
    hasSecret: false,
    connected: false,
    username: '',
    redirectUri: '',
    redirectUriRegistered: null,
  });
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [backendUnavailable, setBackendUnavailable] = useState(false);
  const [redirectUriMismatch, setRedirectUriMismatch] = useState(false);
  const [oauthRedirectEvent, setOauthRedirectEvent] = useState<'connected' | 'error' | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [pendingAuthUrl, setPendingAuthUrl] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const sessionTokenRef = useRef<string | null>(readStoredToken());
  const lastAutoSyncRef = useRef<number>(0);
  const popupWatchTimerRef = useRef<number | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const reconcileInFlightRef = useRef<
    Promise<{ pulled: number; pushed: number; mangaPulled: number; mangaPushed: number } | null> | null
  >(null);

  const stopAuthWatchers = useCallback(() => {
    if (popupWatchTimerRef.current !== null) window.clearInterval(popupWatchTimerRef.current);
    if (pollTimerRef.current !== null) window.clearInterval(pollTimerRef.current);
    popupWatchTimerRef.current = null;
    pollTimerRef.current = null;
  }, []);

  const setSessionToken = useCallback((token: string | null) => {
    const clean = token?.trim() || null;
    sessionTokenRef.current = clean;
    writeStoredToken(clean);
  }, []);

  const authHeaders = useCallback((): Record<string, string> => {
    const latest = readStoredToken();
    if (latest && latest !== sessionTokenRef.current) sessionTokenRef.current = latest;
    return {
      'X-Requested-With': 'MHC',
      ...(sessionTokenRef.current ? { Authorization: `Bearer ${sessionTokenRef.current}` } : {}),
    };
  }, []);

  const malJsonRequest = useCallback(
    async <T extends { refreshedToken?: string; error?: string; code?: string }>(
      url: string,
      init?: RequestInit
    ): Promise<{ ok: boolean; status: number; data: T | null; nonJson?: boolean }> => {
      const res = await fetch(url, {
        ...init,
        credentials: 'include',
        headers: {
          ...((init?.headers as Record<string, string>) || {}),
          ...authHeaders(),
        },
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        setBackendUnavailable(true);
        return { ok: false, status: res.status, data: null, nonJson: true };
      }
      setBackendUnavailable(false);
      const data = (await res.json().catch(() => null)) as T | null;
      if (res.status === 401) {
        setSessionToken(null);
        setStatus((s) => ({ ...s, connected: false, username: '' }));
      } else if (data?.refreshedToken) {
        setSessionToken(data.refreshedToken);
      }
      return { ok: res.ok, status: res.status, data };
    },
    [authHeaders, setSessionToken]
  );

  const refreshStatus = useCallback(
    async (fresh = false): Promise<MalOAuthStatus | null> => {
      try {
        const res = await malJsonRequest<MalOAuthStatus & { refreshedToken?: string; error?: string }>(
          `/api/mal/oauth/status${fresh ? '?fresh=1' : ''}`
        );
        if (!res.ok || !res.data) return null;
        if (!res.data.connected && sessionTokenRef.current) setSessionToken(null);
        setRedirectUriMismatch(res.data.redirectUriRegistered === false);
        setStatus(res.data);
        return res.data;
      } catch {
        setBackendUnavailable(true);
        return null;
      } finally {
        setStatusLoaded(true);
      }
    },
    [malJsonRequest, setSessionToken]
  );

  useEffect(() => () => stopAuthWatchers(), [stopAuthWatchers]);

  const applyOAuthPayload = useCallback(
    (payload: OAuthCallbackPayload) => {
      if (payload?.type === 'MAL_OAUTH_SUCCESS') {
        stopAuthWatchers();
        if (payload.sessionToken) setSessionToken(payload.sessionToken);
        setConnecting(false);
        setPendingAuthUrl(null);
        setRedirectUriMismatch(false);
        setSyncError(null);
        setStatus((prev) => ({
          ...prev,
          connected: true,
          username: payload.username || prev.username,
          redirectUriRegistered: true,
        }));
        if (payload.username) void onSaveUsername(payload.username);
      } else if (payload?.type === 'MAL_OAUTH_ERROR') {
        stopAuthWatchers();
        setConnecting(false);
        setSyncError(payload.error || 'MyAnimeList authorization failed.');
      }
    },
    [onSaveUsername, setSessionToken, stopAuthWatchers]
  );

  const consumeStoredOAuthResult = useCallback(() => {
    try {
      const raw = window.localStorage.getItem(MAL_OAUTH_STORAGE_EVENT_KEY);
      if (!raw) return false;
      window.localStorage.removeItem(MAL_OAUTH_STORAGE_EVENT_KEY);
      const parsed = JSON.parse(raw) as { ts?: number; payload?: OAuthCallbackPayload };
      if (parsed?.payload && (!parsed.ts || Date.now() - parsed.ts < 3 * 60 * 1000)) {
        applyOAuthPayload(parsed.payload);
        return true;
      }
    } catch {
      // Ignore storage errors
    }
    return false;
  }, [applyOAuthPayload]);

  const submitTokenEndpoint = useCallback(
    async (endpoint: string, body: Record<string, unknown>, fallbackErr: string): Promise<boolean> => {
      stopAuthWatchers();
      setSyncError(null);
      setConnecting(true);
      try {
        const res = await malJsonRequest<{ ok?: boolean; username?: string; sessionToken?: string; error?: string }>(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!res.ok || !res.data?.ok) {
          setSyncError(res.data?.error || fallbackErr);
          return false;
        }
        applyOAuthPayload({ type: 'MAL_OAUTH_SUCCESS', username: res.data.username, sessionToken: res.data.sessionToken });
        return true;
      } catch {
        setSyncError(fallbackErr);
        return false;
      } finally {
        setConnecting(false);
      }
    },
    [applyOAuthPayload, malJsonRequest, stopAuthWatchers]
  );

  useEffect(() => {
    let malErrorFromUrl: string | null = null;
    let rawOAuthCallbackUrl: string | null = null;
    try {
      const url = new URL(window.location.href);
      const malParam = url.searchParams.get('mal_oauth');
      const errParam = url.searchParams.get('mal_error');
      const codeParam = url.searchParams.get('code');
      const stateParam = url.searchParams.get('state');
      if (codeParam && stateParam) rawOAuthCallbackUrl = window.location.href;
      if (malParam === 'connected' || malParam === 'error') setOauthRedirectEvent(malParam);
      if (errParam) malErrorFromUrl = errParam;
      if (malParam || errParam || (codeParam && stateParam)) {
        ['code', 'state', 'mal_oauth', 'mal_error'].forEach((k) => url.searchParams.delete(k));
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore URL parse issues
    }

    if (!consumeStoredOAuthResult() && malErrorFromUrl) setSyncError(malErrorFromUrl);
    if (rawOAuthCallbackUrl) {
      setOauthRedirectEvent('connected');
      void submitTokenEndpoint('/api/mal/oauth/complete', { value: rawOAuthCallbackUrl }, 'Could not complete MyAnimeList login.').finally(() =>
        void refreshStatus()
      );
    } else {
      void refreshStatus();
    }
  }, [consumeStoredOAuthResult, refreshStatus, submitTokenEndpoint]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const o = event.origin;
      const allowed =
        o === window.location.origin ||
        /^https:\/\/[a-z0-9-]+\.(run\.app|onrender\.com)$/i.test(o) ||
        /^http:\/\/localhost(:\d+)?$/i.test(o);
      if (allowed) applyOAuthPayload(event.data as OAuthCallbackPayload);
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === MAL_OAUTH_STORAGE_EVENT_KEY && e.newValue) consumeStoredOAuthResult();
    };
    const handleFocus = () => {
      if (!consumeStoredOAuthResult() && connecting) void refreshStatus();
    };
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('mhc_mal_oauth');
        channel.onmessage = (e) => applyOAuthPayload(e.data as OAuthCallbackPayload);
      }
    } catch {
      channel = null;
    }
    window.addEventListener('message', handleMessage);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleFocus);
      channel?.close();
    };
  }, [applyOAuthPayload, connecting, consumeStoredOAuthResult, refreshStatus]);

  const pollOnce = useCallback(
    async (state: string): Promise<boolean> => {
      if (!state) return false;
      try {
        const res = await malJsonRequest<OAuthCallbackPayload & { ready?: boolean }>(`/api/mal/oauth/poll?state=${encodeURIComponent(state)}`);
        if (res.ok && res.data?.ready) {
          applyOAuthPayload(res.data);
          return true;
        }
      } catch {
        // Ignore transient poll errors
      }
      return false;
    },
    [applyOAuthPayload, malJsonRequest]
  );

  const startServerPolling = useCallback(
    (state: string) => {
      if (!state) return;
      if (pollTimerRef.current !== null) window.clearInterval(pollTimerRef.current);
      let polls = 0;
      pollTimerRef.current = window.setInterval(async () => {
        if (++polls > 150) {
          stopAuthWatchers();
          setConnecting(false);
          return;
        }
        await pollOnce(state);
      }, 1200);
    },
    [pollOnce, stopAuthWatchers]
  );

  const pushEntryToMal = useCallback(
    async (entry: WatchlistEntry): Promise<boolean> => {
      if (!status.connected) return false;
      let malId = entry.malId || 0;
      if (!malId) {
        malId = await fetchAnimeById(entry.anilistId).then((m) => m.idMal || 0).catch(() => 0);
      }
      if (!malId) return false;

      try {
        const res = await malJsonRequest<{ error?: string; refreshedToken?: string }>('/api/mal/status', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            malId,
            watchStatus: entry.watchStatus,
            currentEpisode: entry.currentEpisode,
            rating: entry.rating,
            notes: entry.notes,
          }),
        });
        if (res.status === 401) {
          setSyncError('MyAnimeList session expired. Reconnect to keep syncing.');
          return false;
        }
        if (!res.ok) {
          setSyncError(res.data?.error || 'Could not push update to MyAnimeList.');
          return false;
        }
        return true;
      } catch {
        setSyncError('Network error while pushing update to MyAnimeList.');
        return false;
      }
    },
    [malJsonRequest, status.connected]
  );

  const deleteEntryFromMal = useCallback(
    async (malId: number): Promise<boolean> => {
      if (!status.connected || !malId) return false;
      try {
        return (await malJsonRequest(`/api/mal/status/${malId}`, { method: 'DELETE' })).ok;
      } catch {
        return false;
      }
    },
    [malJsonRequest, status.connected]
  );

  const pushMangaEntryToMal = useCallback(
    async (entry: MangaEntry): Promise<boolean> => {
      if (!status.connected) return false;
      const resolved = await resolveMangaMalId(entry);
      const malId = resolved.malId;
      if (!malId) return false;

      try {
        const res = await malJsonRequest<{ error?: string; refreshedToken?: string }>('/api/mal/manga/status', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            malId,
            readStatus: entry.readStatus,
            currentChapter: Math.floor(entry.currentChapter),
            rating: entry.rating,
            notes: entry.notes,
          }),
        });
        if (res.status === 401) {
          setSyncError('MyAnimeList session expired. Reconnect to keep syncing.');
          return false;
        }
        if (!res.ok) {
          setSyncError(res.data?.error || 'Could not push manga update to MyAnimeList.');
          return false;
        }
        if (!entry.malId && onImportMangaEntries) {
          void onImportMangaEntries(
            [{ mangaKey: entry.mangaKey, malId, anilistId: entry.anilistId || resolved.anilistId || 0 }],
            'merge'
          );
        }
        return true;
      } catch {
        setSyncError('Network error while pushing manga update to MyAnimeList.');
        return false;
      }
    },
    [malJsonRequest, onImportMangaEntries, status.connected]
  );

  const deleteMangaFromMal = useCallback(
    async (malId: number): Promise<boolean> => {
      if (!status.connected || !malId) return false;
      try {
        return (await malJsonRequest(`/api/mal/manga/status/${malId}`, { method: 'DELETE' })).ok;
      } catch {
        return false;
      }
    },
    [malJsonRequest, status.connected]
  );

  const reconcileWithMal = useCallback(
    async (
      quiet = false
    ): Promise<{ pulled: number; pushed: number; mangaPulled: number; mangaPushed: number } | null> => {
      if (!status.connected) return null;
      if (reconcileInFlightRef.current) return reconcileInFlightRef.current;

      const task = (async () => {
        setSyncing(true);
        if (!quiet) setSyncError(null);
        try {
          const res = await malJsonRequest<{ username?: string; entries?: MalMeEntry[]; error?: string }>('/api/mal/me/list');
          if (res.status === 401) {
            if (!quiet) setSyncError('MyAnimeList session expired. Please reconnect.');
            return null;
          }
          if (!res.ok || !res.data) {
            if (!quiet) setSyncError(res.data?.error || 'Two-way sync failed.');
            return null;
          }
          if (res.data.username) await onSaveUsername(res.data.username);

          const malByAnilist = new Map<number, MalMeEntry>();
          const toPullToLocal: Array<Partial<WatchlistEntry> & { anilistId: number }> = [];
          const toPushToMal: WatchlistEntry[] = [];

          for (const malItem of res.data.entries || []) {
            malByAnilist.set(malItem.anilistId, malItem);
            const local = entryMap.get(malItem.anilistId);
            if (!local) {
              toPullToLocal.push(malItem);
              continue;
            }
            const normalizedEp =
              malItem.watchStatus === 'completed' && malItem.totalEpisodes > 0
                ? malItem.totalEpisodes
                : malItem.currentEpisode;
            const differs =
              local.watchStatus !== malItem.watchStatus ||
              local.currentEpisode !== normalizedEp ||
              local.rating !== malItem.rating ||
              (local.notes || '').trim() !== (malItem.notes || '').trim();
            if (!differs) continue;
            if (malItem.malUpdatedAtMs >= local.updatedAtMs - 5000) {
              toPullToLocal.push({ ...malItem, currentEpisode: normalizedEp, preferredLang: local.preferredLang });
            } else {
              toPushToMal.push({ ...local, malId: malItem.malId });
            }
          }

          for (const local of entries) {
            if (!malByAnilist.has(local.anilistId)) toPushToMal.push(local);
          }

          if (toPullToLocal.length > 0) await onImportEntries(toPullToLocal, 'overwrite');
          let pushedCount = 0;
          for (const entry of toPushToMal) {
            if (await pushEntryToMal(entry)) pushedCount += 1;
          }

          let mangaPulled = 0;
          let mangaPushed = 0;

          if (onImportMangaEntries) {
            const mangaRes = await malJsonRequest<{ entries?: MalMeMangaEntry[]; error?: string }>('/api/mal/me/mangalist');
            if (mangaRes.ok && mangaRes.data) {
              const seenMalMangaIds = new Set<number>();
              const seenAnilistMangaIds = new Set<number>();
              const mangaToPull: Array<Partial<MangaEntry> & { mangaKey: string }> = [];
              const mangaToPush: MangaEntry[] = [];

              for (const malItem of mangaRes.data.entries || []) {
                seenMalMangaIds.add(malItem.malId);
                if (malItem.anilistId > 0) seenAnilistMangaIds.add(malItem.anilistId);
                const local =
                  mangaByMalMap?.get(malItem.malId) ||
                  (malItem.anilistId > 0 ? mangaByAnilistMap?.get(malItem.anilistId) : undefined);

                if (!local) {
                  mangaToPull.push(malItem);
                  continue;
                }

                const normalizedCh =
                  malItem.readStatus === 'completed' && malItem.totalChapters > 0
                    ? malItem.totalChapters
                    : malItem.currentChapter;
                const differs =
                  local.readStatus !== malItem.readStatus ||
                  Math.floor(local.currentChapter) !== Math.floor(normalizedCh) ||
                  local.rating !== malItem.rating ||
                  (local.notes || '').trim() !== (malItem.notes || '').trim();
                if (!differs) continue;

                if (malItem.malUpdatedAtMs >= local.updatedAtMs - 5000) {
                  mangaToPull.push({
                    ...malItem,
                    mangaKey: local.mangaKey,
                    currentChapter: normalizedCh,
                  });
                } else {
                  mangaToPush.push({ ...local, malId: malItem.malId });
                }
              }

              for (const local of mangaEntries) {
                const matchedByMal = local.malId && seenMalMangaIds.has(local.malId);
                const matchedByAl = local.anilistId > 0 && seenAnilistMangaIds.has(local.anilistId);
                if (!matchedByMal && !matchedByAl) {
                  mangaToPush.push(local);
                }
              }

              if (mangaToPull.length > 0) {
                await onImportMangaEntries(mangaToPull, 'overwrite');
                mangaPulled = mangaToPull.length;
              }
              for (const mEntry of mangaToPush) {
                if (await pushMangaEntryToMal(mEntry)) mangaPushed += 1;
              }
            }
          }

          lastAutoSyncRef.current = Date.now();
          setLastSyncedAt(Date.now());
          return { pulled: toPullToLocal.length, pushed: pushedCount, mangaPulled, mangaPushed };
        } catch (err) {
          if (!quiet) setSyncError(err instanceof Error ? err.message : 'Two-way sync failed.');
          return null;
        } finally {
          setSyncing(false);
          reconcileInFlightRef.current = null;
        }
      })();

      reconcileInFlightRef.current = task;
      return task;
    },
    [
      entries,
      entryMap,
      malJsonRequest,
      mangaByAnilistMap,
      mangaByMalMap,
      mangaEntries,
      onImportEntries,
      onImportMangaEntries,
      onSaveUsername,
      pushEntryToMal,
      pushMangaEntryToMal,
      status.connected,
    ]
  );

  useEffect(() => {
    if (!status.connected || !readyForSync) return;
    if (Date.now() - lastAutoSyncRef.current > 45_000) void reconcileWithMal(true);
    const onFocus = () => {
      if (Date.now() - lastAutoSyncRef.current > 45_000) void reconcileWithMal(true);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [readyForSync, reconcileWithMal, status.connected]);

  const requestAuthUrl = useCallback(
    async (mode: 'popup' | 'redirect', omitRedirectUri?: boolean) => {
      const res = await malJsonRequest<{ url?: string; state?: string; code?: string; error?: string }>(
        `/api/mal/oauth/url?mode=${mode}${omitRedirectUri ? '&omitRedirectUri=1' : ''}`
      );
      if (res.nonJson) {
        setSyncError('Backend API server is not reachable. Deploy as a Node Web Service running server.ts.');
        return null;
      }
      if (!res.ok || !res.data?.url) {
        if (res.data?.code === 'REDIRECT_URI_MISMATCH') setRedirectUriMismatch(true);
        setSyncError(res.data?.error || 'Could not start MyAnimeList authorization.');
        return null;
      }
      return res.data;
    },
    [malJsonRequest]
  );

  const connectWithOAuth = useCallback(
    async (mode: 'auto' | 'popup' | 'redirect' = 'popup', options?: { omitRedirectUri?: boolean }) => {
      setSyncError(null);
      setConnecting(true);
      const resolvedMode: 'popup' | 'redirect' = mode === 'redirect' && !isEmbeddedInIframe() ? 'redirect' : 'popup';

      if (resolvedMode === 'redirect') {
        try {
          const data = await requestAuthUrl('redirect', options?.omitRedirectUri);
          if (!data?.url) {
            setConnecting(false);
            return;
          }
          setPendingAuthUrl(data.url);
          window.location.href = data.url;
        } catch {
          setConnecting(false);
          setSyncError('Failed to start MyAnimeList authorization.');
        }
        return;
      }

      const popup = window.open('about:blank', 'mal_oauth_popup', 'width=600,height=720,scrollbars=yes,resizable=yes');
      if (popup) {
        try {
          popup.document.write('<!doctype html><html><body style="background:#0b0d12;color:#f4f5f7;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><p>Opening MyAnimeList...</p></body></html>');
          popup.document.close();
        } catch {
          // Ignore cross-origin errors
        }
      }

      try {
        const data = await requestAuthUrl('popup', options?.omitRedirectUri);
        if (!data?.url) {
          popup?.close();
          setConnecting(false);
          return;
        }
        setRedirectUriMismatch(Boolean(options?.omitRedirectUri));
        setPendingAuthUrl(data.url);
        if (data.state) startServerPolling(data.state);
        if (!popup) {
          setConnecting(false);
          setSyncError('Popup was blocked by browser. Use the manual link below or allow popups.');
          return;
        }
        popup.location.href = data.url;
        if (popupWatchTimerRef.current !== null) window.clearInterval(popupWatchTimerRef.current);
        const authState = data.state || '';
        let ticks = 0;
        popupWatchTimerRef.current = window.setInterval(() => {
          if (++ticks > 360 || popup.closed) {
            if (popupWatchTimerRef.current !== null) {
              window.clearInterval(popupWatchTimerRef.current);
              popupWatchTimerRef.current = null;
            }
            if (!consumeStoredOAuthResult()) {
              void (async () => {
                if (authState && (await pollOnce(authState))) return;
                await new Promise((r) => setTimeout(r, 800));
                if (authState && (await pollOnce(authState))) return;
                const latest = await refreshStatus();
                if (!latest?.connected) {
                  stopAuthWatchers();
                  setConnecting(false);
                }
              })();
            }
          }
        }, 600);
      } catch {
        popup?.close();
        setConnecting(false);
        setSyncError('Failed to start MyAnimeList authorization.');
      }
    },
    [consumeStoredOAuthResult, pollOnce, refreshStatus, requestAuthUrl, startServerPolling, stopAuthWatchers]
  );

  const generateManualAuthLink = useCallback(
    async (options?: { omitRedirectUri?: boolean }): Promise<string | null> => {
      setSyncError(null);
      try {
        const data = await requestAuthUrl('popup', options?.omitRedirectUri);
        if (!data?.url) return null;
        setPendingAuthUrl(data.url);
        if (data.state) startServerPolling(data.state);
        return data.url;
      } catch {
        setSyncError('Failed to generate MAL authorization link.');
        return null;
      }
    },
    [requestAuthUrl, startServerPolling]
  );

  const disconnectOAuth = useCallback(async () => {
    stopAuthWatchers();
    setSessionToken(null);
    setPendingAuthUrl(null);
    try {
      await malJsonRequest('/api/mal/oauth/disconnect', { method: 'POST' });
    } finally {
      setStatus((prev) => ({ ...prev, connected: false, username: '' }));
    }
  }, [malJsonRequest, setSessionToken, stopAuthWatchers]);

  return {
    malStatus: status,
    malStatusLoaded: statusLoaded,
    malBackendUnavailable: backendUnavailable,
    malRedirectUriMismatch: redirectUriMismatch,
    malOAuthRedirectEvent: oauthRedirectEvent,
    clearMalOAuthRedirectEvent: () => setOauthRedirectEvent(null),
    malConnecting: connecting,
    malPendingAuthUrl: pendingAuthUrl,
    malSyncing: syncing,
    lastSyncedAt,
    malSyncError: syncError,
    clearMalSyncError: () => setSyncError(null),
    refreshStatus,
    cancelConnecting: useCallback(() => {
      stopAuthWatchers();
      setConnecting(false);
    }, [stopAuthWatchers]),
    connectWithOAuth,
    generateManualAuthLink,
    completeManualOAuth: useCallback(
      (value: string) => submitTokenEndpoint('/api/mal/oauth/complete', { value }, 'Could not verify Connection Code or Callback URL.'),
      [submitTokenEndpoint]
    ),
    connectWithAccessToken: useCallback(
      (accessToken: string, refreshToken?: string) =>
        submitTokenEndpoint('/api/mal/oauth/token', { accessToken, refreshToken }, 'Invalid MyAnimeList access token.'),
      [submitTokenEndpoint]
    ),
    disconnectOAuth,
    reconcileWithMal,
    pushEntryToMal,
    deleteEntryFromMal,
    pushMangaEntryToMal,
    deleteMangaFromMal,
  };
}
