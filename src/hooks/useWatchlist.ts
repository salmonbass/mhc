import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  batchWriteCloudDocs,
  deleteCloudDoc,
  subscribeUserCollection,
  toMillis,
  updateCloudFields,
  writeCloudDoc,
} from '../lib/firestoreSync';
import {
  clampInt,
  clearEpisodeProgressLocal,
  clearLocalWatchlist,
  createEntryFromMedia,
  dismissFromRecentlyWatched,
  loadLocalPreferences,
  loadLocalWatchlist,
  recordRecentlyWatched,
  resolveStatusForEpisode,
  sanitizeCollections,
  sanitizeQuality,
  sanitizeWatchlistEntry,
  saveEpisodeProgressLocal,
  saveLocalPreferences,
  saveLocalWatchlist,
} from '../lib/storage';
import type { AniListMedia, AudioTrack, UserPreferences, WatchStatus, WatchlistEntry } from '../types/anime';

function docToWatchlistEntry(d: Record<string, unknown>, uid: string, pendingWriteFallbackMs = 0): WatchlistEntry {
  const nowFallback = pendingWriteFallbackMs || Date.now();
  return sanitizeWatchlistEntry(
    {
      ownerId: String(d.ownerId || uid),
      anilistId: Number(d.anilistId),
      malId: Number(d.malId || 0),
      title: String(d.title || ''),
      titleRomaji: String(d.titleRomaji || ''),
      coverImage: String(d.coverImage || ''),
      bannerImage: String(d.bannerImage || ''),
      format: String(d.format || 'TV'),
      releaseStatus: String(d.releaseStatus || 'FINISHED'),
      watchStatus: (d.watchStatus as WatchStatus) || 'watching',
      currentEpisode: Number(d.currentEpisode || 0),
      totalEpisodes: Number(d.totalEpisodes || 0),
      rating: Number(d.rating || 0),
      preferredLang: (d.preferredLang as AudioTrack) || 'sub',
      notes: String(d.notes || ''),
      genres: Array.isArray(d.genres) ? (d.genres as string[]) : [],
      collections: sanitizeCollections(d.collections),
      nextAiringEpisode: Number(d.nextAiringEpisode || 0),
      nextAiringAt: Number(d.nextAiringAt || 0),
      resumeEpisode: Number(d.resumeEpisode || 0),
      resumeSeconds: Number(d.resumeSeconds || 0),
      resumeDuration: Number(d.resumeDuration || 0),
      createdAtMs: toMillis(d.createdAt, nowFallback),
      updatedAtMs: Math.max(pendingWriteFallbackMs, toMillis(d.updatedAt, nowFallback)),
    },
    uid
  );
}

function entryToMutableFields(clean: WatchlistEntry) {
  return {
    malId: clean.malId || 0,
    title: clean.title,
    titleRomaji: clean.titleRomaji,
    coverImage: clean.coverImage,
    bannerImage: clean.bannerImage,
    format: clean.format,
    releaseStatus: clean.releaseStatus,
    watchStatus: clean.watchStatus,
    currentEpisode: clean.currentEpisode,
    totalEpisodes: clean.totalEpisodes,
    rating: clean.rating,
    preferredLang: clean.preferredLang,
    notes: clean.notes,
    genres: clean.genres,
    collections: sanitizeCollections(clean.collections),
    nextAiringEpisode: clean.nextAiringEpisode,
    nextAiringAt: clean.nextAiringAt,
    resumeEpisode: clean.resumeEpisode || 0,
    resumeSeconds: clean.resumeSeconds || 0,
    resumeDuration: clean.resumeDuration || 0,
    updatedAt: serverTimestamp(),
  };
}

const entryToCreateDoc = (clean: WatchlistEntry, uid: string) => ({
  ownerId: uid,
  anilistId: clean.anilistId,
  ...entryToMutableFields(clean),
  createdAt: serverTimestamp(),
});

export function useWatchlist() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [entries, setEntries] = useState<WatchlistEntry[]>(() => loadLocalWatchlist());
  const [preferences, setPreferences] = useState<UserPreferences>(() => loadLocalPreferences());
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [toastError, setToastError] = useState<string | null>(null);
  const migratedUidRef = useRef<string | null>(null);
  const lastCloudProgressSyncRef = useRef<Record<number, { timeMs: number; sec: number; ep: number }>>({});
  const lastLocalProgressSyncRef = useRef<Record<number, { timeMs: number; sec: number; ep: number }>>({});

  const commitLocalEntries = useCallback((updater: (prev: WatchlistEntry[]) => WatchlistEntry[]) => {
    setEntries((prev) => {
      const next = updater(prev);
      saveLocalWatchlist(next);
      return next;
    });
  }, []);

  useEffect(() => {
    return onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        migratedUidRef.current = null;
        setEntries(loadLocalWatchlist());
        setPreferences(loadLocalPreferences());
        setLoadingCloud(false);
      }
    });
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    const userPath = `users/${user.uid}`;
    const userDocRef = doc(db, 'users', user.uid);
    void (async () => {
      try {
        const snap = await getDoc(userDocRef);
        if (!snap.exists()) {
          const localPrefs = loadLocalPreferences();
          await setDoc(userDocRef, {
            uid: user.uid,
            preferredLang: localPrefs.preferredLang,
            autoplay: localPrefs.autoplay,
            malUsername: localPrefs.malUsername || '',
            preferredQuality: sanitizeQuality(localPrefs.preferredQuality),
            autoCleanOffline: Boolean(localPrefs.autoCleanOffline),
            autoPreloadNext: Boolean(localPrefs.autoPreloadNext),
            autoSkipIntro: Boolean(localPrefs.autoSkipIntro),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setPreferences(localPrefs);
        } else {
          const data = snap.data();
          setPreferences({
            preferredLang: data.preferredLang === 'dub' ? 'dub' : 'sub',
            autoplay: typeof data.autoplay === 'boolean' ? data.autoplay : true,
            malUsername: typeof data.malUsername === 'string' ? data.malUsername : '',
            preferredQuality: sanitizeQuality(data.preferredQuality),
            autoCleanOffline: Boolean(data.autoCleanOffline),
            autoPreloadNext: Boolean(data.autoPreloadNext),
            autoSkipIntro: Boolean(data.autoSkipIntro),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, userPath);
      }
    })();

    return subscribeUserCollection<WatchlistEntry>({
      collectionPath: `users/${user.uid}/watchlist`,
      uid: user.uid,
      mapDoc: docToWatchlistEntry,
      loadLocal: loadLocalWatchlist,
      clearLocal: clearLocalWatchlist,
      sanitizeItem: sanitizeWatchlistEntry,
      getKey: (item) => String(item.anilistId),
      toCreateDoc: entryToCreateDoc,
      migratedUidRef,
      onEntries: setEntries,
      onLoading: setLoadingCloud,
    });
  }, [authReady, user]);

  const entryMap = useMemo(() => new Map(entries.map((item) => [item.anilistId, item])), [entries]);
  const entryMapRef = useRef(entryMap);
  entryMapRef.current = entryMap;
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;

  const patchLocalEntry = useCallback(
    (anilistId: number, patch: Partial<WatchlistEntry>) => {
      commitLocalEntries((prev) =>
        prev.map((e) => (e.anilistId === anilistId ? { ...e, ...patch, updatedAtMs: Date.now() } : e))
      );
    },
    [commitLocalEntries]
  );

  const upsertEntry = useCallback(
    async (rawEntry: WatchlistEntry) => {
      const clean = sanitizeWatchlistEntry(rawEntry, user ? user.uid : 'local');
      if (!user) {
        commitLocalEntries((prev) =>
          prev.some((e) => e.anilistId === clean.anilistId)
            ? prev.map((e) => (e.anilistId === clean.anilistId ? { ...clean, updatedAtMs: Date.now() } : e))
            : [{ ...clean, createdAtMs: Date.now(), updatedAtMs: Date.now() }, ...prev]
        );
        return;
      }
      const existing = entryMapRef.current.get(clean.anilistId);
      await writeCloudDoc(
        `users/${user.uid}/watchlist`,
        String(clean.anilistId),
        Boolean(existing),
        entryToCreateDoc(clean, user.uid),
        entryToMutableFields(clean)
      );
    },
    [commitLocalEntries, user]
  );

  const trackMedia = useCallback(
    async (
      media: AniListMedia,
      options?: { watchStatus?: WatchStatus; currentEpisode?: number; preferredLang?: AudioTrack }
    ) => {
      const existing = entryMapRef.current.get(media.id);
      const entry = existing
        ? {
            ...existing,
            malId: media.idMal ?? existing.malId ?? 0,
            title: media.title.english || media.title.romaji || existing.title,
            coverImage: media.coverImage.extraLarge || media.coverImage.large || existing.coverImage,
            bannerImage: media.bannerImage || existing.bannerImage,
            totalEpisodes: media.episodes ?? existing.totalEpisodes,
            nextAiringEpisode: media.nextAiringEpisode?.episode ?? existing.nextAiringEpisode,
            nextAiringAt: media.nextAiringEpisode?.airingAt ?? existing.nextAiringAt,
            watchStatus: options?.watchStatus ?? existing.watchStatus,
            currentEpisode: options?.currentEpisode ?? existing.currentEpisode,
            preferredLang: options?.preferredLang ?? existing.preferredLang,
          }
        : createEntryFromMedia(media, user ? user.uid : 'local', {
            preferredLang: preferencesRef.current.preferredLang,
            ...options,
          });
      await upsertEntry(entry);
      return entry;
    },
    [upsertEntry, user]
  );

  const updateEpisodeProgress = useCallback(
    async (anilistId: number, nextEpisode: number) => {
      const existing = entryMapRef.current.get(anilistId);
      if (!existing) return;

      const clampedEp = clampInt(nextEpisode, 0, 5000);
      const maxKnown = existing.totalEpisodes > 0 ? Math.min(clampedEp, existing.totalEpisodes) : clampedEp;
      const nextStatus = resolveStatusForEpisode(existing.watchStatus, maxKnown, existing.totalEpisodes);
      const clearResume = Boolean(existing.resumeEpisode && existing.resumeEpisode <= maxKnown);
      if (maxKnown === existing.currentEpisode && nextStatus === existing.watchStatus && !clearResume) return;

      if (clearResume) clearEpisodeProgressLocal(anilistId, existing.resumeEpisode!);
      const patch = {
        currentEpisode: maxKnown,
        watchStatus: nextStatus,
        ...(clearResume ? { resumeEpisode: 0, resumeSeconds: 0, resumeDuration: 0 } : {}),
      };
      if (!user) return patchLocalEntry(anilistId, patch);
      await updateCloudFields(`users/${user.uid}/watchlist`, String(anilistId), patch);
    },
    [patchLocalEntry, user]
  );

  const dismissContinueWatching = useCallback(
    async (anilistId: number, knownRecencyMs = 0) => {
      const id = clampInt(anilistId, 1, 999999999);
      const existing = entryMapRef.current.get(id);
      dismissFromRecentlyWatched(id, Math.max(knownRecencyMs, existing?.updatedAtMs || 0));
      delete lastCloudProgressSyncRef.current[id];
      delete lastLocalProgressSyncRef.current[id];

      if (!existing || !((existing.resumeSeconds ?? 0) > 0 || (existing.resumeEpisode ?? 0) > 0)) return;
      const clearPatch = { resumeEpisode: 0, resumeSeconds: 0, resumeDuration: 0 };
      if (!user) {
        commitLocalEntries((prev) => prev.map((e) => (e.anilistId === id ? { ...e, ...clearPatch } : e)));
        return;
      }
      await updateCloudFields(`users/${user.uid}/watchlist`, String(id), clearPatch);
    },
    [commitLocalEntries, user]
  );

  const updatePlaybackProgress = useCallback(
    async (anilistId: number, episode: number, seconds: number, duration: number, flushNow = false) => {
      const cleanEp = clampInt(episode, 1, 5000);
      const cleanSec = clampInt(seconds, 0, 86400);
      const cleanDur = clampInt(duration, 0, 86400);
      const now = Date.now();

      if (cleanSec < 5) clearEpisodeProgressLocal(anilistId, cleanEp);
      else saveEpisodeProgressLocal({ anilistId, episode: cleanEp, seconds: cleanSec, duration: cleanDur, updatedAtMs: now });

      const active = cleanSec >= 5;
      const patch = {
        resumeEpisode: active ? cleanEp : 0,
        resumeSeconds: active ? cleanSec : 0,
        resumeDuration: active ? cleanDur : 0,
      };
      const throttleMap = user ? lastCloudProgressSyncRef.current : lastLocalProgressSyncRef.current;
      const last = throttleMap[anilistId];
      if (last && last.ep === patch.resumeEpisode && Math.abs(last.sec - patch.resumeSeconds) < 2) return;
      if (!flushNow && last && now - last.timeMs < 25000) return;

      throttleMap[anilistId] = { timeMs: now, sec: patch.resumeSeconds, ep: patch.resumeEpisode };
      if (active) recordRecentlyWatched(anilistId, cleanEp);
      if (!entryMapRef.current.has(anilistId)) return;

      if (!user) return patchLocalEntry(anilistId, patch);
      await updateCloudFields(`users/${user.uid}/watchlist`, String(anilistId), patch);
    },
    [patchLocalEntry, user]
  );

  const removeEntry = useCallback(
    async (anilistId: number) => {
      if (!user) {
        commitLocalEntries((prev) => prev.filter((e) => e.anilistId !== anilistId));
        return;
      }
      await deleteCloudDoc(`users/${user.uid}/watchlist`, String(anilistId));
    },
    [commitLocalEntries, user]
  );

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferences>) => {
      const cur = preferencesRef.current;
      const next: UserPreferences = {
        preferredLang: patch.preferredLang ?? cur.preferredLang,
        autoplay: patch.autoplay ?? cur.autoplay,
        malUsername: patch.malUsername !== undefined ? patch.malUsername.trim().slice(0, 64) : cur.malUsername || '',
        preferredQuality: sanitizeQuality(patch.preferredQuality ?? cur.preferredQuality),
        autoCleanOffline: patch.autoCleanOffline ?? Boolean(cur.autoCleanOffline),
        autoPreloadNext: patch.autoPreloadNext ?? Boolean(cur.autoPreloadNext),
        autoSkipIntro: patch.autoSkipIntro ?? Boolean(cur.autoSkipIntro),
      };
      setPreferences(next);
      saveLocalPreferences(next);
      if (!user) return;
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          ...next,
          malUsername: next.malUsername || '',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    },
    [user]
  );

  const importEntries = useCallback(
    async (rawItems: Array<Partial<WatchlistEntry> & { anilistId: number }>, mode: 'merge' | 'overwrite' = 'merge') => {
      const ownerId = user ? user.uid : 'local';
      const currentMap = entryMapRef.current;
      const cleaned = rawItems
        .filter((item) => item && typeof item.anilistId === 'number' && item.anilistId > 0)
        .map((item) => {
          const existing = currentMap.get(item.anilistId);
          const mergedItem: WatchlistEntry =
            existing && mode === 'merge'
              ? {
                  ...existing,
                  malId: item.malId || existing.malId || 0,
                  currentEpisode: Math.max(existing.currentEpisode, item.currentEpisode ?? 0),
                  rating: existing.rating > 0 ? existing.rating : item.rating ?? 0,
                  notes: existing.notes || item.notes || '',
                  watchStatus: existing.watchStatus === 'completed' ? 'completed' : item.watchStatus || existing.watchStatus,
                }
              : ({ ...item, ownerId, createdAtMs: existing?.createdAtMs || Date.now(), updatedAtMs: Date.now() } as WatchlistEntry);
          return sanitizeWatchlistEntry(mergedItem, ownerId);
        });

      if (!user) {
        commitLocalEntries((prev) => {
          const map = new Map(prev.map((e) => [e.anilistId, e]));
          for (const item of cleaned) map.set(item.anilistId, item);
          return Array.from(map.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        });
        return cleaned.length;
      }

      await batchWriteCloudDocs(
        `users/${user.uid}/watchlist`,
        cleaned,
        (item) => String(item.anilistId),
        (item) => currentMap.has(item.anilistId),
        (item) => entryToCreateDoc(item, user.uid),
        (item) => ({
          malId: item.malId || 0,
          watchStatus: item.watchStatus,
          currentEpisode: item.currentEpisode,
          totalEpisodes: item.totalEpisodes,
          rating: item.rating,
          preferredLang: item.preferredLang,
          notes: item.notes,
          updatedAt: serverTimestamp(),
        })
      );
      return cleaned.length;
    },
    [commitLocalEntries, user]
  );

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setToastError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sign-in failed.';
      if (!message.includes('popup-closed-by-user')) setToastError(message);
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthBusy(true);
    try {
      await signOut(auth);
    } finally {
      setAuthBusy(false);
    }
  }, []);

  return {
    user,
    authReady,
    authBusy,
    loadingCloud,
    entries,
    entryMap,
    preferences,
    toastError,
    clearToastError: useCallback(() => setToastError(null), []),
    upsertEntry,
    trackMedia,
    updateEpisodeProgress,
    updatePlaybackProgress,
    dismissContinueWatching,
    removeEntry,
    updatePreferences,
    importEntries,
    signInWithGoogle,
    signOutUser,
  };
}
