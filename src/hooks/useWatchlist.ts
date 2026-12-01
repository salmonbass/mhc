import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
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
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  clampInt,
  clearEpisodeProgressLocal,
  clearLocalWatchlist,
  createEntryFromMedia,
  loadLocalPreferences,
  loadLocalWatchlist,
  recordRecentlyWatched,
  sanitizeWatchlistEntry,
  saveEpisodeProgressLocal,
  saveLocalPreferences,
  saveLocalWatchlist,
} from '../lib/storage';
import type {
  AniListMedia,
  AudioTrack,
  UserPreferences,
  WatchStatus,
  WatchlistEntry,
} from '../types/anime';

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  return Date.now();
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

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        migratedUidRef.current = null;
        setEntries(loadLocalWatchlist());
        setPreferences(loadLocalPreferences());
        setLoadingCloud(false);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    setLoadingCloud(true);

    const userDocRef = doc(db, 'users', user.uid);
    const userPath = `users/${user.uid}`;

    const initUserAndPrefs = async () => {
      try {
        const snap = await getDoc(userDocRef);
        if (!snap.exists()) {
          const localPrefs = loadLocalPreferences();
          await setDoc(userDocRef, {
            uid: user.uid,
            preferredLang: localPrefs.preferredLang,
            autoplay: localPrefs.autoplay,
            malUsername: localPrefs.malUsername || '',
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
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, userPath);
      }
    };

    void initUserAndPrefs();

    const watchlistPath = `users/${user.uid}/watchlist`;
    const q = query(collection(db, watchlistPath), where('ownerId', '==', user.uid));

    const unsub = onSnapshot(
      q,
      async (snapshot) => {
        const cloudEntries: WatchlistEntry[] = snapshot.docs.map((docSnap) => {
          const d = docSnap.data();
          return sanitizeWatchlistEntry(
            {
              ownerId: String(d.ownerId || user.uid),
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
              nextAiringEpisode: Number(d.nextAiringEpisode || 0),
              nextAiringAt: Number(d.nextAiringAt || 0),
              resumeEpisode: Number(d.resumeEpisode || 0),
              resumeSeconds: Number(d.resumeSeconds || 0),
              resumeDuration: Number(d.resumeDuration || 0),
              createdAtMs: toMillis(d.createdAt),
              updatedAtMs: toMillis(d.updatedAt),
            },
            user.uid
          );
        });

        // One-time merge of any guest localStorage entries on sign-in
        if (migratedUidRef.current !== user.uid) {
          migratedUidRef.current = user.uid;
          const localGuest = loadLocalWatchlist();
          if (localGuest.length > 0) {
            const existingIds = new Set(cloudEntries.map((e) => e.anilistId));
            const toMigrate = localGuest.filter((item) => !existingIds.has(item.anilistId));
            if (toMigrate.length > 0) {
              try {
                for (let i = 0; i < toMigrate.length; i += 400) {
                  const chunk = toMigrate.slice(i, i + 400);
                  const batch = writeBatch(db);
                  for (const item of chunk) {
                    const clean = sanitizeWatchlistEntry(item, user.uid);
                    const ref = doc(db, watchlistPath, String(clean.anilistId));
                    batch.set(ref, {
                      ownerId: user.uid,
                      anilistId: clean.anilistId,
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
                      nextAiringEpisode: clean.nextAiringEpisode,
                      nextAiringAt: clean.nextAiringAt,
                      createdAt: serverTimestamp(),
                      updatedAt: serverTimestamp(),
                    });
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

    return () => unsub();
  }, [authReady, user]);

  const entryMap = useMemo(() => {
    const map = new Map<number, WatchlistEntry>();
    for (const item of entries) {
      map.set(item.anilistId, item);
    }
    return map;
  }, [entries]);

  const upsertEntry = useCallback(
    async (rawEntry: WatchlistEntry) => {
      const ownerId = user ? user.uid : 'local';
      const clean = sanitizeWatchlistEntry(rawEntry, ownerId);

      if (!user) {
        setEntries((prev) => {
          const exists = prev.some((e) => e.anilistId === clean.anilistId);
          const next = exists
            ? prev.map((e) => (e.anilistId === clean.anilistId ? { ...clean, updatedAtMs: Date.now() } : e))
            : [{ ...clean, createdAtMs: Date.now(), updatedAtMs: Date.now() }, ...prev];
          saveLocalWatchlist(next);
          return next;
        });
        return;
      }

      const path = `users/${user.uid}/watchlist/${clean.anilistId}`;
      const docRef = doc(db, `users/${user.uid}/watchlist`, String(clean.anilistId));
      const existing = entryMap.get(clean.anilistId);

      try {
        if (!existing) {
          await setDoc(docRef, {
            ownerId: user.uid,
            anilistId: clean.anilistId,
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
            nextAiringEpisode: clean.nextAiringEpisode,
            nextAiringAt: clean.nextAiringAt,
            resumeEpisode: clean.resumeEpisode || 0,
            resumeSeconds: clean.resumeSeconds || 0,
            resumeDuration: clean.resumeDuration || 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(docRef, {
            malId: clean.malId || 0,
            watchStatus: clean.watchStatus,
            currentEpisode: clean.currentEpisode,
            totalEpisodes: clean.totalEpisodes,
            rating: clean.rating,
            preferredLang: clean.preferredLang,
            notes: clean.notes,
            title: clean.title,
            titleRomaji: clean.titleRomaji,
            coverImage: clean.coverImage,
            bannerImage: clean.bannerImage,
            format: clean.format,
            releaseStatus: clean.releaseStatus,
            genres: clean.genres,
            nextAiringEpisode: clean.nextAiringEpisode,
            nextAiringAt: clean.nextAiringAt,
            resumeEpisode: clean.resumeEpisode || 0,
            resumeSeconds: clean.resumeSeconds || 0,
            resumeDuration: clean.resumeDuration || 0,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, path);
      }
    },
    [entryMap, user]
  );

  const trackMedia = useCallback(
    async (
      media: AniListMedia,
      options?: {
        watchStatus?: WatchStatus;
        currentEpisode?: number;
        preferredLang?: AudioTrack;
      }
    ) => {
      const existing = entryMap.get(media.id);
      if (existing) {
        const updated: WatchlistEntry = {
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
        };
        await upsertEntry(updated);
        return updated;
      }

      const created = createEntryFromMedia(media, user ? user.uid : 'local', {
        preferredLang: preferences.preferredLang,
        ...options,
      });
      await upsertEntry(created);
      return created;
    },
    [entryMap, preferences.preferredLang, upsertEntry, user]
  );

  const updateEpisodeProgress = useCallback(
    async (anilistId: number, nextEpisode: number) => {
      const existing = entryMap.get(anilistId);
      if (!existing) return;

      const clampedEp = Math.max(0, Math.min(5000, Math.floor(nextEpisode)));
      const maxKnown = existing.totalEpisodes > 0 ? Math.min(clampedEp, existing.totalEpisodes) : clampedEp;

      let nextStatus: WatchStatus = existing.watchStatus;
      if (existing.totalEpisodes > 0 && maxKnown >= existing.totalEpisodes) {
        nextStatus = 'completed';
      } else if (maxKnown > 0 && existing.watchStatus === 'plan_to_watch') {
        nextStatus = 'watching';
      }

      if (existing.resumeEpisode && existing.resumeEpisode <= maxKnown) {
        clearEpisodeProgressLocal(anilistId, existing.resumeEpisode);
      }

      if (!user) {
        setEntries((prev) => {
          const next = prev.map((e) =>
            e.anilistId === anilistId
              ? {
                  ...e,
                  currentEpisode: maxKnown,
                  watchStatus: nextStatus,
                  resumeEpisode:
                    e.resumeEpisode && e.resumeEpisode <= maxKnown ? 0 : e.resumeEpisode,
                  resumeSeconds:
                    e.resumeEpisode && e.resumeEpisode <= maxKnown ? 0 : e.resumeSeconds,
                  updatedAtMs: Date.now(),
                }
              : e
          );
          saveLocalWatchlist(next);
          return next;
        });
        return;
      }

      const path = `users/${user.uid}/watchlist/${anilistId}`;
      const docRef = doc(db, `users/${user.uid}/watchlist`, String(anilistId));
      try {
        await updateDoc(docRef, {
          currentEpisode: maxKnown,
          watchStatus: nextStatus,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [entryMap, user]
  );

  const updatePlaybackProgress = useCallback(
    async (
      anilistId: number,
      episode: number,
      seconds: number,
      duration: number,
      flushNow = false
    ) => {
      const cleanEp = clampInt(episode, 1, 5000);
      const cleanSec = clampInt(seconds, 0, 86400);
      const cleanDur = clampInt(duration, 0, 86400);
      const now = Date.now();

      if (cleanSec < 5) {
        clearEpisodeProgressLocal(anilistId, cleanEp);
      } else {
        saveEpisodeProgressLocal({
          anilistId,
          episode: cleanEp,
          seconds: cleanSec,
          duration: cleanDur,
          updatedAtMs: now,
        });
      }

      const existing = entryMap.get(anilistId);
      const resumeEpVal = cleanSec >= 5 ? cleanEp : 0;
      const resumeSecVal = cleanSec >= 5 ? cleanSec : 0;
      const resumeDurVal = cleanSec >= 5 ? cleanDur : 0;

      const throttleMap = user ? lastCloudProgressSyncRef.current : lastLocalProgressSyncRef.current;
      const last = throttleMap[anilistId];
      const elapsed = last ? now - last.timeMs : Infinity;
      const unchanged = last && last.ep === resumeEpVal && Math.abs(last.sec - resumeSecVal) < 2;
      if (unchanged) return;
      if (!flushNow && elapsed < 25000) return;

      throttleMap[anilistId] = {
        timeMs: now,
        sec: resumeSecVal,
        ep: resumeEpVal,
      };

      if (cleanSec >= 5) {
        recordRecentlyWatched(anilistId, cleanEp);
      }

      if (!existing) return;

      if (!user) {
        setEntries((prev) => {
          const next = prev.map((e) =>
            e.anilistId === anilistId
              ? {
                  ...e,
                  resumeEpisode: resumeEpVal,
                  resumeSeconds: resumeSecVal,
                  resumeDuration: resumeDurVal,
                  updatedAtMs: now,
                }
              : e
          );
          saveLocalWatchlist(next);
          return next;
        });
        return;
      }

      const path = `users/${user.uid}/watchlist/${anilistId}`;
      const docRef = doc(db, `users/${user.uid}/watchlist`, String(anilistId));
      try {
        await updateDoc(docRef, {
          resumeEpisode: resumeEpVal,
          resumeSeconds: resumeSecVal,
          resumeDuration: resumeDurVal,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [entryMap, user]
  );

  const removeEntry = useCallback(
    async (anilistId: number) => {
      if (!user) {
        setEntries((prev) => {
          const next = prev.filter((e) => e.anilistId !== anilistId);
          saveLocalWatchlist(next);
          return next;
        });
        return;
      }

      const path = `users/${user.uid}/watchlist/${anilistId}`;
      const docRef = doc(db, `users/${user.uid}/watchlist`, String(anilistId));
      try {
        await deleteDoc(docRef);
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [user]
  );

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferences>) => {
      const next: UserPreferences = {
        preferredLang: patch.preferredLang ?? preferences.preferredLang,
        autoplay: patch.autoplay ?? preferences.autoplay,
        malUsername:
          patch.malUsername !== undefined
            ? patch.malUsername.trim().slice(0, 64)
            : preferences.malUsername || '',
      };
      setPreferences(next);
      saveLocalPreferences(next);

      if (!user) return;
      const path = `users/${user.uid}`;
      const userDocRef = doc(db, 'users', user.uid);
      try {
        await updateDoc(userDocRef, {
          preferredLang: next.preferredLang,
          autoplay: next.autoplay,
          malUsername: next.malUsername || '',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [preferences, user]
  );

  const importEntries = useCallback(
    async (
      rawItems: Array<Partial<WatchlistEntry> & { anilistId: number }>,
      mode: 'merge' | 'overwrite' = 'merge'
    ) => {
      const ownerId = user ? user.uid : 'local';
      const cleaned = rawItems
        .filter((item) => item && typeof item.anilistId === 'number' && item.anilistId > 0)
        .map((item) => {
          const existing = entryMap.get(item.anilistId);
          const mergedItem: WatchlistEntry =
            existing && mode === 'merge'
              ? {
                  ...existing,
                  malId: item.malId || existing.malId || 0,
                  currentEpisode: Math.max(existing.currentEpisode, item.currentEpisode ?? 0),
                  rating: existing.rating > 0 ? existing.rating : item.rating ?? 0,
                  notes: existing.notes || item.notes || '',
                  watchStatus:
                    existing.watchStatus === 'completed'
                      ? 'completed'
                      : item.watchStatus || existing.watchStatus,
                }
              : ({
                  ...item,
                  ownerId,
                  createdAtMs: existing?.createdAtMs || Date.now(),
                  updatedAtMs: Date.now(),
                } as WatchlistEntry);
          return sanitizeWatchlistEntry(mergedItem, ownerId);
        });

      if (!user) {
        setEntries((prev) => {
          const map = new Map(prev.map((e) => [e.anilistId, e]));
          for (const item of cleaned) {
            map.set(item.anilistId, item);
          }
          const merged = Array.from(map.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
          saveLocalWatchlist(merged);
          return merged;
        });
        return cleaned.length;
      }

      const watchlistPath = `users/${user.uid}/watchlist`;
      try {
        for (let i = 0; i < cleaned.length; i += 400) {
          const chunk = cleaned.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const item of chunk) {
            const ref = doc(db, watchlistPath, String(item.anilistId));
            const existing = entryMap.get(item.anilistId);
            if (!existing) {
              batch.set(ref, {
                ownerId: user.uid,
                anilistId: item.anilistId,
                malId: item.malId || 0,
                title: item.title,
                titleRomaji: item.titleRomaji,
                coverImage: item.coverImage,
                bannerImage: item.bannerImage,
                format: item.format,
                releaseStatus: item.releaseStatus,
                watchStatus: item.watchStatus,
                currentEpisode: item.currentEpisode,
                totalEpisodes: item.totalEpisodes,
                rating: item.rating,
                preferredLang: item.preferredLang,
                notes: item.notes,
                genres: item.genres,
                nextAiringEpisode: item.nextAiringEpisode,
                nextAiringAt: item.nextAiringAt,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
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
    [entryMap, user]
  );

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setToastError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sign-in failed.';
      if (!message.includes('popup-closed-by-user')) {
        setToastError(message);
      }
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

  const clearToastError = useCallback(() => setToastError(null), []);

  return {
    user,
    authReady,
    authBusy,
    loadingCloud,
    entries,
    entryMap,
    preferences,
    toastError,
    clearToastError,
    upsertEntry,
    trackMedia,
    updateEpisodeProgress,
    updatePlaybackProgress,
    removeEntry,
    updatePreferences,
    importEntries,
    signInWithGoogle,
    signOutUser,
  };
}
