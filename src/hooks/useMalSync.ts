import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAnimeById } from '../lib/anilist';
import type { WatchStatus, WatchlistEntry } from '../types/anime';

export interface MalOAuthStatus {
  configured: boolean;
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
  onImportEntries: (
    items: Array<Partial<WatchlistEntry> & { anilistId: number }>,
    mode: 'merge' | 'overwrite'
  ) => Promise<number>;
  onSaveUsername: (username: string) => Promise<void>;
}

export function useMalSync({
  entries,
  entryMap,
  onImportEntries,
  onSaveUsername,
}: UseMalSyncOptions) {
  const [status, setStatus] = useState<MalOAuthStatus>({
    configured: false,
    connected: false,
    username: '',
    redirectUri: '',
  });
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Held in memory only for strict-cookie iframe fallback
  const sessionTokenRef = useRef<string | null>(null);
  const lastAutoSyncRef = useRef<number>(0);

  const authHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = {
      'X-Requested-With': 'Kiroku',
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
      if (res.ok) {
        const data = (await res.json()) as MalOAuthStatus;
        setStatus(data);
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setStatusLoaded(true);
    }
  }, [authHeaders]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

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
          sessionTokenRef.current = null;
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
          sessionTokenRef.current = json.refreshedToken;
        }
        return true;
      } catch {
        setSyncError('Network error while pushing change to MyAnimeList.');
        return false;
      }
    },
    [authHeaders, status.connected]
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
          sessionTokenRef.current = null;
          setStatus((s) => ({ ...s, connected: false, username: '' }));
          return false;
        }
        const json = (await res.json().catch(() => ({}))) as { refreshedToken?: string };
        if (json.refreshedToken) {
          sessionTokenRef.current = json.refreshedToken;
        }
        return res.ok;
      } catch {
        return false;
      }
    },
    [authHeaders, status.connected]
  );

  const reconcileWithMal = useCallback(
    async (quiet = false): Promise<{ pulled: number; pushed: number } | null> => {
      if (!status.connected) return null;
      setSyncing(true);
      if (!quiet) setSyncError(null);

      try {
        const res = await fetch('/api/mal/me/list', {
          credentials: 'include',
          headers: authHeaders(),
        });

        if (res.status === 401) {
          sessionTokenRef.current = null;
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
          sessionTokenRef.current = data.refreshedToken;
        }
        if (data.username) {
          await onSaveUsername(data.username);
        }

        const malEntries = data.entries || [];
        const malByAnilist = new Map<number, MalMeEntry>();
        const toPullToKiroku: Array<Partial<WatchlistEntry> & { anilistId: number }> = [];
        const toPushToMal: WatchlistEntry[] = [];

        for (const malItem of malEntries) {
          malByAnilist.set(malItem.anilistId, malItem);
          const local = entryMap.get(malItem.anilistId);

          if (!local) {
            toPullToKiroku.push(malItem);
            continue;
          }

          const differs =
            local.watchStatus !== malItem.watchStatus ||
            local.currentEpisode !== malItem.currentEpisode ||
            local.rating !== malItem.rating ||
            (local.notes || '') !== (malItem.notes || '');

          if (!differs) continue;

          // Most recent edit wins (5s grace for clock skew)
          if (malItem.malUpdatedAtMs >= local.updatedAtMs - 5000) {
            toPullToKiroku.push({
              ...malItem,
              preferredLang: local.preferredLang,
            });
          } else {
            toPushToMal.push({ ...local, malId: malItem.malId });
          }
        }

        // Push Kiroku-only entries that have a malId up to MAL
        for (const local of entries) {
          if (!malByAnilist.has(local.anilistId) && local.malId && local.malId > 0) {
            toPushToMal.push(local);
          }
        }

        if (toPullToKiroku.length > 0) {
          await onImportEntries(toPullToKiroku, 'overwrite');
        }

        for (const entry of toPushToMal) {
          await pushEntryToMal(entry);
        }

        lastAutoSyncRef.current = Date.now();
        setLastSyncedAt(Date.now());
        return { pulled: toPullToKiroku.length, pushed: toPushToMal.length };
      } catch (err) {
        if (!quiet) {
          setSyncError(err instanceof Error ? err.message : 'Two-way sync failed.');
        }
        return null;
      } finally {
        setSyncing(false);
      }
    },
    [authHeaders, entries, entryMap, onImportEntries, onSaveUsername, pushEntryToMal, status.connected]
  );

  // Listen for OAuth popup completion via postMessage
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      const allowed =
        origin === window.location.origin ||
        /^https:\/\/[a-z0-9-]+\.run\.app$/i.test(origin) ||
        /^http:\/\/localhost(:\d+)?$/i.test(origin);
      if (!allowed) {
        return;
      }
      const payload = event.data as {
        type?: string;
        username?: string;
        sessionToken?: string;
        error?: string;
      };
      if (payload?.type === 'MAL_OAUTH_SUCCESS') {
        if (payload.sessionToken) {
          sessionTokenRef.current = payload.sessionToken;
        }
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
        setSyncError(payload.error || 'MyAnimeList authorization failed.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onSaveUsername]);

  // Auto-reconcile when MAL becomes connected or when user returns to tab
  useEffect(() => {
    if (!status.connected) return;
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
  }, [reconcileWithMal, status.connected]);

  const connectWithOAuth = useCallback(async () => {
    setSyncError(null);
    try {
      const res = await fetch('/api/mal/oauth/url', { credentials: 'include' });
      const data = (await res.json()) as {
        url?: string;
        configured?: boolean;
        redirectUri?: string;
        error?: string;
      };

      if (!res.ok || !data.url) {
        setSyncError(data.error || 'MAL OAuth is not configured on the server.');
        return;
      }

      const popup = window.open(
        data.url,
        'mal_oauth_popup',
        'width=600,height=720,scrollbars=yes,resizable=yes'
      );
      if (!popup) {
        setSyncError('Popup blocked by browser. Please allow popups for this site and retry.');
      }
    } catch {
      setSyncError('Failed to start MyAnimeList authorization.');
    }
  }, []);

  const disconnectOAuth = useCallback(async () => {
    sessionTokenRef.current = null;
    try {
      await fetch('/api/mal/oauth/disconnect', {
        method: 'POST',
        credentials: 'include',
        headers: authHeaders(),
      });
    } finally {
      setStatus((prev) => ({ ...prev, connected: false, username: '' }));
    }
  }, [authHeaders]);

  return {
    malStatus: status,
    malStatusLoaded: statusLoaded,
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
