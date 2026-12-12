import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { serverTimestamp } from 'firebase/firestore';
import {
  batchWriteCloudDocs,
  deleteCloudDoc,
  subscribeUserCollection,
  toMillis,
  updateCloudFields,
  writeCloudDoc,
} from '../lib/firestoreSync';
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

const mangaToCreateDoc = (clean: MangaEntry, uid: string) => ({
  ownerId: uid,
  mangaKey: clean.mangaKey,
  ...mangaToMutableFields(clean),
  createdAt: serverTimestamp(),
});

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

    return subscribeUserCollection<MangaEntry>({
      collectionPath: `users/${user.uid}/mangalist`,
      uid: user.uid,
      mapDoc: docToMangaEntry,
      loadLocal: loadLocalMangaLibrary,
      clearLocal: clearLocalMangaLibrary,
      sanitizeItem: sanitizeMangaEntry,
      getKey: (item) => item.mangaKey,
      toCreateDoc: mangaToCreateDoc,
      migratedUidRef,
      onEntries: setMangaEntries,
      onLoading: setLoadingMangaCloud,
    });
  }, [authReady, user]);

  const mangaEntryMap = useMemo(() => new Map(mangaEntries.map((item) => [item.mangaKey, item])), [mangaEntries]);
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

  const patchLocalManga = useCallback(
    (mangaKey: string, patch: Partial<MangaEntry>) => {
      commitLocalManga((prev) =>
        prev.map((e) => (e.mangaKey === mangaKey ? { ...e, ...patch, updatedAtMs: Date.now() } : e))
      );
    },
    [commitLocalManga]
  );

  const upsertMangaEntry = useCallback(
    async (rawEntry: MangaEntry) => {
      const clean = sanitizeMangaEntry(rawEntry, user ? user.uid : 'local');
      if (!user) {
        commitLocalManga((prev) =>
          prev.some((e) => e.mangaKey === clean.mangaKey)
            ? prev.map((e) => (e.mangaKey === clean.mangaKey ? { ...clean, updatedAtMs: Date.now() } : e))
            : [{ ...clean, createdAtMs: Date.now(), updatedAtMs: Date.now() }, ...prev]
        );
        return clean;
      }
      const existing = mangaEntryMapRef.current.get(clean.mangaKey);
      await writeCloudDoc(
        `users/${user.uid}/mangalist`,
        clean.mangaKey,
        Boolean(existing),
        mangaToCreateDoc(clean, user.uid),
        mangaToMutableFields(clean)
      );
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
      if (maxKnown === existing.currentChapter && nextStatus === existing.readStatus) return;

      const patch = { currentChapter: maxKnown, readStatus: nextStatus };
      if (!user) return patchLocalManga(mangaKey, patch);
      await updateCloudFields(`users/${user.uid}/mangalist`, mangaKey, patch);
    },
    [patchLocalManga, user]
  );

  const updateMangaTotalChapters = useCallback(
    async (mangaKey: string, totalChapters: number) => {
      const existing = mangaEntryMapRef.current.get(mangaKey);
      const cleanTotal = clampInt(totalChapters, 0, 10000);
      if (!existing || cleanTotal <= 0) return;

      const shouldFillCompleted = existing.readStatus === 'completed' && existing.currentChapter < cleanTotal;
      if (existing.totalChapters === cleanTotal && !shouldFillCompleted) return;

      const patch = {
        totalChapters: cleanTotal,
        ...(shouldFillCompleted ? { currentChapter: cleanTotal } : {}),
      };
      if (!user) return patchLocalManga(mangaKey, patch);
      await updateCloudFields(`users/${user.uid}/mangalist`, mangaKey, patch);
    },
    [patchLocalManga, user]
  );

  const updateReadingProgress = useCallback(
    async (mangaKey: string, chapterId: string, chapterNumber: number, page: number, totalPages: number, flushNow = false) => {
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
      const patch = {
        currentChapter: bumpedChapter,
        readStatus: resolveMangaStatusForChapter(existing.readStatus, bumpedChapter, existing.totalChapters),
        resumeChapterId: chapterId.slice(0, 240),
        resumeChapterNum: cleanChNum,
        resumePage: cleanPage,
        resumeTotalPages: cleanTotal,
      };
      if (!user) return patchLocalManga(mangaKey, patch);
      await updateCloudFields(`users/${user.uid}/mangalist`, mangaKey, patch);
    },
    [patchLocalManga, user]
  );

  const removeMangaEntry = useCallback(
    async (mangaKey: string) => {
      if (!user) {
        commitLocalManga((prev) => prev.filter((e) => e.mangaKey !== mangaKey));
        return;
      }
      await deleteCloudDoc(`users/${user.uid}/mangalist`, mangaKey);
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

      await batchWriteCloudDocs(
        `users/${user.uid}/mangalist`,
        cleaned,
        (item) => item.mangaKey,
        (item) => mangaEntryMapRef.current.has(item.mangaKey),
        (item) => mangaToCreateDoc(item, user.uid),
        mangaToMutableFields
      );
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
