import type {
  AniListMedia,
  AudioTrack,
  EpisodeProgressRecord,
  NavTab,
  TheaterSession,
  UserPreferences,
  VideoQuality,
  WatchStatus,
  WatchlistEntry,
} from '../types/anime';
import { getDisplayTitle } from './anilist';

const LOCAL_WATCHLIST_KEY = 'kiroku_local_watchlist_v1';
const LOCAL_PREFS_KEY = 'kiroku_local_prefs_v1';
const LOCAL_EP_PROGRESS_KEY = 'mhc_episode_progress_v1';
const LOCAL_THEATER_SESSION_KEY = 'mhc_last_theater_v1';
const LOCAL_RECENTLY_WATCHED_KEY = 'mhc_recently_watched_v1';
const LOCAL_DISMISSED_RECENT_KEY = 'mhc_dismissed_recent_v1';

export interface RecentlyWatchedRecord {
  anilistId: number;
  episode: number;
  watchedAtMs: number;
}

export const WATCH_STATUS_LABELS: Record<WatchStatus, string> = {
  watching: 'Watching',
  plan_to_watch: 'Plan to Watch',
  completed: 'Completed',
  on_hold: 'On Hold',
  dropped: 'Dropped',
};

export const WATCH_STATUS_OPTIONS: WatchStatus[] = ['watching', 'plan_to_watch', 'completed', 'on_hold', 'dropped'];
const VALID_STATUSES = WATCH_STATUS_OPTIONS;

export const clampText = (value: string, maxLen: number): string => value.trim().slice(0, maxLen);

export function clampInt(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : min;
}

export function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeJsonStorage(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted environments
  }
}

export function removeStorageKey(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export function getNextEpisodeForEntry(entry: WatchlistEntry): number {
  const maxAired = entry.nextAiringEpisode > 1 ? entry.nextAiringEpisode - 1 : entry.totalEpisodes;
  const rawNext = Math.max(1, entry.currentEpisode + 1);
  return maxAired > 0 ? Math.min(maxAired, rawNext) : rawNext;
}

export function resolveStatusForEpisode(currentStatus: WatchStatus, episode: number, totalEpisodes: number): WatchStatus {
  if (totalEpisodes > 0 && episode >= totalEpisodes) return 'completed';
  if (episode > 0 && currentStatus === 'plan_to_watch') return 'watching';
  return currentStatus;
}

const VALID_QUALITIES: VideoQuality[] = ['auto', '1080p', '720p', '480p'];

export function sanitizeCollections(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 10) break;
  }
  return out;
}

export function sanitizeGenres(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
    .slice(0, 10)
    .map((g) => g.trim().slice(0, 60));
}

export const sanitizeQuality = (raw: unknown): VideoQuality =>
  VALID_QUALITIES.includes(raw as VideoQuality) ? (raw as VideoQuality) : 'auto';

export function sanitizeWatchlistEntry(entry: WatchlistEntry, ownerId: string): WatchlistEntry {
  const watchStatus: WatchStatus = VALID_STATUSES.includes(entry.watchStatus) ? entry.watchStatus : 'watching';
  const totalEpisodes = clampInt(entry.totalEpisodes, 0, 5000);
  const rawCurrent = clampInt(entry.currentEpisode, 0, 5000);
  return {
    ownerId,
    anilistId: clampInt(entry.anilistId, 1, 999999999),
    malId: entry.malId ? clampInt(entry.malId, 0, 999999999) : 0,
    title: clampText(entry.title || `Anime #${entry.anilistId}`, 240) || `Anime #${entry.anilistId}`,
    titleRomaji: clampText(entry.titleRomaji || '', 240),
    coverImage: clampText(entry.coverImage || '', 500),
    bannerImage: clampText(entry.bannerImage || '', 500),
    format: clampText(entry.format || 'TV', 40),
    releaseStatus: clampText(entry.releaseStatus || 'FINISHED', 40),
    watchStatus,
    currentEpisode: watchStatus === 'completed' && totalEpisodes > 0 ? totalEpisodes : rawCurrent,
    totalEpisodes,
    rating: clampInt(entry.rating, 0, 10),
    preferredLang: entry.preferredLang === 'dub' ? 'dub' : 'sub',
    notes: (entry.notes || '').slice(0, 1000),
    genres: sanitizeGenres(entry.genres),
    collections: sanitizeCollections(entry.collections),
    nextAiringEpisode: clampInt(entry.nextAiringEpisode, 0, 5000),
    nextAiringAt: clampInt(entry.nextAiringAt, 0, 9999999999),
    resumeEpisode: clampInt(entry.resumeEpisode ?? 0, 0, 5000),
    resumeSeconds: clampInt(entry.resumeSeconds ?? 0, 0, 86400),
    resumeDuration: clampInt(entry.resumeDuration ?? 0, 0, 86400),
    createdAtMs: typeof entry.createdAtMs === 'number' && Number.isFinite(entry.createdAtMs) ? entry.createdAtMs : 0,
    updatedAtMs: typeof entry.updatedAtMs === 'number' && Number.isFinite(entry.updatedAtMs) ? entry.updatedAtMs : 0,
  };
}

export function createEntryFromMedia(
  media: AniListMedia,
  ownerId: string,
  options?: { watchStatus?: WatchStatus; currentEpisode?: number; preferredLang?: AudioTrack }
): WatchlistEntry {
  const now = Date.now();
  const totalEpisodes = media.episodes ?? 0;
  const currentEpisode = options?.currentEpisode ?? 0;
  return sanitizeWatchlistEntry(
    {
      ownerId,
      anilistId: media.id,
      malId: media.idMal ?? 0,
      title: getDisplayTitle(media),
      titleRomaji: media.title.romaji || '',
      coverImage: media.coverImage.extraLarge || media.coverImage.large || media.coverImage.medium || '',
      bannerImage: media.bannerImage || '',
      format: media.format || 'TV',
      releaseStatus: media.status || 'FINISHED',
      watchStatus: options?.watchStatus ?? (totalEpisodes > 0 && currentEpisode >= totalEpisodes ? 'completed' : 'watching'),
      currentEpisode,
      totalEpisodes,
      rating: 0,
      preferredLang: options?.preferredLang ?? 'sub',
      notes: '',
      genres: media.genres || [],
      nextAiringEpisode: media.nextAiringEpisode?.episode ?? 0,
      nextAiringAt: media.nextAiringEpisode?.airingAt ?? 0,
      createdAtMs: now,
      updatedAtMs: now,
    },
    ownerId
  );
}

export function loadLocalWatchlist(): WatchlistEntry[] {
  const parsed = readJsonStorage<WatchlistEntry[]>(LOCAL_WATCHLIST_KEY, []);
  return Array.isArray(parsed) ? parsed.map((item) => sanitizeWatchlistEntry(item, 'local')) : [];
}

export const saveLocalWatchlist = (entries: WatchlistEntry[]) => writeJsonStorage(LOCAL_WATCHLIST_KEY, entries);

export const clearLocalWatchlist = () => removeStorageKey(LOCAL_WATCHLIST_KEY);

export function loadLocalPreferences(): UserPreferences {
  const parsed = readJsonStorage<Partial<UserPreferences>>(LOCAL_PREFS_KEY, {});
  return {
    preferredLang: parsed.preferredLang === 'dub' ? 'dub' : 'sub',
    autoplay: typeof parsed.autoplay === 'boolean' ? parsed.autoplay : true,
    malUsername: typeof parsed.malUsername === 'string' ? parsed.malUsername.slice(0, 64) : '',
    preferredQuality: sanitizeQuality(parsed.preferredQuality),
    autoCleanOffline: Boolean(parsed.autoCleanOffline),
    autoPreloadNext: Boolean(parsed.autoPreloadNext),
    autoSkipIntro: Boolean(parsed.autoSkipIntro),
  };
}

export const saveLocalPreferences = (prefs: UserPreferences) => writeJsonStorage(LOCAL_PREFS_KEY, prefs);

export function formatTimestamp(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

let cachedEpProgressMap: Record<string, EpisodeProgressRecord> | null = null;
let cachedRecentMap: Record<number, RecentlyWatchedRecord> | null = null;
let cachedDismissedMap: Record<number, number> | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === LOCAL_EP_PROGRESS_KEY) cachedEpProgressMap = null;
    else if (e.key === LOCAL_RECENTLY_WATCHED_KEY) cachedRecentMap = null;
    else if (e.key === LOCAL_DISMISSED_RECENT_KEY) cachedDismissedMap = null;
  });
}

export function loadEpisodeProgressMap(): Record<string, EpisodeProgressRecord> {
  if (cachedEpProgressMap) return cachedEpProgressMap;
  const parsed = readJsonStorage<Record<string, Partial<EpisodeProgressRecord>>>(LOCAL_EP_PROGRESS_KEY, {});
  if (!parsed || typeof parsed !== 'object') {
    cachedEpProgressMap = {};
    return cachedEpProgressMap;
  }
  const clean: Record<string, EpisodeProgressRecord> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (!v || typeof v.anilistId !== 'number' || typeof v.episode !== 'number') continue;
    const seconds = clampInt(Number(v.seconds || 0), 0, 86400);
    if (seconds < 5) continue;
    clean[k] = {
      anilistId: clampInt(v.anilistId, 1, 999999999),
      episode: clampInt(v.episode, 1, 5000),
      seconds,
      duration: clampInt(Number(v.duration || 0), 0, 86400),
      updatedAtMs: typeof v.updatedAtMs === 'number' && Number.isFinite(v.updatedAtMs) ? v.updatedAtMs : 0,
    };
  }
  cachedEpProgressMap = clean;
  return clean;
}

let epProgressPersistTimer: number | null = null;
let epProgressFlushBound = false;

function flushEpisodeProgressStorage(): void {
  if (epProgressPersistTimer !== null) {
    window.clearTimeout(epProgressPersistTimer);
    epProgressPersistTimer = null;
  }
  if (cachedEpProgressMap) {
    writeJsonStorage(LOCAL_EP_PROGRESS_KEY, cachedEpProgressMap);
  }
}

function scheduleEpisodeProgressFlush(): void {
  if (typeof window === 'undefined') return;
  if (!epProgressFlushBound) {
    epProgressFlushBound = true;
    window.addEventListener('pagehide', flushEpisodeProgressStorage);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushEpisodeProgressStorage();
    });
  }
  if (epProgressPersistTimer !== null) return;
  epProgressPersistTimer = window.setTimeout(flushEpisodeProgressStorage, 1500);
}

export function saveEpisodeProgressLocal(record: EpisodeProgressRecord): void {
  const current = loadEpisodeProgressMap();
  const key = `${record.anilistId}:${record.episode}`;
  if (record.seconds < 5) {
    if (!(key in current)) return;
    const next = { ...current };
    delete next[key];
    cachedEpProgressMap = next;
    flushEpisodeProgressStorage();
    return;
  }
  const map: Record<string, EpisodeProgressRecord> = {
    ...current,
    [key]: {
      anilistId: clampInt(record.anilistId, 1, 999999999),
      episode: clampInt(record.episode, 1, 5000),
      seconds: clampInt(record.seconds, 0, 86400),
      duration: clampInt(record.duration, 0, 86400),
      updatedAtMs: record.updatedAtMs || Date.now(),
    },
  };
  if (Object.keys(map).length > 200) {
    const top = Object.entries(map).sort((a, b) => b[1].updatedAtMs - a[1].updatedAtMs).slice(0, 200);
    cachedEpProgressMap = Object.fromEntries(top);
  } else {
    cachedEpProgressMap = map;
  }
  scheduleEpisodeProgressFlush();
}

export function clearEpisodeProgressLocal(anilistId: number, episode: number): void {
  const map = loadEpisodeProgressMap();
  const key = `${anilistId}:${episode}`;
  if (!(key in map)) return;
  const next = { ...map };
  delete next[key];
  cachedEpProgressMap = next;
  flushEpisodeProgressStorage();
}

export function clearShowEpisodeProgressLocal(anilistId: number): void {
  const id = clampInt(anilistId, 1, 999999999);
  const map = loadEpisodeProgressMap();
  let changed = false;
  const next: Record<string, EpisodeProgressRecord> = {};
  for (const [k, v] of Object.entries(map)) {
    if (v.anilistId === id) {
      changed = true;
      continue;
    }
    next[k] = v;
  }
  if (!changed) return;
  cachedEpProgressMap = next;
  flushEpisodeProgressStorage();
}

export function getSavedEpisodeSeconds(anilistId: number, episode: number, entry?: WatchlistEntry): number {
  const localRec = loadEpisodeProgressMap()[`${anilistId}:${episode}`];
  const cloudMatches = Boolean(entry && entry.resumeEpisode === episode && (entry.resumeSeconds ?? 0) >= 5);
  if (cloudMatches && localRec) {
    return (entry!.updatedAtMs || 0) > localRec.updatedAtMs ? entry!.resumeSeconds || 0 : localRec.seconds;
  }
  return localRec?.seconds ?? (cloudMatches ? entry!.resumeSeconds || 0 : 0);
}

export function loadSavedTheaterSession(): { activeTab: NavTab; session: TheaterSession | null } | null {
  const parsed = readJsonStorage<{ activeTab?: NavTab; session?: TheaterSession | null } | null>(LOCAL_THEATER_SESSION_KEY, null);
  if (!parsed) return null;
  const validTabs: NavTab[] = ['watchlist', 'discover', 'airing', 'theater'];
  const activeTab = validTabs.includes(parsed.activeTab as NavTab) ? (parsed.activeTab as NavTab) : 'watchlist';
  if (!parsed.session?.anilistId) return { activeTab, session: null };
  const s = parsed.session;
  return {
    activeTab,
    session: {
      anilistId: clampInt(Number(s.anilistId), 1, 999999999),
      episode: clampInt(Number(s.episode || 1), 1, 5000),
      lang: s.lang === 'dub' ? 'dub' : 'sub',
      autoplay: typeof s.autoplay === 'boolean' ? s.autoplay : true,
      startSeconds: clampInt(Number(s.startSeconds || 0), 0, 86400),
      ...(typeof s.server === 'string' && s.server ? { server: s.server } : {}),
    },
  };
}

export function saveActiveTheaterSession(activeTab: NavTab, session: TheaterSession | null): void {
  if (!session) {
    writeJsonStorage(LOCAL_THEATER_SESSION_KEY, { activeTab, session: null });
    return;
  }
  writeJsonStorage(LOCAL_THEATER_SESSION_KEY, {
    activeTab,
    session: {
      anilistId: session.anilistId,
      episode: session.episode,
      lang: session.lang,
      autoplay: session.autoplay,
      startSeconds: clampInt(session.startSeconds || 0, 0, 86400),
      ...(session.server ? { server: session.server } : {}),
    },
  });
}

export function loadRecentlyWatchedMap(): Record<number, RecentlyWatchedRecord> {
  if (cachedRecentMap) return cachedRecentMap;
  const parsed = readJsonStorage<Record<string, Partial<RecentlyWatchedRecord>>>(LOCAL_RECENTLY_WATCHED_KEY, {});
  if (!parsed || typeof parsed !== 'object') {
    cachedRecentMap = {};
    return cachedRecentMap;
  }
  const clean: Record<number, RecentlyWatchedRecord> = {};
  for (const v of Object.values(parsed)) {
    if (!v || typeof v.anilistId !== 'number') continue;
    const id = clampInt(v.anilistId, 1, 999999999);
    clean[id] = {
      anilistId: id,
      episode: clampInt(Number(v.episode || 1), 1, 5000),
      watchedAtMs: typeof v.watchedAtMs === 'number' && Number.isFinite(v.watchedAtMs) ? v.watchedAtMs : 0,
    };
  }
  cachedRecentMap = clean;
  return clean;
}

export function loadDismissedRecentMap(): Record<number, number> {
  if (cachedDismissedMap) return cachedDismissedMap;
  const parsed = readJsonStorage<Record<string, unknown>>(LOCAL_DISMISSED_RECENT_KEY, {});
  if (!parsed || typeof parsed !== 'object') {
    cachedDismissedMap = {};
    return cachedDismissedMap;
  }
  const clean: Record<number, number> = {};
  for (const [k, v] of Object.entries(parsed)) {
    const id = Number(k);
    const ts = Number(v);
    if (Number.isFinite(id) && id > 0 && Number.isFinite(ts) && ts > 0) clean[clampInt(id, 1, 999999999)] = ts;
  }
  cachedDismissedMap = clean;
  return clean;
}

export function dismissFromRecentlyWatched(anilistId: number, knownRecencyMs = 0): void {
  const id = clampInt(anilistId, 1, 999999999);
  const dismissed = { ...loadDismissedRecentMap() };
  dismissed[id] = Math.max(Date.now(), knownRecencyMs + 60_000);
  cachedDismissedMap = dismissed;
  writeJsonStorage(LOCAL_DISMISSED_RECENT_KEY, dismissed);

  const recent = loadRecentlyWatchedMap();
  if (id in recent) {
    const nextRecent = { ...recent };
    delete nextRecent[id];
    cachedRecentMap = nextRecent;
    writeJsonStorage(LOCAL_RECENTLY_WATCHED_KEY, nextRecent);
  }

  clearShowEpisodeProgressLocal(id);
}

export function recordRecentlyWatched(anilistId: number, episode: number): void {
  const id = clampInt(anilistId, 1, 999999999);
  const map = { ...loadRecentlyWatchedMap() };
  map[id] = { anilistId: id, episode: clampInt(episode, 1, 5000), watchedAtMs: Date.now() };
  const top = Object.values(map).sort((a, b) => b.watchedAtMs - a.watchedAtMs).slice(0, 50);
  const next = Object.fromEntries(top.map((item) => [item.anilistId, item]));
  cachedRecentMap = next;
  writeJsonStorage(LOCAL_RECENTLY_WATCHED_KEY, next);

  const dismissed = loadDismissedRecentMap();
  if (dismissed[id]) {
    const nextDismissed = { ...dismissed };
    delete nextDismissed[id];
    cachedDismissedMap = nextDismissed;
    writeJsonStorage(LOCAL_DISMISSED_RECENT_KEY, nextDismissed);
  }
}
