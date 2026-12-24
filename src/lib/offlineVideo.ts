import { useEffect, useState } from 'react';
import type { AudioTrack, StreamChapter, VideoQuality } from '../types/anime';
import { safeReadJson } from './apiShared';
import { TsToMp4Builder } from './mp4Muxer';

export interface OfflineEpisodeMeta {
  key: string;
  anilistId: number;
  episode: number;
  lang: AudioTrack;
  title: string;
  coverImage: string;
  bannerImage: string;
  totalEpisodes: number;
  provider: string;
  quality: string;
  durationSeconds: number;
  byteSize: number;
  subtitleVtt?: string;
  subtitleLabel?: string;
  chapters?: StreamChapter[];
  downloadedAtMs: number;
}

export interface OfflineDownloadTask {
  key: string;
  anilistId: number;
  episode: number;
  lang: AudioTrack;
  title: string;
  phase: 'resolving' | 'downloading' | 'packing' | 'saving';
  completedSegments: number;
  totalSegments: number;
  bytesDownloaded: number;
}

export interface OfflineQueueItem {
  key: string;
  anilistId: number;
  episode: number;
  lang: AudioTrack;
  server?: string;
  quality?: VideoQuality;
  title: string;
  coverImage: string;
  bannerImage: string;
  totalEpisodes: number;
}

export interface StreamSourcesResponse {
  available?: boolean;
  provider: string;
  lang: AudioTrack;
  quality: string;
  availableQualities?: string[];
  durationSeconds: number;
  segmentCount: number;
  hlsUrl?: string;
  chapters?: StreamChapter[];
  segments: Array<{ token: string; duration: number }>;
  subtitle?: { token: string; url?: string; label: string; lang: string; format: 'vtt' | 'srt' } | null;
  error?: string;
}

const DB_NAME = 'mhc_offline_v1';
const DB_VERSION = 1;
const STORE_EPISODES = 'episodes';
const STORE_BLOBS = 'blobs';
const DOWNLOAD_CONCURRENCY = 4;
const OFFLINE_EVENT = 'mhc-offline-library-change';

const activeDownloads = new Map<string, OfflineDownloadTask>();
const abortControllers = new Map<string, AbortController>();
const pendingQueue: OfflineQueueItem[] = [];
let queueRunning = false;
let lastDownloadError: { key: string; message: string } | null = null;

export function makeOfflineEpisodeKey(anilistId: number, episode: number, lang: AudioTrack): string {
  return `${anilistId}:${episode}:${lang}`;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 100 * 1024 * 1024 ? 0 : 1)} MB`;
}

export function isWifiFriendlyForPreload(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (navigator.onLine === false) return false;
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; type?: string; effectiveType?: string };
  };
  const conn = nav.connection;
  if (conn?.saveData) return false;
  if (conn?.type === 'cellular' || conn?.type === 'none') return false;
  return true;
}

let cachedEpisodes: OfflineEpisodeMeta[] | null = null;
let episodesInFlight: Promise<OfflineEpisodeMeta[]> | null = null;
let throttledVideoEmitTimer: number | null = null;
let lastVideoProgressEmitMs = 0;

function dispatchOfflineEvent(episodesDirty: boolean): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_EVENT, { detail: { episodesDirty } }));
  }
}

function emitOfflineChange(episodesDirty = false, immediate = true): void {
  if (episodesDirty) {
    cachedEpisodes = null;
    episodesInFlight = null;
  }
  if (immediate || episodesDirty) {
    if (throttledVideoEmitTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(throttledVideoEmitTimer);
      throttledVideoEmitTimer = null;
    }
    lastVideoProgressEmitMs = Date.now();
    dispatchOfflineEvent(episodesDirty);
    return;
  }
  const now = Date.now();
  const elapsed = now - lastVideoProgressEmitMs;
  if (elapsed >= 150) {
    lastVideoProgressEmitMs = now;
    dispatchOfflineEvent(false);
    return;
  }
  if (throttledVideoEmitTimer === null && typeof window !== 'undefined') {
    throttledVideoEmitTimer = window.setTimeout(() => {
      throttledVideoEmitTimer = null;
      lastVideoProgressEmitMs = Date.now();
      dispatchOfflineEvent(false);
    }, Math.max(20, 150 - elapsed));
  }
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Offline storage (IndexedDB) is unavailable in this browser context.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_EPISODES)) {
        db.createObjectStore(STORE_EPISODES, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline storage.'));
  });
}

export async function listOfflineEpisodes(forceRefresh = false): Promise<OfflineEpisodeMeta[]> {
  if (!forceRefresh && cachedEpisodes !== null) return cachedEpisodes;
  if (!forceRefresh && episodesInFlight) return episodesInFlight;
  const load = (async () => {
    try {
      const db = await openOfflineDb();
      const list = await new Promise<OfflineEpisodeMeta[]>((resolve, reject) => {
        const tx = db.transaction(STORE_EPISODES, 'readonly');
        const req = tx.objectStore(STORE_EPISODES).getAll();
        req.onsuccess = () => {
          const sorted = ((req.result || []) as OfflineEpisodeMeta[]).sort((a, b) => b.downloadedAtMs - a.downloadedAtMs);
          resolve(sorted);
        };
        req.onerror = () => reject(req.error || new Error('Failed to read offline episodes.'));
        tx.oncomplete = () => db.close();
      });
      cachedEpisodes = list;
      return list;
    } catch {
      cachedEpisodes = cachedEpisodes ?? [];
      return cachedEpisodes;
    } finally {
      episodesInFlight = null;
    }
  })();
  episodesInFlight = load;
  return load;
}

export async function getOfflineEpisodeBlob(key: string): Promise<Blob | null> {
  try {
    const db = await openOfflineDb();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).get(key);
      req.onsuccess = () => resolve((req.result as { blob?: Blob } | undefined)?.blob || null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

async function saveOfflineEpisode(meta: OfflineEpisodeMeta, blob: Blob): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    void navigator.storage.persist().catch(() => {});
  }
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_BLOBS, STORE_EPISODES], 'readwrite');
    tx.objectStore(STORE_BLOBS).put({ key: meta.key, blob });
    tx.objectStore(STORE_EPISODES).put(meta);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed saving offline video. Browser storage may be full.'));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error || new Error('Offline save was aborted. Browser storage may be full.'));
    };
  });
  emitOfflineChange(true, true);
}

export async function deleteOfflineEpisode(key: string): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_BLOBS, STORE_EPISODES], 'readwrite');
    tx.objectStore(STORE_BLOBS).delete(key);
    tx.objectStore(STORE_EPISODES).delete(key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to remove offline episode.'));
    };
  });
  emitOfflineChange(true, true);
}

export async function deleteOfflineEpisodeForShow(anilistId: number, episode: number): Promise<void> {
  const all = await listOfflineEpisodes();
  const matches = all.filter((ep) => ep.anilistId === anilistId && ep.episode === episode);
  for (const item of matches) {
    await deleteOfflineEpisode(item.key);
  }
}

export async function clearAllOfflineEpisodes(): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_BLOBS, STORE_EPISODES], 'readwrite');
    tx.objectStore(STORE_BLOBS).clear();
    tx.objectStore(STORE_EPISODES).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to clear offline library.'));
    };
  });
  emitOfflineChange(true, true);
}

export async function exportOfflineMp4File(meta: OfflineEpisodeMeta): Promise<void> {
  const blob = await getOfflineEpisodeBlob(meta.key);
  if (!blob) throw new Error('Offline video data is missing.');
  const safeBase = (meta.title || `anime-${meta.anilistId}`)
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const epStr = String(meta.episode).padStart(2, '0');
  const filename = `${safeBase || 'mhc'}-ep${epStr}-${meta.lang}.mp4`;
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
  }
}

export async function fetchDirectStreamInfo(opts: {
  anilistId: number;
  episode: number;
  lang: AudioTrack;
  server?: string;
  quality?: VideoQuality;
  signal?: AbortSignal;
}): Promise<StreamSourcesResponse> {
  const query = new URLSearchParams({
    id: String(opts.anilistId),
    ep: String(opts.episode),
    lang: opts.lang,
    mode: 'live',
  });
  if (opts.server && opts.server !== 'auto') query.set('server', opts.server);
  if (opts.quality && opts.quality !== 'auto') query.set('quality', opts.quality);
  const res = await fetch(`/api/stream/sources?${query.toString()}`, { signal: opts.signal });
  const json = await safeReadJson<StreamSourcesResponse>(res, 'Direct stream');
  if (!res.ok || !json.hlsUrl) {
    throw new Error(json.error || `Direct stream unavailable (${res.status}).`);
  }
  return json;
}

async function fetchSegmentWithRetry(token: string, signal: AbortSignal): Promise<Uint8Array> {
  let attempt = 0;
  while (true) {
    try {
      const res = await fetch(`/api/stream/segment?token=${encodeURIComponent(token)}`, { signal });
      if (!res.ok) throw new Error(`Segment failed (${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      if (signal.aborted) throw err;
      attempt += 1;
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
}

export function cancelOfflineDownload(key: string): void {
  const ctrl = abortControllers.get(key);
  if (ctrl) ctrl.abort();
  abortControllers.delete(key);
  activeDownloads.delete(key);
  const qIdx = pendingQueue.findIndex((item) => item.key === key);
  if (qIdx >= 0) pendingQueue.splice(qIdx, 1);
  emitOfflineChange();
}

export function cancelOfflineQueueItem(key: string): void {
  const qIdx = pendingQueue.findIndex((item) => item.key === key);
  if (qIdx >= 0) {
    pendingQueue.splice(qIdx, 1);
    emitOfflineChange();
  }
}

export function clearOfflineQueue(): void {
  pendingQueue.length = 0;
  emitOfflineChange();
}

export function clearOfflineDownloadError(): void {
  lastDownloadError = null;
  emitOfflineChange();
}

export async function startOfflineEpisodeDownload(opts: {
  anilistId: number;
  episode: number;
  lang: AudioTrack;
  server?: string;
  quality?: VideoQuality;
  title: string;
  coverImage: string;
  bannerImage: string;
  totalEpisodes: number;
}): Promise<OfflineEpisodeMeta> {
  const key = makeOfflineEpisodeKey(opts.anilistId, opts.episode, opts.lang);
  if (activeDownloads.has(key)) {
    throw new Error('This episode is already downloading.');
  }

  lastDownloadError = null;
  const controller = new AbortController();
  abortControllers.set(key, controller);

  const task: OfflineDownloadTask = {
    key,
    anilistId: opts.anilistId,
    episode: opts.episode,
    lang: opts.lang,
    title: opts.title,
    phase: 'resolving',
    completedSegments: 0,
    totalSegments: 0,
    bytesDownloaded: 0,
  };
  activeDownloads.set(key, task);
  emitOfflineChange();

  try {
    const query = new URLSearchParams({
      id: String(opts.anilistId),
      ep: String(opts.episode),
      lang: opts.lang,
    });
    if (opts.server && opts.server !== 'auto') query.set('server', opts.server);
    if (opts.quality && opts.quality !== 'auto') query.set('quality', opts.quality);

    const srcRes = await fetch(`/api/stream/sources?${query.toString()}`, { signal: controller.signal });
    const srcJson = await safeReadJson<StreamSourcesResponse>(srcRes, 'Offline stream lookup');
    if (!srcRes.ok || !srcJson.segments?.length) {
      throw new Error(srcJson.error || `Could not find downloadable stream (${srcRes.status}).`);
    }

    task.phase = 'downloading';
    task.totalSegments = srcJson.segments.length;
    emitOfflineChange();

    let subtitleVtt: string | undefined;
    let subtitleLabel: string | undefined;
    if (srcJson.subtitle?.token) {
      try {
        const subRes = await fetch(`/api/stream/subtitle?token=${encodeURIComponent(srcJson.subtitle.token)}`, {
          signal: controller.signal,
        });
        if (subRes.ok) {
          subtitleVtt = await subRes.text();
          subtitleLabel = srcJson.subtitle.label || 'English';
        }
      } catch {
        // Optional subtitle track failure shouldn't abort video download
      }
    }

    const builder = new TsToMp4Builder();
    const pendingMux = new Map<number, Uint8Array>();
    let nextToMux = 0;
    let cursor = 0;

    const flushReadyMux = () => {
      while (pendingMux.has(nextToMux)) {
        const segBytes = pendingMux.get(nextToMux)!;
        pendingMux.delete(nextToMux);
        builder.pushSegment(segBytes);
        nextToMux += 1;
      }
    };

    const workers = Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, srcJson.segments.length) }, async () => {
      while (cursor < srcJson.segments.length) {
        if (controller.signal.aborted) return;
        const idx = cursor;
        cursor += 1;
        const seg = srcJson.segments[idx];
        const bytes = await fetchSegmentWithRetry(seg.token, controller.signal);
        if (controller.signal.aborted) return;
        pendingMux.set(idx, bytes);
        flushReadyMux();
        task.completedSegments += 1;
        task.bytesDownloaded += bytes.length;
        emitOfflineChange(false, false);
      }
    });

    await Promise.all(workers);
    if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    flushReadyMux();

    task.phase = 'packing';
    emitOfflineChange();
    const { blob, durationSeconds } = builder.finalize();

    task.phase = 'saving';
    emitOfflineChange();

    const meta: OfflineEpisodeMeta = {
      key,
      anilistId: opts.anilistId,
      episode: opts.episode,
      lang: opts.lang,
      title: opts.title,
      coverImage: opts.coverImage,
      bannerImage: opts.bannerImage,
      totalEpisodes: opts.totalEpisodes,
      provider: srcJson.provider,
      quality: srcJson.quality || 'auto',
      durationSeconds: durationSeconds || srcJson.durationSeconds || 0,
      byteSize: blob.size,
      subtitleVtt,
      subtitleLabel,
      chapters: Array.isArray(srcJson.chapters) ? srcJson.chapters : [],
      downloadedAtMs: Date.now(),
    };
    await saveOfflineEpisode(meta, blob);
    return meta;
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'AbortError')) {
      lastDownloadError = {
        key,
        message: err instanceof Error ? err.message : 'Download failed. Please try another server or check connection.',
      };
    }
    throw err;
  } finally {
    abortControllers.delete(key);
    activeDownloads.delete(key);
    emitOfflineChange();
  }
}

async function processDownloadQueue(): Promise<void> {
  if (queueRunning) return;
  queueRunning = true;
  try {
    while (pendingQueue.length > 0) {
      const next = pendingQueue.shift();
      emitOfflineChange();
      if (!next) continue;
      if (activeDownloads.has(next.key)) continue;
      try {
        await startOfflineEpisodeDownload(next);
      } catch {
        // Keep moving through remaining queued episodes
      }
    }
  } finally {
    queueRunning = false;
    emitOfflineChange();
  }
}

export async function enqueueBatchOfflineDownloads(
  items: Array<Omit<OfflineQueueItem, 'key'>>
): Promise<number> {
  const existing = await listOfflineEpisodes();
  const savedKeys = new Set(existing.map((e) => e.key));
  let added = 0;

  for (const item of items) {
    const key = makeOfflineEpisodeKey(item.anilistId, item.episode, item.lang);
    if (savedKeys.has(key) || activeDownloads.has(key) || pendingQueue.some((q) => q.key === key)) {
      continue;
    }
    pendingQueue.push({ ...item, key });
    added += 1;
  }

  if (added > 0) {
    emitOfflineChange();
    void processDownloadQueue();
  }
  return added;
}

export function useOfflineLibrary() {
  const [episodes, setEpisodes] = useState<OfflineEpisodeMeta[]>(() => cachedEpisodes ?? []);
  const [tasks, setTasks] = useState<OfflineDownloadTask[]>(() => Array.from(activeDownloads.values()));
  const [queue, setQueue] = useState<OfflineQueueItem[]>(() => [...pendingQueue]);
  const [downloadError, setDownloadError] = useState<{ key: string; message: string } | null>(lastDownloadError);

  useEffect(() => {
    let active = true;
    const syncEpisodes = (forceRefresh: boolean) => {
      void listOfflineEpisodes(forceRefresh).then((list) => {
        if (active) setEpisodes(list);
      });
    };
    const refresh = (ev?: Event) => {
      setTasks(Array.from(activeDownloads.values()).map((t) => ({ ...t })));
      setQueue(pendingQueue.map((q) => ({ ...q })));
      setDownloadError(lastDownloadError ? { ...lastDownloadError } : null);
      const dirty = Boolean((ev as CustomEvent<{ episodesDirty?: boolean }> | undefined)?.detail?.episodesDirty);
      if (dirty || cachedEpisodes === null) {
        syncEpisodes(dirty);
      } else {
        setEpisodes(cachedEpisodes);
      }
    };

    refresh();
    window.addEventListener(OFFLINE_EVENT, refresh);
    return () => {
      active = false;
      window.removeEventListener(OFFLINE_EVENT, refresh);
    };
  }, []);

  return { episodes, tasks, queue, downloadError };
}
