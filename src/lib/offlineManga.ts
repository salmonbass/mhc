import { useEffect, useState } from 'react';
import { fetchMangaChapterPages } from './mangaApi';
import { formatByteSize } from './offlineVideo';
import type { MangaPageImage } from '../types/manga';

export interface OfflineMangaChapterMeta {
  key: string;
  mangaKey: string;
  anilistId?: number;
  title: string;
  coverImage: string;
  sourceId: string;
  sourceMangaId: string;
  sourceUrl: string;
  baseUrl?: string;
  chapterId: string;
  chapterTitle: string;
  chapterNumber: number;
  totalChapters: number;
  pageCount: number;
  byteSize: number;
  downloadedAtMs: number;
}

export interface OfflineMangaDownloadTask {
  key: string;
  mangaKey: string;
  chapterId: string;
  chapterTitle: string;
  chapterNumber: number;
  title: string;
  phase: 'resolving' | 'downloading' | 'saving';
  completedPages: number;
  totalPages: number;
  bytesDownloaded: number;
}

export interface OfflineMangaQueueItem {
  key: string;
  mangaKey: string;
  anilistId?: number;
  title: string;
  coverImage: string;
  sourceId: string;
  sourceMangaId: string;
  sourceUrl: string;
  baseUrl?: string;
  chapterId: string;
  chapterTitle: string;
  chapterNumber: number;
  totalChapters: number;
}

const DB_NAME = 'mhc_offline_manga_v1';
const DB_VERSION = 1;
const STORE_CHAPTERS = 'chapters';
const STORE_PAGES = 'chapter_pages';
const DOWNLOAD_CONCURRENCY = 3;
const OFFLINE_MANGA_EVENT = 'mhc-offline-manga-change';

const activeDownloads = new Map<string, OfflineMangaDownloadTask>();
const abortControllers = new Map<string, AbortController>();
const pendingQueue: OfflineMangaQueueItem[] = [];
let queueRunning = false;
let lastDownloadError: { key: string; mangaKey: string; message: string } | null = null;
let cachedChapters: OfflineMangaChapterMeta[] | null = null;
let chaptersInFlight: Promise<OfflineMangaChapterMeta[]> | null = null;
let throttledEmitTimer: number | null = null;
let lastProgressEmitMs = 0;

export { formatByteSize };

export function makeOfflineMangaChapterKey(mangaKey: string, chapterId: string): string {
  return `${mangaKey}::${chapterId}`;
}

function dispatchOfflineMangaEvent(chaptersDirty: boolean): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_MANGA_EVENT, { detail: { chaptersDirty } }));
  }
}

function emitOfflineMangaChange(chaptersDirty = false, immediate = true): void {
  if (chaptersDirty) {
    cachedChapters = null;
    chaptersInFlight = null;
  }
  if (immediate || chaptersDirty) {
    if (throttledEmitTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(throttledEmitTimer);
      throttledEmitTimer = null;
    }
    lastProgressEmitMs = Date.now();
    dispatchOfflineMangaEvent(chaptersDirty);
    return;
  }
  const now = Date.now();
  const elapsed = now - lastProgressEmitMs;
  if (elapsed >= 150) {
    lastProgressEmitMs = now;
    dispatchOfflineMangaEvent(false);
    return;
  }
  if (throttledEmitTimer === null && typeof window !== 'undefined') {
    throttledEmitTimer = window.setTimeout(() => {
      throttledEmitTimer = null;
      lastProgressEmitMs = Date.now();
      dispatchOfflineMangaEvent(false);
    }, Math.max(20, 150 - elapsed));
  }
}

function openOfflineMangaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Offline manga storage (IndexedDB) is unavailable in this browser context.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CHAPTERS)) {
        const chStore = db.createObjectStore(STORE_CHAPTERS, { keyPath: 'key' });
        chStore.createIndex('mangaKey', 'mangaKey', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PAGES)) {
        db.createObjectStore(STORE_PAGES, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline manga storage.'));
  });
}

export async function listOfflineMangaChapters(forceRefresh = false): Promise<OfflineMangaChapterMeta[]> {
  if (!forceRefresh && cachedChapters !== null) return cachedChapters;
  if (!forceRefresh && chaptersInFlight) return chaptersInFlight;
  const load = (async () => {
    try {
      const db = await openOfflineMangaDb();
      const list = await new Promise<OfflineMangaChapterMeta[]>((resolve, reject) => {
        const tx = db.transaction(STORE_CHAPTERS, 'readonly');
        const req = tx.objectStore(STORE_CHAPTERS).getAll();
        req.onsuccess = () => {
          const sorted = ((req.result || []) as OfflineMangaChapterMeta[]).sort(
            (a, b) => b.downloadedAtMs - a.downloadedAtMs
          );
          resolve(sorted);
        };
        req.onerror = () => reject(req.error || new Error('Failed to read offline manga chapters.'));
        tx.oncomplete = () => db.close();
      });
      cachedChapters = list;
      return list;
    } catch {
      cachedChapters = cachedChapters ?? [];
      return cachedChapters;
    } finally {
      chaptersInFlight = null;
    }
  })();
  chaptersInFlight = load;
  return load;
}

export async function getOfflineMangaChapterBlobs(key: string): Promise<Blob[] | null> {
  try {
    const db = await openOfflineMangaDb();
    return await new Promise<Blob[] | null>((resolve, reject) => {
      const tx = db.transaction(STORE_PAGES, 'readonly');
      const req = tx.objectStore(STORE_PAGES).get(key);
      req.onsuccess = () => {
        const rec = req.result as { blobs?: Blob[] } | undefined;
        resolve(Array.isArray(rec?.blobs) && rec.blobs.length > 0 ? rec.blobs : null);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function getOfflineMangaChapter(
  mangaKey: string,
  chapterId: string,
  chapterNumber?: number
): Promise<{ meta: OfflineMangaChapterMeta; blobs: Blob[] } | null> {
  const all = await listOfflineMangaChapters();
  const exactKey = makeOfflineMangaChapterKey(mangaKey, chapterId);
  const meta =
    all.find((c) => c.key === exactKey) ||
    (chapterNumber !== undefined && chapterNumber > 0
      ? all.find(
          (c) =>
            c.mangaKey === mangaKey &&
            Math.abs(c.chapterNumber - chapterNumber) < 0.05
        )
      : undefined);

  if (!meta) return null;
  const blobs = await getOfflineMangaChapterBlobs(meta.key);
  if (!blobs || blobs.length === 0) return null;
  return { meta, blobs };
}

export function createOfflinePageUrls(blobs: Blob[]): {
  pages: MangaPageImage[];
  revoke: () => void;
} {
  const urls: string[] = [];
  const pages: MangaPageImage[] = blobs.map((blob, index) => {
    const url = URL.createObjectURL(blob);
    urls.push(url);
    return { index, url };
  });
  let revoked = false;
  return {
    pages,
    revoke: () => {
      if (revoked) return;
      revoked = true;
      for (const u of urls) {
        URL.revokeObjectURL(u);
      }
    },
  };
}

async function saveOfflineMangaChapter(meta: OfflineMangaChapterMeta, blobs: Blob[]): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    void navigator.storage.persist().catch(() => {});
  }
  const db = await openOfflineMangaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PAGES, STORE_CHAPTERS], 'readwrite');
    tx.objectStore(STORE_PAGES).put({ key: meta.key, blobs });
    tx.objectStore(STORE_CHAPTERS).put(meta);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed saving offline chapter. Browser storage may be full.'));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error || new Error('Offline manga save aborted. Browser storage may be full.'));
    };
  });
  emitOfflineMangaChange(true, true);
}

export async function deleteOfflineMangaChapter(key: string): Promise<void> {
  const db = await openOfflineMangaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PAGES, STORE_CHAPTERS], 'readwrite');
    tx.objectStore(STORE_PAGES).delete(key);
    tx.objectStore(STORE_CHAPTERS).delete(key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed removing offline chapter.'));
    };
  });
  emitOfflineMangaChange(true, true);
}

export async function deleteOfflineMangaSeries(mangaKey: string): Promise<void> {
  const all = await listOfflineMangaChapters();
  const matches = all.filter((c) => c.mangaKey === mangaKey);
  if (matches.length === 0) return;
  const db = await openOfflineMangaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PAGES, STORE_CHAPTERS], 'readwrite');
    const pStore = tx.objectStore(STORE_PAGES);
    const cStore = tx.objectStore(STORE_CHAPTERS);
    for (const item of matches) {
      pStore.delete(item.key);
      cStore.delete(item.key);
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed removing offline series chapters.'));
    };
  });
  emitOfflineMangaChange(true, true);
}

export async function clearAllOfflineMangaChapters(): Promise<void> {
  const db = await openOfflineMangaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PAGES, STORE_CHAPTERS], 'readwrite');
    tx.objectStore(STORE_PAGES).clear();
    tx.objectStore(STORE_CHAPTERS).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed clearing offline manga storage.'));
    };
  });
  emitOfflineMangaChange(true, true);
}

async function fetchPageBlobWithRetry(url: string, signal: AbortSignal): Promise<Blob> {
  let attempt = 0;
  while (true) {
    try {
      const res = await fetch(url, { signal, referrerPolicy: 'no-referrer' });
      if (!res.ok) {
        throw new Error(`Page image returned HTTP ${res.status}`);
      }
      const blob = await res.blob();
      if (!blob || blob.size === 0) {
        throw new Error('Page image was empty.');
      }
      return blob;
    } catch (err) {
      if (signal.aborted) throw err;
      attempt += 1;
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
}

export function cancelOfflineMangaDownload(key: string): void {
  const ctrl = abortControllers.get(key);
  if (ctrl) ctrl.abort();
  abortControllers.delete(key);
  activeDownloads.delete(key);
  const qIdx = pendingQueue.findIndex((item) => item.key === key);
  if (qIdx >= 0) pendingQueue.splice(qIdx, 1);
  emitOfflineMangaChange();
}

export function cancelOfflineMangaQueueItem(key: string): void {
  const qIdx = pendingQueue.findIndex((item) => item.key === key);
  if (qIdx >= 0) {
    pendingQueue.splice(qIdx, 1);
    emitOfflineMangaChange();
  }
}

export function clearOfflineMangaQueue(): void {
  pendingQueue.length = 0;
  emitOfflineMangaChange();
}

export function clearOfflineMangaError(): void {
  lastDownloadError = null;
  emitOfflineMangaChange();
}

export async function startOfflineMangaChapterDownload(
  opts: Omit<OfflineMangaQueueItem, 'key'>
): Promise<OfflineMangaChapterMeta> {
  const key = makeOfflineMangaChapterKey(opts.mangaKey, opts.chapterId);
  if (activeDownloads.has(key)) {
    throw new Error('This chapter is already downloading.');
  }

  lastDownloadError = null;
  const controller = new AbortController();
  abortControllers.set(key, controller);

  const task: OfflineMangaDownloadTask = {
    key,
    mangaKey: opts.mangaKey,
    chapterId: opts.chapterId,
    chapterTitle: opts.chapterTitle,
    chapterNumber: opts.chapterNumber,
    title: opts.title,
    phase: 'resolving',
    completedPages: 0,
    totalPages: 0,
    bytesDownloaded: 0,
  };
  activeDownloads.set(key, task);
  emitOfflineMangaChange();

  try {
    const chUrl = opts.chapterId.startsWith('http') ? opts.chapterId : undefined;
    const pagesRes = await fetchMangaChapterPages(
      opts.sourceId,
      opts.chapterId,
      chUrl,
      opts.baseUrl
    );
    if (controller.signal.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }
    if (pagesRes.sourceBlocked || !pagesRes.pages?.length) {
      throw new Error(pagesRes.warning || 'No downloadable pages found for this chapter.');
    }

    const orderedUrls = [...pagesRes.pages]
      .sort((a, b) => a.index - b.index)
      .map((p) => p.url);

    task.phase = 'downloading';
    task.totalPages = orderedUrls.length;
    emitOfflineMangaChange();

    const pageBlobs: Blob[] = new Array(orderedUrls.length);
    let cursor = 0;

    const workers = Array.from(
      { length: Math.min(DOWNLOAD_CONCURRENCY, orderedUrls.length) },
      async () => {
        while (cursor < orderedUrls.length) {
          if (controller.signal.aborted) return;
          const idx = cursor;
          cursor += 1;
          const blob = await fetchPageBlobWithRetry(orderedUrls[idx], controller.signal);
          if (controller.signal.aborted) return;
          pageBlobs[idx] = blob;
          task.completedPages += 1;
          task.bytesDownloaded += blob.size;
          emitOfflineMangaChange(false, false);
        }
      }
    );

    await Promise.all(workers);
    if (controller.signal.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }

    task.phase = 'saving';
    emitOfflineMangaChange();

    const totalBytes = pageBlobs.reduce((sum, b) => sum + (b?.size || 0), 0);
    const meta: OfflineMangaChapterMeta = {
      key,
      mangaKey: opts.mangaKey,
      anilistId: opts.anilistId,
      title: opts.title,
      coverImage: opts.coverImage,
      sourceId: opts.sourceId,
      sourceMangaId: opts.sourceMangaId,
      sourceUrl: opts.sourceUrl,
      baseUrl: opts.baseUrl,
      chapterId: opts.chapterId,
      chapterTitle: opts.chapterTitle,
      chapterNumber: opts.chapterNumber,
      totalChapters: opts.totalChapters,
      pageCount: pageBlobs.length,
      byteSize: totalBytes,
      downloadedAtMs: Date.now(),
    };

    await saveOfflineMangaChapter(meta, pageBlobs);
    return meta;
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'AbortError')) {
      lastDownloadError = {
        key,
        mangaKey: opts.mangaKey,
        message:
          err instanceof Error
            ? err.message
            : 'Chapter download failed. Check your connection or switch source.',
      };
    }
    throw err;
  } finally {
    abortControllers.delete(key);
    activeDownloads.delete(key);
    emitOfflineMangaChange();
  }
}

async function processMangaDownloadQueue(): Promise<void> {
  if (queueRunning) return;
  queueRunning = true;
  try {
    while (pendingQueue.length > 0) {
      const next = pendingQueue.shift();
      emitOfflineMangaChange();
      if (!next) continue;
      if (activeDownloads.has(next.key)) continue;
      try {
        await startOfflineMangaChapterDownload(next);
      } catch {
        // Continue remaining queued chapters even if one fails
      }
    }
  } finally {
    queueRunning = false;
    emitOfflineMangaChange();
  }
}

export async function enqueueBatchOfflineMangaDownloads(
  items: Array<Omit<OfflineMangaQueueItem, 'key'>>
): Promise<number> {
  const existing = await listOfflineMangaChapters();
  const savedKeys = new Set(existing.map((c) => c.key));
  let added = 0;

  for (const item of items) {
    const key = makeOfflineMangaChapterKey(item.mangaKey, item.chapterId);
    if (
      savedKeys.has(key) ||
      activeDownloads.has(key) ||
      pendingQueue.some((q) => q.key === key)
    ) {
      continue;
    }
    pendingQueue.push({ ...item, key });
    added += 1;
  }

  if (added > 0) {
    emitOfflineMangaChange();
    void processMangaDownloadQueue();
  }
  return added;
}

export function useOfflineMangaLibrary() {
  const [chapters, setChapters] = useState<OfflineMangaChapterMeta[]>(() => cachedChapters ?? []);
  const [tasks, setTasks] = useState<OfflineMangaDownloadTask[]>(() =>
    Array.from(activeDownloads.values())
  );
  const [queue, setQueue] = useState<OfflineMangaQueueItem[]>(() => [...pendingQueue]);
  const [downloadError, setDownloadError] = useState<{
    key: string;
    mangaKey: string;
    message: string;
  } | null>(lastDownloadError);

  useEffect(() => {
    let active = true;
    const syncChapters = (forceRefresh: boolean) => {
      void listOfflineMangaChapters(forceRefresh).then((list) => {
        if (active) setChapters(list);
      });
    };
    const refresh = (ev?: Event) => {
      setTasks(Array.from(activeDownloads.values()).map((t) => ({ ...t })));
      setQueue(pendingQueue.map((q) => ({ ...q })));
      setDownloadError(lastDownloadError ? { ...lastDownloadError } : null);
      const dirty = Boolean((ev as CustomEvent<{ chaptersDirty?: boolean }> | undefined)?.detail?.chaptersDirty);
      if (dirty || cachedChapters === null) {
        syncChapters(dirty);
      } else {
        setChapters(cachedChapters);
      }
    };

    refresh();
    window.addEventListener(OFFLINE_MANGA_EVENT, refresh);
    return () => {
      active = false;
      window.removeEventListener(OFFLINE_MANGA_EVENT, refresh);
    };
  }, []);

  return { chapters, tasks, queue, downloadError };
}
