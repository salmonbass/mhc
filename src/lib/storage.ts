import type {
  AniListMedia,
  AudioTrack,
  EpisodeProgressRecord,
  NavTab,
  TheaterSession,
  UserPreferences,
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

export function clampText(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

export function sanitizeWatchlistEntry(entry: WatchlistEntry, ownerId: string): WatchlistEntry {
  const validStatuses: WatchStatus[] = [
    'watching',
    'plan_to_watch',
    'completed',
    'on_hold',
    'dropped',
  ];
  const watchStatus: WatchStatus = validStatuses.includes(entry.watchStatus)
    ? entry.watchStatus
    : 'watching';
  const preferredLang: AudioTrack = entry.preferredLang === 'dub' ? 'dub' : 'sub';
  const totalEpisodes = clampInt(entry.totalEpisodes, 0, 5000);
  const rawCurrent = clampInt(entry.currentEpisode, 0, 5000);
  const currentEpisode =
    watchStatus === 'completed' && totalEpisodes > 0 ? totalEpisodes : rawCurrent;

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
    currentEpisode,
    totalEpisodes,
    rating: clampInt(entry.rating, 0, 10),
    preferredLang,
    notes: (entry.notes || '').slice(0, 1000),
    genres: (entry.genres || [])
      .filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
      .slice(0, 10)
      .map((g) => g.trim().slice(0, 60)),
    nextAiringEpisode: clampInt(entry.nextAiringEpisode, 0, 5000),
    nextAiringAt: clampInt(entry.nextAiringAt, 0, 9999999999),
    resumeEpisode: clampInt(entry.resumeEpisode ?? 0, 0, 5000),
    resumeSeconds: clampInt(entry.resumeSeconds ?? 0, 0, 86400),
    resumeDuration: clampInt(entry.resumeDuration ?? 0, 0, 86400),
    createdAtMs: entry.createdAtMs || Date.now(),
    updatedAtMs: entry.updatedAtMs || Date.now(),
  };
}

export function createEntryFromMedia(
  media: AniListMedia,
  ownerId: string,
  options?: {
    watchStatus?: WatchStatus;
    currentEpisode?: number;
    preferredLang?: AudioTrack;
  }
): WatchlistEntry {
  const now = Date.now();
  const totalEpisodes = media.episodes ?? 0;
  const currentEpisode = options?.currentEpisode ?? 0;
  const watchStatus: WatchStatus =
    options?.watchStatus ??
    (totalEpisodes > 0 && currentEpisode >= totalEpisodes ? 'completed' : 'watching');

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
      watchStatus,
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
  try {
    const raw = window.localStorage.getItem(LOCAL_WATCHLIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as WatchlistEntry[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => sanitizeWatchlistEntry(item, 'local'));
  } catch {
    return [];
  }
}

export function saveLocalWatchlist(entries: WatchlistEntry[]): void {
  try {
    window.localStorage.setItem(LOCAL_WATCHLIST_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors in restricted environments
  }
}

export function clearLocalWatchlist(): void {
  try {
    window.localStorage.removeItem(LOCAL_WATCHLIST_KEY);
  } catch {
    // Ignore
  }
}

export function loadLocalPreferences(): UserPreferences {
  try {
    const raw = window.localStorage.getItem(LOCAL_PREFS_KEY);
    if (!raw) return { preferredLang: 'sub', autoplay: true, malUsername: '' };
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return {
      preferredLang: parsed.preferredLang === 'dub' ? 'dub' : 'sub',
      autoplay: typeof parsed.autoplay === 'boolean' ? parsed.autoplay : true,
      malUsername: typeof parsed.malUsername === 'string' ? parsed.malUsername.slice(0, 64) : '',
    };
  } catch {
    return { preferredLang: 'sub', autoplay: true, malUsername: '' };
  }
}

export function saveLocalPreferences(prefs: UserPreferences): void {
  try {
    window.localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore
  }
}

export function formatTimestamp(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function loadEpisodeProgressMap(): Record<string, EpisodeProgressRecord> {
  try {
    const raw = window.localStorage.getItem(LOCAL_EP_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<EpisodeProgressRecord>>;
    if (!parsed || typeof parsed !== 'object') return {};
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
        updatedAtMs: Number(v.updatedAtMs || Date.now()),
      };
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveEpisodeProgressLocal(record: EpisodeProgressRecord): void {
  try {
    const map = loadEpisodeProgressMap();
    const key = `${record.anilistId}:${record.episode}`;
    if (record.seconds < 5) {
      delete map[key];
    } else {
      map[key] = {
        anilistId: clampInt(record.anilistId, 1, 999999999),
        episode: clampInt(record.episode, 1, 5000),
        seconds: clampInt(record.seconds, 0, 86400),
        duration: clampInt(record.duration, 0, 86400),
        updatedAtMs: record.updatedAtMs || Date.now(),
      };
    }
    const entries = Object.entries(map)
      .sort((a, b) => b[1].updatedAtMs - a[1].updatedAtMs)
      .slice(0, 200);
    window.localStorage.setItem(LOCAL_EP_PROGRESS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage errors
  }
}

export function clearEpisodeProgressLocal(anilistId: number, episode: number): void {
  try {
    const map = loadEpisodeProgressMap();
    delete map[`${anilistId}:${episode}`];
    window.localStorage.setItem(LOCAL_EP_PROGRESS_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}

export function getSavedEpisodeSeconds(
  anilistId: number,
  episode: number,
  entry?: WatchlistEntry
): number {
  const map = loadEpisodeProgressMap();
  const localRec = map[`${anilistId}:${episode}`];
  const cloudMatches =
    entry && entry.resumeEpisode === episode && (entry.resumeSeconds ?? 0) >= 5;

  if (cloudMatches && localRec) {
    return entry.updatedAtMs > localRec.updatedAtMs
      ? entry.resumeSeconds || 0
      : localRec.seconds;
  }
  if (localRec) return localRec.seconds;
  if (cloudMatches) return entry.resumeSeconds || 0;
  return 0;
}

export function loadSavedTheaterSession(): {
  activeTab: NavTab;
  session: TheaterSession | null;
} | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_THEATER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      activeTab?: NavTab;
      session?: TheaterSession | null;
    };
    const validTabs: NavTab[] = ['watchlist', 'discover', 'airing', 'theater'];
    const activeTab = validTabs.includes(parsed.activeTab as NavTab)
      ? (parsed.activeTab as NavTab)
      : 'watchlist';
    if (!parsed.session || !parsed.session.anilistId) {
      return { activeTab, session: null };
    }
    const s = parsed.session;
    return {
      activeTab,
      session: {
        anilistId: clampInt(Number(s.anilistId), 1, 999999999),
        episode: clampInt(Number(s.episode || 1), 1, 5000),
        lang: s.lang === 'dub' ? 'dub' : 'sub',
        autoplay: typeof s.autoplay === 'boolean' ? s.autoplay : true,
        startSeconds: clampInt(Number(s.startSeconds || 0), 0, 86400),
        server: typeof s.server === 'string' && s.server ? s.server : undefined,
      },
    };
  } catch {
    return null;
  }
}

export function saveActiveTheaterSession(
  activeTab: NavTab,
  session: TheaterSession | null
): void {
  try {
    if (!session) {
      window.localStorage.setItem(
        LOCAL_THEATER_SESSION_KEY,
        JSON.stringify({ activeTab, session: null })
      );
      return;
    }
    const compactSession: TheaterSession = {
      anilistId: session.anilistId,
      episode: session.episode,
      lang: session.lang,
      autoplay: session.autoplay,
      startSeconds: clampInt(session.startSeconds || 0, 0, 86400),
      ...(session.server ? { server: session.server } : {}),
    };
    window.localStorage.setItem(
      LOCAL_THEATER_SESSION_KEY,
      JSON.stringify({ activeTab, session: compactSession })
    );
  } catch {
    // Ignore storage errors
  }
}

export function loadRecentlyWatchedMap(): Record<number, RecentlyWatchedRecord> {
  try {
    const raw = window.localStorage.getItem(LOCAL_RECENTLY_WATCHED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<RecentlyWatchedRecord>>;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<number, RecentlyWatchedRecord> = {};
    for (const v of Object.values(parsed)) {
      if (!v || typeof v.anilistId !== 'number') continue;
      const id = clampInt(v.anilistId, 1, 999999999);
      clean[id] = {
        anilistId: id,
        episode: clampInt(Number(v.episode || 1), 1, 5000),
        watchedAtMs: Number(v.watchedAtMs || Date.now()),
      };
    }
    return clean;
  } catch {
    return {};
  }
}

export function loadDismissedRecentMap(): Record<number, number> {
  try {
    const raw = window.localStorage.getItem(LOCAL_DISMISSED_RECENT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<number, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const id = Number(k);
      const ts = Number(v);
      if (Number.isFinite(id) && id > 0 && Number.isFinite(ts) && ts > 0) {
        clean[clampInt(id, 1, 999999999)] = ts;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function dismissFromRecentlyWatched(anilistId: number): void {
  try {
    const id = clampInt(anilistId, 1, 999999999);
    const dismissed = loadDismissedRecentMap();
    dismissed[id] = Date.now();
    window.localStorage.setItem(LOCAL_DISMISSED_RECENT_KEY, JSON.stringify(dismissed));
  } catch {
    // Ignore storage errors
  }
}

export function recordRecentlyWatched(anilistId: number, episode: number): void {
  try {
    const id = clampInt(anilistId, 1, 999999999);
    const ep = clampInt(episode, 1, 5000);
    const map = loadRecentlyWatchedMap();
    map[id] = {
      anilistId: id,
      episode: ep,
      watchedAtMs: Date.now(),
    };
    const sorted = Object.values(map)
      .sort((a, b) => b.watchedAtMs - a.watchedAtMs)
      .slice(0, 50);
    const trimmed: Record<number, RecentlyWatchedRecord> = {};
    for (const item of sorted) {
      trimmed[item.anilistId] = item;
    }
    window.localStorage.setItem(LOCAL_RECENTLY_WATCHED_KEY, JSON.stringify(trimmed));

    const dismissed = loadDismissedRecentMap();
    if (dismissed[id]) {
      delete dismissed[id];
      window.localStorage.setItem(LOCAL_DISMISSED_RECENT_KEY, JSON.stringify(dismissed));
    }
  } catch {
    // Ignore storage errors
  }
}
