import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAnimeById } from '../lib/anilist';
import type { WatchStatus, WatchlistEntry } from '../types/anime';

const MAL_SESSION_STORAGE_KEY = 'mhc_mal_session_v1';
const MAL_OAUTH_STORAGE_EVENT_KEY = 'mhc_mal_oauth_result_v1';

export interface MalOAuthStatus {
  configured: boolean;
  hasSecret?: boolean;
  connected: boolean;
  username: string;
  redirectUri: string;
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

interface UseMalSyncOptions {
  entries: WatchlistEntry[];
  entryMap: Map<number, WatchlistEntry>;
  readyForSync?: boolean;
  onImportEntries: (
    items: Array<Partial<WatchlistEntry> & { anilistId: number }>,
    mode: 'merge' | 'overwrite'
  ) => Promise<number>;
  onSaveUsername: (username: string) => Promise<void>;
}

function readStoredMalSessionToken(): string | null {
  try {
    const val = window.localStorage.getItem(MAL_SESSION_STORAGE_KEY);
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredMalSessionToken(token: string | null): void {
  try {
    if (token && token.trim().length > 0) {
      window.localStorage.setItem(MAL_SESSION_STORAGE_KEY, token.trim());
    } else {
      window.localStorage.removeItem(MAL_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

export function useMalSync({
  entries,
  entryMap,
  readyForSync = true,
  onImportEntries,
  onSaveUsername,
}: UseMalSyncOptions) {
  const [status, setStatus] = useState<MalOAuthStatus>({
    configured: false,
    hasSecret: false,
    connected: false,
    username: '',
    redirectUri: '',
  });
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [backendUnavailable, setBackendUnavailable] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Persisted sealed token for third-party-cookie-blocked iframes & page reloads
  const sessionTokenRef = useRef<string | null>(readStoredMalSessionToken());
  const lastAutoSyncRef = useRef<number>(0);
  const popupWatchTimerRef = useRef<number | null>(null);
  const reconcileInFlightRef = useRef<Promise<{ pulled: number; pushed: number } | null> | null>(
    null
  );

  const setSessionToken = useCallback((token: string | null) => {
    const clean = token && token.trim().length > 0 ? token.trim() : null;
    sessionTokenRef.current = clean;
    writeStoredMalSessionToken(clean);
  }, []);

  const authHeaders = useCallback((): Record<string, string> => {
    // Refresh from storage in case callback wrote directly to same-origin localStorage
    const latest = readStoredMalSessionToken();
    if (latest && latest !== sessionTokenRef.current) {
      sessionTokenRef.current = latest;
    }
    const headers: Record<string, string> = {
      'X-Requested-With': 'MHC',
    };
    if (sessionTokenRef.current) {
      headers.Authorization = `Bearer ${sessionTokenRef.current}`;
    }
    return headers;
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/mal/oauth/status', {
        credentials: 'include',
        headers: authHeaders(),
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !contentType.includes('application/json')) {
        setBackendUnavailable(true);
        return;
      }
      const data = (await res.json()) as MalOAuthStatus;
      setBackendUnavailable(false);
      if (!data.connected && sessionTokenRef.current) {
        setSessionToken(null);
      }
      setStatus(data);
    } catch {
      setBackendUnavailable(true);
    } finally {
      setStatusLoaded(true);
    }
  }, [authHeaders, setSessionToken]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    return () => {
      if (popupWatchTimerRef.current !== null) {
        window.clearInterval(popupWatchTimerRef.current);
      }
    };
  }, []);

  const pushEntryToMal = useCallback(
    async (entry: WatchlistEntry): Promise<boolean> => {
      if (!status.connected) return false;

      let malId = entry.malId || 0;
      if (!malId) {
        try {
          const media = await fetchAnimeById(entry.anilistId);
          malId = media.idMal || 0;
        } catch {
          return false;
        }
      }
      if (!malId) return false;

      try {
        const res = await fetch('/api/mal/status', {
          method: 'PUT',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders(),
          },
          body: JSON.stringify({
            malId,
            watchStatus: entry.watchStatus,
            currentEpisode: entry.currentEpisode,
            rating: entry.rating,
            notes: entry.notes,
          }),
        });

        if (res.status === 401) {
          setSessionToken(null);
          setStatus((s) => ({ ...s, connected: false, username: '' }));
          setSyncError('MyAnimeList session expired. Reconnect to keep syncing.');
          return false;
        }

        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setSyncError(data.error || 'Could not push update to MyAnimeList.');
          return false;
        }

        const json = (await res.json()) as { refreshedToken?: string };
        if (json.refreshedToken) {
          setSessionToken(json.refreshedToken);
        }
        return true;
      } catch {
        setSyncError('Network error while pushing change to MyAnimeList.');
        return false;
      }
    },
    [authHeaders, setSessionToken, status.connected]
  );

  const deleteEntryFromMal = useCallback(
    async (malId: number): Promise<boolean> => {
      if (!status.connected || !malId) return false;
      try {
        const res = await fetch(`/api/mal/status/${malId}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: authHeaders(),
        });
        if (res.status === 401) {
          setSessionToken(null);
          setStatus((s) => ({ ...s, connected: false, username: '' }));
          return false;
        }
        const json = (await res.json().catch(() => ({}))) as { refreshedToken?: string };
        if (json.refreshedToken) {
          setSessionToken(json.refreshedToken);
        }
        return res.ok;
      } catch {
        return false;
      }
    },
    [authHeaders, setSessionToken, status.connected]
  );

  const reconcileWithMal = useCallback(
    async (quiet = false): Promise<{ pulled: number; pushed: number } | null> => {
      if (!status.connected) return null;
      if (reconcileInFlightRef.current) {
        return reconcileInFlightRef.current;
      }

      const task = (async (): Promise<{ pulled: number; pushed: number } | null> => {
        setSyncing(true);
        if (!quiet) setSyncError(null);

        try {
          const res = await fetch('/api/mal/me/list', {
            credentials: 'include',
            headers: authHeaders(),
          });

          if (res.status === 401) {
            setSessionToken(null);
            setStatus((s) => ({ ...s, connected: false, username: '' }));
            if (!quiet) setSyncError('MyAnimeList session expired. Please reconnect.');
            return null;
          }

          const data = (await res.json()) as {
            username?: string;
            refreshedToken?: string;
            entries?: MalMeEntry[];
            error?: string;
          };

          if (!res.ok) {
            if (!quiet) setSyncError(data.error || 'Two-way sync failed.');
            return null;
          }

          if (data.refreshedToken) {
            setSessionToken(data.refreshedToken);
          }
          if (data.username) {
            await onSaveUsername(data.username);
          }

          const malEntries = data.entries || [];
          const malByAnilist = new Map<number, MalMeEntry>();
          const toPullToLocal: Array<Partial<WatchlistEntry> & { anilistId: number }> = [];
          const toPushToMal: WatchlistEntry[] = [];

          for (const malItem of malEntries) {
            malByAnilist.set(malItem.anilistId, malItem);
            const local = entryMap.get(malItem.anilistId);

            if (!local) {
              toPullToLocal.push(malItem);
              continue;
            }

            const normalizedMalEp =
              malItem.watchStatus === 'completed' && malItem.totalEpisodes > 0
                ? malItem.totalEpisodes
                : malItem.currentEpisode;

            const differs =
              local.watchStatus !== malItem.watchStatus ||
              local.currentEpisode !== normalizedMalEp ||
              local.rating !== malItem.rating ||
              (local.notes || '').trim() !== (malItem.notes || '').trim();

            if (!differs) continue;

            // Most recent edit wins (5s grace for clock skew)
            if (malItem.malUpdatedAtMs >= local.updatedAtMs - 5000) {
              toPullToLocal.push({
                ...malItem,
                currentEpisode: normalizedMalEp,
                preferredLang: local.preferredLang,
              });
            } else {
              toPushToMal.push({ ...local, malId: malItem.malId });
            }
          }

          // Push local-only entries up to MAL
          for (const local of entries) {
            if (!malByAnilist.has(local.anilistId)) {
              toPushToMal.push(local);
            }
          }

          if (toPullToLocal.length > 0) {
            await onImportEntries(toPullToLocal, 'overwrite');
          }

          let pushedCount = 0;
          for (const entry of toPushToMal) {
            const ok = await pushEntryToMal(entry);
            if (ok) {
              pushedCount += 1;
            }
          }

          lastAutoSyncRef.current = Date.now();
          setLastSyncedAt(Date.now());
          return { pulled: toPullToLocal.length, pushed: pushedCount };
        } catch (err) {
          if (!quiet) {
            setSyncError(err instanceof Error ? err.message : 'Two-way sync failed.');
          }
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
      authHeaders,
      entries,
      entryMap,
      onImportEntries,
      onSaveUsername,
      pushEntryToMal,
      setSessionToken,
      status.connected,
    ]
  );

  const applyOAuthPayload = useCallback(
    (payload: {
      type?: string;
      username?: string;
      sessionToken?: string;
      error?: string;
    }) => {
      if (payload?.type === 'MAL_OAUTH_SUCCESS') {
        if (popupWatchTimerRef.current !== null) {
          window.clearInterval(popupWatchTimerRef.current);
          popupWatchTimerRef.current = null;
        }
        if (payload.sessionToken) {
          setSessionToken(payload.sessionToken);
        }
        setConnecting(false);
        setSyncError(null);
        setStatus((prev) => ({
          ...prev,
          connected: true,
          username: payload.username || prev.username,
        }));
        if (payload.username) {
          void onSaveUsername(payload.username);
        }
      } else if (payload?.type === 'MAL_OAUTH_ERROR') {
        if (popupWatchTimerRef.current !== null) {
          window.clearInterval(popupWatchTimerRef.current);
          popupWatchTimerRef.current = null;
        }
        setConnecting(false);
        setSyncError(payload.error || 'MyAnimeList authorization failed.');
      }
    },
    [onSaveUsername, setSessionToken]
  );

  const consumeStoredOAuthResult = useCallback(() => {
    try {
      const raw = window.localStorage.getItem(MAL_OAUTH_STORAGE_EVENT_KEY);
      if (!raw) return false;
      window.localStorage.removeItem(MAL_OAUTH_STORAGE_EVENT_KEY);
      const parsed = JSON.parse(raw) as {
        ts?: number;
        payload?: {
          type?: string;
          username?: string;
          sessionToken?: string;
          error?: string;
        };
      };
      if (
        parsed?.payload &&
        (!parsed.ts || Date.now() - parsed.ts < 2 * 60 * 1000)
      ) {
        applyOAuthPayload(parsed.payload);
        return true;
      }
    } catch {
      // Ignore storage failures
    }
    return false;
  }, [applyOAuthPayload]);

  // Listen for OAuth popup completion via postMessage, BroadcastChannel, and storage events
  useEffect(() => {
    consumeStoredOAuthResult();

    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      const allowed =
        origin === window.location.origin ||
        /^https:\/\/[a-z0-9-]+\.run\.app$/i.test(origin) ||
        /^https:\/\/[a-z0-9-]+\.onrender\.com$/i.test(origin) ||
        /^http:\/\/localhost(:\d+)?$/i.test(origin);
      if (!allowed) {
        return;
      }
      applyOAuthPayload(
        event.data as {
          type?: string;
          username?: string;
          sessionToken?: string;
          error?: string;
        }
      );
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== MAL_OAUTH_STORAGE_EVENT_KEY || !event.newValue) return;
      consumeStoredOAuthResult();
    };

    const handleResumeCheck = () => {
      if (consumeStoredOAuthResult()) return;
      if (connecting) {
        void refreshStatus();
      }
    };

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('mhc_mal_oauth');
        channel.onmessage = (event) => {
          applyOAuthPayload(
            event.data as {
              type?: string;
              username?: string;
              sessionToken?: string;
              error?: string;
            }
          );
        };
      }
    } catch {
      channel = null;
    }

    window.addEventListener('message', handleMessage);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleResumeCheck);
    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleResumeCheck);
      if (channel) channel.close();
    };
  }, [applyOAuthPayload, connecting, consumeStoredOAuthResult, refreshStatus]);

  // Auto-reconcile when MAL becomes connected (after watchlist is ready) or user returns to tab
  useEffect(() => {
    if (!status.connected || !readyForSync) return;
    if (Date.now() - lastAutoSyncRef.current > 45_000) {
      void reconcileWithMal(true);
    }

    const onFocus = () => {
      if (Date.now() - lastAutoSyncRef.current > 45_000) {
        void reconcileWithMal(true);
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [readyForSync, reconcileWithMal, status.connected]);

  const connectWithOAuth = useCallback(
    async (sameTabRedirect = false) => {
      setSyncError(null);
      setConnecting(true);

      if (sameTabRedirect) {
        try {
          const res = await fetch('/api/mal/oauth/url?mode=redirect', {
            credentials: 'include',
            headers: authHeaders(),
          });
          const data = (await res.json()) as { url?: string; error?: string };
          if (!res.ok || !data.url) {
            setConnecting(false);
            setSyncError(data.error || 'MAL OAuth is not configured on the server.');
            return;
          }
          window.location.href = data.url;
        } catch {
          setConnecting(false);
          setSyncError('Failed to start MyAnimeList authorization.');
        }
        return;
      }

      // Open blank popup synchronously inside the click gesture so Safari/Chrome never block it
      const popup = window.open(
        'about:blank',
        'mal_oauth_popup',
        'width=600,height=720,scrollbars=yes,resizable=yes'
      );
      if (!popup) {
        setConnecting(false);
        setSyncError('Popup blocked by browser. Use "Same-Tab Login" below or allow popups.');
        return;
      }

      try {
        popup.document.write(
          '<!doctype html><html><body style="background:#0b0d12;color:#f4f5f7;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><p>Connecting to MyAnimeList...</p></body></html>'
        );
        popup.document.close();
      } catch {
        // Ignore cross-origin document access errors
      }

      try {
        const res = await fetch('/api/mal/oauth/url?mode=popup', {
          credentials: 'include',
          headers: authHeaders(),
        });
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (!contentType.includes('application/json')) {
          popup.close();
          setConnecting(false);
          setBackendUnavailable(true);
          setSyncError('Backend API server is not reachable. Deploy as a Node Web Service running server.ts.');
          return;
        }
        const data = (await res.json()) as {
          url?: string;
          configured?: boolean;
          redirectUri?: string;
          error?: string;
        };

        if (!res.ok || !data.url) {
          popup.close();
          setConnecting(false);
          setSyncError(data.error || 'MAL OAuth is not configured on the server.');
          return;
        }

        popup.location.href = data.url;

        if (popupWatchTimerRef.current !== null) {
          window.clearInterval(popupWatchTimerRef.current);
        }
        let ticks = 0;
        popupWatchTimerRef.current = window.setInterval(() => {
          ticks += 1;
          if (ticks > 360 || popup.closed) {
            if (popupWatchTimerRef.current !== null) {
              window.clearInterval(popupWatchTimerRef.current);
              popupWatchTimerRef.current = null;
            }
            setConnecting(false);
            if (!consumeStoredOAuthResult()) {
              void refreshStatus();
            }
          }
        }, 500);
      } catch {
        popup.close();
        setConnecting(false);
        setSyncError('Failed to start MyAnimeList authorization.');
      }
    },
    [authHeaders, consumeStoredOAuthResult, refreshStatus]
  );

  const disconnectOAuth = useCallback(async () => {
    setSessionToken(null);
    try {
      await fetch('/api/mal/oauth/disconnect', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders(),
      });
    } finally {
      setStatus((prev) => ({ ...prev, connected: false, username: '' }));
    }
  }, [authHeaders, setSessionToken]);

  return {
    malStatus: status,
    malStatusLoaded: statusLoaded,
    malBackendUnavailable: backendUnavailable,
    malConnecting: connecting,
    malSyncing: syncing,
    lastSyncedAt,
    malSyncError: syncError,
    clearMalSyncError: () => setSyncError(null),
    refreshStatus,
    connectWithOAuth,
    disconnectOAuth,
    reconcileWithMal,
    pushEntryToMal,
    deleteEntryFromMal,
  };
}
