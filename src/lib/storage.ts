import type {
  AniListMedia,
  AudioTrack,
  UserPreferences,
  WatchStatus,
  WatchlistEntry,
} from '../types/anime';
import { getDisplayTitle } from './anilist';

const LOCAL_WATCHLIST_KEY = 'kiroku_local_watchlist_v1';
const LOCAL_PREFS_KEY = 'kiroku_local_prefs_v1';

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
    currentEpisode: clampInt(entry.currentEpisode, 0, 5000),
    totalEpisodes: clampInt(entry.totalEpisodes, 0, 5000),
    rating: clampInt(entry.rating, 0, 10),
    preferredLang,
    notes: (entry.notes || '').slice(0, 1000),
    genres: (entry.genres || [])
      .filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
      .slice(0, 10)
      .map((g) => g.trim().slice(0, 60)),
    nextAiringEpisode: clampInt(entry.nextAiringEpisode, 0, 5000),
    nextAiringAt: clampInt(entry.nextAiringAt, 0, 9999999999),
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
