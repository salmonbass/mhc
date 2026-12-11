import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  clampChapterNum,
  clearLocalMangaLibrary,
  createMangaEntryFromAniList,
  createMangaEntryFromSearch,
  loadLocalMangaLibrary,
  resolveMangaStatusForChapter,
  saveLocalMangaLibrary,
  sanitizeMangaEntry,
} from '../lib/mangaStorage';
import { clampInt, sanitizeCollections } from '../lib/storage';
import type { AniListMangaMedia, MangaEntry, MangaReadStatus, MangaSearchResult } from '../types/manga';

const toMillis = (val: unknown, fallback = 0): number => {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return fallback;
};

function docToMangaEntry(d: Record<string, unknown>, uid: string, pendingWriteFallbackMs = 0): MangaEntry {
  const nowFallback = pendingWriteFallbackMs || Date.now();
  return sanitizeMangaEntry(
    {
      ownerId: String(d.ownerId || uid),
      mangaKey: String(d.mangaKey || ''),
      anilistId: Number(d.anilistId || 0),
      malId: Number(d.malId || 0),
      sourceId: String(d.sourceId || 'weebcentral'),
      sourceMangaId: String(d.sourceMangaId || ''),
      sourceUrl: String(d.sourceUrl || ''),
      title: String(d.title || ''),
      titleRomaji: String(d.titleRomaji || ''),
      coverImage: String(d.coverImage || ''),
      bannerImage: String(d.bannerImage || ''),
      format: String(d.format || 'MANGA'),
      releaseStatus: String(d.releaseStatus || 'RELEASING'),
      readStatus: (d.readStatus as MangaReadStatus) || 'reading',
      currentChapter: Number(d.currentChapter || 0),
      totalChapters: Number(d.totalChapters || 0),
      rating: Number(d.rating || 0),
      notes: String(d.notes || ''),
      genres: Array.isArray(d.genres) ? (d.genres as string[]) : [],
      collections: sanitizeCollections(d.collections),
      resumeChapterId: String(d.resumeChapterId || ''),
      resumeChapterNum: Number(d.resumeChapterNum || 0),
      resumePage: Number(d.resumePage || 0),
      resumeTotalPages: Number(d.resumeTotalPages || 0),
      createdAtMs: toMillis(d.createdAt, nowFallback),
      updatedAtMs: Math.max(pendingWriteFallbackMs, toMillis(d.updatedAt, nowFallback)),
    },
    uid
  );
}

function mangaToMutableFields(clean: MangaEntry) {
  return {
    anilistId: clean.anilistId || 0,
    malId: clean.malId || 0,
    sourceId: clean.sourceId,
    sourceMangaId: clean.sourceMangaId,
    sourceUrl: clean.sourceUrl || '',
    title: clean.title,
    titleRomaji: clean.titleRomaji,
    coverImage: clean.coverImage,
    bannerImage: clean.bannerImage,
    format: clean.format,
    releaseStatus: clean.releaseStatus,
    readStatus: clean.readStatus,
    currentChapter: clean.currentChapter,
    totalChapters: clean.totalChapters,
    rating: clean.rating,
    notes: clean.notes,
    genres: clean.genres,
    collections: sanitizeCollections(clean.collections),
    resumeChapterId: clean.resumeChapterId || '',
    resumeChapterNum: clean.resumeChapterNum || 0,
    resumePage: clean.resumePage || 0,
    resumeTotalPages: clean.resumeTotalPages || 0,
    updatedAt: serverTimestamp(),
  };
}

function mangaToCreateDoc(clean: MangaEntry, uid: string) {
  return {
    ownerId: uid,
    mangaKey: clean.mangaKey,
    ...mangaToMutableFields(clean),
    createdAt: serverTimestamp(),
  };
}

export function useMangaLibrary(user: User | null, authReady: boolean) {
  const [mangaEntries, setMangaEntries] = useState<MangaEntry[]>(() => loadLocalMangaLibrary());
  const [loadingMangaCloud, setLoadingMangaCloud] = useState(false);
  const migratedUidRef = useRef<string | null>(null);
  const lastPageSyncRef = useRef<Record<string, { timeMs: number; page: number; ch: string }>>({});

  const commitLocalManga = useCallback((updater: (prev: MangaEntry[]) => MangaEntry[]) => {
    setMangaEntries((prev) => {
      const next = updater(prev);
      saveLocalMangaLibrary(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      migratedUidRef.current = null;
      setMangaEntries(loadLocalMangaLibrary());
      setLoadingMangaCloud(false);
      return;
    }

    setLoadingMangaCloud(true);
    const mangalistPath = `users/${user.uid}/mangalist`;
    return onSnapshot(
      query(collection(db, mangalistPath), where('ownerId', '==', user.uid)),
      async (snapshot) => {
        let maxServerMs = Date.now();
        for (const docSnap of snapshot.docs) {
          if (!docSnap.metadata.hasPendingWrites) {
            const ts = toMillis(docSnap.data({ serverTimestamps: 'estimate' }).updatedAt, 0);
            if (ts > maxServerMs) maxServerMs = ts;
          }
        }
        const cloudEntries = snapshot.docs.map((docSnap) =>
          docToMangaEntry(
            docSnap.data({ serverTimestamps: 'estimate' }),
            user.uid,
            docSnap.metadata.hasPendingWrites ? maxServerMs + 1 : 0
          )
        );

        if (migratedUidRef.current !== user.uid) {
          migratedUidRef.current = user.uid;
          const localGuest = loadLocalMangaLibrary();
          if (localGuest.length > 0) {
            const existingKeys = new Set(cloudEntries.map((e) => e.mangaKey));
            const toMigrate = localGuest.filter((item) => !existingKeys.has(item.mangaKey));
            if (toMigrate.length > 0) {
              try {
                for (let i = 0; i < toMigrate.length; i += 400) {
                  const batch = writeBatch(db);
                  for (const item of toMigrate.slice(i, i + 400)) {
                    const clean = sanitizeMangaEntry(item, user.uid);
                    batch.set(doc(db, mangalistPath, clean.mangaKey), mangaToCreateDoc(clean, user.uid));
                  }
                  await batch.commit();
                }
              } catch (err) {
                handleFirestoreError(err, OperationType.WRITE, mangalistPath);
              }
            }
            clearLocalMangaLibrary();
          }
        }

        cloudEntries.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        setMangaEntries(cloudEntries);
        setLoadingMangaCloud(false);
      },
      (error) => {
        setLoadingMangaCloud(false);
        handleFirestoreError(error, OperationType.LIST, mangalistPath);
      }
    );
  }, [authReady, user]);

  const mangaEntryMap = useMemo(
    () => new Map(mangaEntries.map((item) => [item.mangaKey, item])),
    [mangaEntries]
  );
  const mangaByAnilistMap = useMemo(() => {
    const map = new Map<number, MangaEntry>();
    for (const item of mangaEntries) {
      if (item.anilistId > 0) map.set(item.anilistId, item);
    }
    return map;
  }, [mangaEntries]);

  const mangaByMalMap = useMemo(() => {
    const map = new Map<number, MangaEntry>();
    for (const item of mangaEntries) {
      if (item.malId && item.malId > 0) map.set(item.malId, item);
    }
    return map;
  }, [mangaEntries]);

  const mangaEntryMapRef = useRef(mangaEntryMap);
  mangaEntryMapRef.current = mangaEntryMap;
  const mangaByAnilistMapRef = useRef(mangaByAnilistMap);
  mangaByAnilistMapRef.current = mangaByAnilistMap;
  const mangaByMalMapRef = useRef(mangaByMalMap);
  mangaByMalMapRef.current = mangaByMalMap;

  const upsertMangaEntry = useCallback(
    async (rawEntry: MangaEntry) => {
      const clean = sanitizeMangaEntry(rawEntry, user ? user.uid : 'local');
      if (!user) {
        commitLocalManga((prev) => {
          const exists = prev.some((e) => e.mangaKey === clean.mangaKey);
          return exists
            ? prev.map((e) => (e.mangaKey === clean.mangaKey ? { ...clean, updatedAtMs: Date.now() } : e))
            : [{ ...clean, createdAtMs: Date.now(), updatedAtMs: Date.now() }, ...prev];
        });
        return clean;
      }

      const path = `users/${user.uid}/mangalist/${clean.mangaKey}`;
      const docRef = doc(db, `users/${user.uid}/mangalist`, clean.mangaKey);
      const existing = mangaEntryMapRef.current.get(clean.mangaKey);
      try {
        if (!existing) await setDoc(docRef, mangaToCreateDoc(clean, user.uid));
        else await updateDoc(docRef, mangaToMutableFields(clean));
      } catch (err) {
        handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, path);
      }
      return clean;
    },
    [commitLocalManga, user]
  );

  const trackAniListManga = useCallback(
    async (media: AniListMangaMedia, options?: { readStatus?: MangaReadStatus; currentChapter?: number }) => {
      const existing = mangaByAnilistMap.get(media.id);
      const entry = existing
        ? {
            ...existing,
            malId: media.idMal ?? existing.malId ?? 0,
            title: media.title.english || media.title.romaji || existing.title,
            coverImage: media.coverImage.extraLarge || media.coverImage.large || existing.coverImage,
            bannerImage: media.bannerImage || existing.bannerImage,
            totalChapters: media.chapters ?? existing.totalChapters,
            readStatus: options?.readStatus ?? existing.readStatus,
            currentChapter: options?.currentChapter ?? existing.currentChapter,
          }
        : createMangaEntryFromAniList(media, user ? user.uid : 'local', options);
      return upsertMangaEntry(entry);
    },
    [mangaByAnilistMap, upsertMangaEntry, user]
  );

  const trackSourceManga = useCallback(
    async (item: MangaSearchResult, options?: { readStatus?: MangaReadStatus; currentChapter?: number }) => {
      let existing: MangaEntry | undefined;
      for (const e of mangaEntryMapRef.current.values()) {
        if (
          (e.sourceId === item.sourceId && e.sourceMangaId === item.sourceMangaId) ||
          (item.sourceUrl && e.sourceUrl === item.sourceUrl)
        ) {
          existing = e;
          break;
        }
      }
      const entry = existing
        ? {
            ...existing,
            title: item.title || existing.title,
            coverImage: item.coverImage || existing.coverImage,
            readStatus: options?.readStatus ?? existing.readStatus,
          }
        : createMangaEntryFromSearch(item, user ? user.uid : 'local', options);
      return upsertMangaEntry(entry);
    },
    [upsertMangaEntry, user]
  );

  const updateChapterProgress = useCallback(
    async (mangaKey: string, nextChapter: number) => {
      const existing = mangaEntryMapRef.current.get(mangaKey);
      if (!existing) return;

      const clampedCh = clampChapterNum(nextChapter);
      const maxKnown = existing.totalChapters > 0 ? Math.min(clampedCh, existing.totalChapters) : clampedCh;
      const nextStatus = resolveMangaStatusForChapter(existing.readStatus, maxKnown, existing.totalChapters);

      if (maxKnown === existing.currentChapter && nextStatus === existing.readStatus) {
        return;
      }

      if (!user) {
        commitLocalManga((prev) =>
          prev.map((e) =>
            e.mangaKey === mangaKey
              ? { ...e, currentChapter: maxKnown, readStatus: nextStatus, updatedAtMs: Date.now() }
              : e
          )
        );
        return;
      }

      const path = `users/${user.uid}/mangalist/${mangaKey}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/mangalist`, mangaKey), {
          currentChapter: maxKnown,
          readStatus: nextStatus,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [commitLocalManga, user]
  );

  const updateMangaTotalChapters = useCallback(
    async (mangaKey: string, totalChapters: number) => {
      const existing = mangaEntryMapRef.current.get(mangaKey);
      const cleanTotal = clampInt(totalChapters, 0, 10000);
      if (!existing || cleanTotal <= 0) return;

      const shouldFillCompleted = existing.readStatus === 'completed' && existing.currentChapter < cleanTotal;
      if (existing.totalChapters === cleanTotal && !shouldFillCompleted) return;

      const nextChapter = shouldFillCompleted ? cleanTotal : existing.currentChapter;
      if (!user) {
        commitLocalManga((prev) =>
          prev.map((e) =>
            e.mangaKey === mangaKey
              ? { ...e, totalChapters: cleanTotal, currentChapter: nextChapter, updatedAtMs: Date.now() }
              : e
          )
        );
        return;
      }

      const path = `users/${user.uid}/mangalist/${mangaKey}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/mangalist`, mangaKey), {
          totalChapters: cleanTotal,
          ...(shouldFillCompleted ? { currentChapter: cleanTotal } : {}),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [commitLocalManga, user]
  );

  const updateReadingProgress = useCallback(
    async (
      mangaKey: string,
      chapterId: string,
      chapterNumber: number,
      page: number,
      totalPages: number,
      flushNow = false
    ) => {
      const existing = mangaEntryMapRef.current.get(mangaKey);
      if (!existing || existing.readStatus === 'completed') return;

      const cleanPage = clampInt(page, 0, 2000);
      const cleanTotal = clampInt(totalPages, 0, 2000);
      const cleanChNum = clampChapterNum(chapterNumber);
      const now = Date.now();
      const prev = lastPageSyncRef.current[mangaKey];
      if (!flushNow && prev && prev.ch === chapterId && prev.page === cleanPage) return;
      if (!flushNow && prev && now - prev.timeMs < 4000) return;
      lastPageSyncRef.current[mangaKey] = { timeMs: now, page: cleanPage, ch: chapterId };

      const bumpedChapter = Math.max(existing.currentChapter, cleanChNum);
      const nextStatus = resolveMangaStatusForChapter(existing.readStatus, bumpedChapter, existing.totalChapters);

      if (!user) {
        commitLocalManga((list) =>
          list.map((e) =>
            e.mangaKey === mangaKey
              ? {
                  ...e,
                  currentChapter: bumpedChapter,
                  readStatus: nextStatus,
                  resumeChapterId: chapterId.slice(0, 240),
                  resumeChapterNum: cleanChNum,
                  resumePage: cleanPage,
                  resumeTotalPages: cleanTotal,
                  updatedAtMs: now,
                }
              : e
          )
        );
        return;
      }

      const path = `users/${user.uid}/mangalist/${mangaKey}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/mangalist`, mangaKey), {
          currentChapter: bumpedChapter,
          readStatus: nextStatus,
          resumeChapterId: chapterId.slice(0, 240),
          resumeChapterNum: cleanChNum,
          resumePage: cleanPage,
          resumeTotalPages: cleanTotal,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [commitLocalManga, user]
  );

  const removeMangaEntry = useCallback(
    async (mangaKey: string) => {
      if (!user) {
        commitLocalManga((prev) => prev.filter((e) => e.mangaKey !== mangaKey));
        return;
      }
      const path = `users/${user.uid}/mangalist/${mangaKey}`;
      try {
        await deleteDoc(doc(db, `users/${user.uid}/mangalist`, mangaKey));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [commitLocalManga, user]
  );

  const importMangaEntries = useCallback(
    async (rawItems: Array<Partial<MangaEntry> & { mangaKey: string }>, mode: 'merge' | 'overwrite' = 'merge') => {
      const ownerId = user ? user.uid : 'local';
      const cleaned = rawItems
        .filter((item) => item && typeof item.mangaKey === 'string' && item.mangaKey.trim().length > 0)
        .map((item) => {
          const existing =
            (item.malId ? mangaByMalMapRef.current.get(item.malId) : undefined) ||
            (item.anilistId ? mangaByAnilistMapRef.current.get(item.anilistId) : undefined) ||
            mangaEntryMapRef.current.get(item.mangaKey);

          const mergedItem: MangaEntry = existing
            ? {
                ...existing,
                anilistId: existing.anilistId || item.anilistId || 0,
                malId: item.malId || existing.malId || 0,
                totalChapters: Math.max(existing.totalChapters, item.totalChapters ?? 0),
                coverImage: existing.coverImage || item.coverImage || '',
                bannerImage: existing.bannerImage || item.bannerImage || '',
                ...(mode === 'merge'
                  ? {
                      currentChapter: Math.max(existing.currentChapter, item.currentChapter ?? 0),
                      rating: existing.rating > 0 ? existing.rating : item.rating ?? 0,
                      notes: existing.notes || item.notes || '',
                      readStatus: existing.readStatus === 'completed' ? 'completed' : item.readStatus || existing.readStatus,
                    }
                  : {
                      readStatus: item.readStatus || existing.readStatus,
                      currentChapter: item.currentChapter ?? existing.currentChapter,
                      rating: item.rating ?? existing.rating,
                      notes: item.notes ?? existing.notes,
                    }),
                updatedAtMs: Date.now(),
              }
            : ({
                ...item,
                ownerId,
                sourceId: item.sourceId || 'weebcentral',
                sourceMangaId: item.sourceMangaId || '',
                sourceUrl: item.sourceUrl || '',
                createdAtMs: Date.now(),
                updatedAtMs: Date.now(),
              } as MangaEntry);

          return sanitizeMangaEntry(mergedItem, ownerId);
        });

      if (!user) {
        commitLocalManga((prev) => {
          const map = new Map(prev.map((e) => [e.mangaKey, e]));
          for (const item of cleaned) map.set(item.mangaKey, item);
          return Array.from(map.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        });
        return cleaned.length;
      }

      const mangalistPath = `users/${user.uid}/mangalist`;
      try {
        for (let i = 0; i < cleaned.length; i += 400) {
          const batch = writeBatch(db);
          for (const item of cleaned.slice(i, i + 400)) {
            const ref = doc(db, mangalistPath, item.mangaKey);
            if (!mangaEntryMapRef.current.has(item.mangaKey)) {
              batch.set(ref, mangaToCreateDoc(item, user.uid));
            } else {
              batch.update(ref, mangaToMutableFields(item));
            }
          }
          await batch.commit();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, mangalistPath);
      }
      return cleaned.length;
    },
    [commitLocalManga, user]
  );

  return {
    mangaEntries,
    mangaEntryMap,
    mangaByAnilistMap,
    mangaByMalMap,
    loadingMangaCloud,
    upsertMangaEntry,
    trackAniListManga,
    trackSourceManga,
    updateChapterProgress,
    updateMangaTotalChapters,
    updateReadingProgress,
    removeMangaEntry,
    importMangaEntries,
  };
}
