import { useEffect, useState } from 'react';
import type { AudioTrack } from '../types/anime';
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

interface StreamSourcesResponse {
  available?: boolean;
  provider: string;
  lang: AudioTrack;
  quality: string;
  durationSeconds: number;
  segmentCount: number;
  segments: Array<{ token: string; duration: number }>;
  subtitle?: { token: string; label: string; lang: string; format: 'vtt' | 'srt' } | null;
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
let lastDownloadError: { key: string; message: string } | null = null;

export function makeOfflineEpisodeKey(anilistId: number, episode: number, lang: AudioTrack): string {
  return `${anilistId}:${episode}:${lang}`;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 100 * 1024 * 1024 ? 0 : 1)} MB`;
}

function emitOfflineChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_EVENT));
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

export async function listOfflineEpisodes(): Promise<OfflineEpisodeMeta[]> {
  try {
    const db = await openOfflineDb();
    return await new Promise<OfflineEpisodeMeta[]>((resolve, reject) => {
      const tx = db.transaction(STORE_EPISODES, 'readonly');
      const req = tx.objectStore(STORE_EPISODES).getAll();
      req.onsuccess = () => {
        const list = ((req.result || []) as OfflineEpisodeMeta[]).sort((a, b) => b.downloadedAtMs - a.downloadedAtMs);
        resolve(list);
      };
      req.onerror = () => reject(req.error || new Error('Failed to read offline episodes.'));
      tx.oncomplete = () => db.close();
    });
  } catch {
    return [];
  }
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
  emitOfflineChange();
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
  emitOfflineChange();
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
  emitOfflineChange();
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

    const srcRes = await fetch(`/api/stream/sources?${query.toString()}`, { signal: controller.signal });
    const srcJson = (await srcRes.json()) as StreamSourcesResponse;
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
        emitOfflineChange();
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

export function useOfflineLibrary() {
  const [episodes, setEpisodes] = useState<OfflineEpisodeMeta[]>([]);
  const [tasks, setTasks] = useState<OfflineDownloadTask[]>(() => Array.from(activeDownloads.values()));
  const [downloadError, setDownloadError] = useState<{ key: string; message: string } | null>(lastDownloadError);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      setTasks(Array.from(activeDownloads.values()).map((t) => ({ ...t })));
      setDownloadError(lastDownloadError ? { ...lastDownloadError } : null);
      void listOfflineEpisodes().then((list) => {
        if (active) setEpisodes(list);
      });
    };

    refresh();
    window.addEventListener(OFFLINE_EVENT, refresh);
    return () => {
      active = false;
      window.removeEventListener(OFFLINE_EVENT, refresh);
    };
  }, []);

  return { episodes, tasks, downloadError };
}
