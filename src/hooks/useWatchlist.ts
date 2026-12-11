import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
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

const toMillis = (val: unknown, fallback = 0): number => {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return fallback;
};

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

function entryToCreateDoc(clean: WatchlistEntry, uid: string) {
  return {
    ownerId: uid,
    anilistId: clean.anilistId,
    ...entryToMutableFields(clean),
    createdAt: serverTimestamp(),
  };
}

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
    setLoadingCloud(true);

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

    const watchlistPath = `users/${user.uid}/watchlist`;
    return onSnapshot(
      query(collection(db, watchlistPath), where('ownerId', '==', user.uid)),
      async (snapshot) => {
        let maxServerMs = Date.now();
        for (const docSnap of snapshot.docs) {
          if (!docSnap.metadata.hasPendingWrites) {
            const ts = toMillis(docSnap.data({ serverTimestamps: 'estimate' }).updatedAt, 0);
            if (ts > maxServerMs) maxServerMs = ts;
          }
        }
        const cloudEntries = snapshot.docs.map((docSnap) =>
          docToWatchlistEntry(
            docSnap.data({ serverTimestamps: 'estimate' }),
            user.uid,
            docSnap.metadata.hasPendingWrites ? maxServerMs + 1 : 0
          )
        );

        if (migratedUidRef.current !== user.uid) {
          migratedUidRef.current = user.uid;
          const localGuest = loadLocalWatchlist();
          if (localGuest.length > 0) {
            const existingIds = new Set(cloudEntries.map((e) => e.anilistId));
            const toMigrate = localGuest.filter((item) => !existingIds.has(item.anilistId));
            if (toMigrate.length > 0) {
              try {
                for (let i = 0; i < toMigrate.length; i += 400) {
                  const batch = writeBatch(db);
                  for (const item of toMigrate.slice(i, i + 400)) {
                    const clean = sanitizeWatchlistEntry(item, user.uid);
                    batch.set(doc(db, watchlistPath, String(clean.anilistId)), entryToCreateDoc(clean, user.uid));
                  }
                  await batch.commit();
                }
              } catch (err) {
                handleFirestoreError(err, OperationType.WRITE, watchlistPath);
              }
            }
            clearLocalWatchlist();
          }
        }

        cloudEntries.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        setEntries(cloudEntries);
        setLoadingCloud(false);
      },
      (error) => {
        setLoadingCloud(false);
        handleFirestoreError(error, OperationType.LIST, watchlistPath);
      }
    );
  }, [authReady, user]);

  const entryMap = useMemo(() => new Map(entries.map((item) => [item.anilistId, item])), [entries]);
  const entryMapRef = useRef(entryMap);
  entryMapRef.current = entryMap;
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;

  const upsertEntry = useCallback(
    async (rawEntry: WatchlistEntry) => {
      const clean = sanitizeWatchlistEntry(rawEntry, user ? user.uid : 'local');
      if (!user) {
        commitLocalEntries((prev) => {
          const exists = prev.some((e) => e.anilistId === clean.anilistId);
          return exists
            ? prev.map((e) => (e.anilistId === clean.anilistId ? { ...clean, updatedAtMs: Date.now() } : e))
            : [{ ...clean, createdAtMs: Date.now(), updatedAtMs: Date.now() }, ...prev];
        });
        return;
      }

      const path = `users/${user.uid}/watchlist/${clean.anilistId}`;
      const docRef = doc(db, `users/${user.uid}/watchlist`, String(clean.anilistId));
      const existing = entryMapRef.current.get(clean.anilistId);
      try {
        if (!existing) await setDoc(docRef, entryToCreateDoc(clean, user.uid));
        else await updateDoc(docRef, entryToMutableFields(clean));
      } catch (err) {
        handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, path);
      }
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
      if (maxKnown === existing.currentEpisode && nextStatus === existing.watchStatus && !clearResume) {
        return;
      }

      if (clearResume) {
        clearEpisodeProgressLocal(anilistId, existing.resumeEpisode!);
      }

      if (!user) {
        commitLocalEntries((prev) =>
          prev.map((e) =>
            e.anilistId === anilistId
              ? {
                  ...e,
                  currentEpisode: maxKnown,
                  watchStatus: nextStatus,
                  resumeEpisode: clearResume ? 0 : e.resumeEpisode,
                  resumeSeconds: clearResume ? 0 : e.resumeSeconds,
                  resumeDuration: clearResume ? 0 : e.resumeDuration,
                  updatedAtMs: Date.now(),
                }
              : e
          )
        );
        return;
      }

      const path = `users/${user.uid}/watchlist/${anilistId}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/watchlist`, String(anilistId)), {
          currentEpisode: maxKnown,
          watchStatus: nextStatus,
          ...(clearResume ? { resumeEpisode: 0, resumeSeconds: 0, resumeDuration: 0 } : {}),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [commitLocalEntries, user]
  );

  const dismissContinueWatching = useCallback(
    async (anilistId: number, knownRecencyMs = 0) => {
      const id = clampInt(anilistId, 1, 999999999);
      const existing = entryMapRef.current.get(id);
      const minTs = Math.max(knownRecencyMs, existing?.updatedAtMs || 0);
      dismissFromRecentlyWatched(id, minTs);
      delete lastCloudProgressSyncRef.current[id];
      delete lastLocalProgressSyncRef.current[id];

      const hasCloudResume = Boolean(
        existing && ((existing.resumeSeconds ?? 0) > 0 || (existing.resumeEpisode ?? 0) > 0)
      );
      if (!existing || !hasCloudResume) return;

      if (!user) {
        commitLocalEntries((prev) =>
          prev.map((e) =>
            e.anilistId === id ? { ...e, resumeEpisode: 0, resumeSeconds: 0, resumeDuration: 0 } : e
          )
        );
        return;
      }

      const path = `users/${user.uid}/watchlist/${id}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/watchlist`, String(id)), {
          resumeEpisode: 0,
          resumeSeconds: 0,
          resumeDuration: 0,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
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

      const resumeEpVal = cleanSec >= 5 ? cleanEp : 0;
      const resumeSecVal = cleanSec >= 5 ? cleanSec : 0;
      const resumeDurVal = cleanSec >= 5 ? cleanDur : 0;

      const throttleMap = user ? lastCloudProgressSyncRef.current : lastLocalProgressSyncRef.current;
      const last = throttleMap[anilistId];
      if (last && last.ep === resumeEpVal && Math.abs(last.sec - resumeSecVal) < 2) return;
      if (!flushNow && last && now - last.timeMs < 25000) return;

      throttleMap[anilistId] = { timeMs: now, sec: resumeSecVal, ep: resumeEpVal };
      if (cleanSec >= 5) recordRecentlyWatched(anilistId, cleanEp);
      if (!entryMapRef.current.has(anilistId)) return;

      if (!user) {
        commitLocalEntries((prev) =>
          prev.map((e) =>
            e.anilistId === anilistId
              ? { ...e, resumeEpisode: resumeEpVal, resumeSeconds: resumeSecVal, resumeDuration: resumeDurVal, updatedAtMs: now }
              : e
          )
        );
        return;
      }

      const path = `users/${user.uid}/watchlist/${anilistId}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/watchlist`, String(anilistId)), {
          resumeEpisode: resumeEpVal,
          resumeSeconds: resumeSecVal,
          resumeDuration: resumeDurVal,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [commitLocalEntries, user]
  );

  const removeEntry = useCallback(
    async (anilistId: number) => {
      if (!user) {
        commitLocalEntries((prev) => prev.filter((e) => e.anilistId !== anilistId));
        return;
      }
      const path = `users/${user.uid}/watchlist/${anilistId}`;
      try {
        await deleteDoc(doc(db, `users/${user.uid}/watchlist`, String(anilistId)));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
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
          preferredLang: next.preferredLang,
          autoplay: next.autoplay,
          malUsername: next.malUsername || '',
          preferredQuality: next.preferredQuality,
          autoCleanOffline: next.autoCleanOffline,
          autoPreloadNext: next.autoPreloadNext,
          autoSkipIntro: next.autoSkipIntro,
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

      const watchlistPath = `users/${user.uid}/watchlist`;
      try {
        for (let i = 0; i < cleaned.length; i += 400) {
          const batch = writeBatch(db);
          for (const item of cleaned.slice(i, i + 400)) {
            const ref = doc(db, watchlistPath, String(item.anilistId));
            if (!currentMap.has(item.anilistId)) {
              batch.set(ref, entryToCreateDoc(item, user.uid));
            } else {
              batch.update(ref, {
                malId: item.malId || 0,
                watchStatus: item.watchStatus,
                currentEpisode: item.currentEpisode,
                totalEpisodes: item.totalEpisodes,
                rating: item.rating,
                preferredLang: item.preferredLang,
                notes: item.notes,
                updatedAt: serverTimestamp(),
              });
            }
          }
          await batch.commit();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, watchlistPath);
      }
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
