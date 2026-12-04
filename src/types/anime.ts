export type WatchStatus =
  | 'watching'
  | 'plan_to_watch'
  | 'completed'
  | 'on_hold'
  | 'dropped';

export type AudioTrack = 'sub' | 'dub';

export type VideoQuality = 'auto' | '1080p' | '720p' | '480p';

export type NavTab = 'watchlist' | 'discover' | 'airing' | 'theater';

export interface StreamChapter {
  title: string;
  start: number;
  end: number;
}

export type EpisodeFillerType = 'canon' | 'mixed' | 'filler' | 'anime_canon';

export interface EpisodeGuideItem {
  episode: number;
  title: string;
  airDate?: string;
  fillerType?: EpisodeFillerType;
}

export interface EpisodeGuideResponse {
  anilistId: number;
  hasFillerData: boolean;
  fillerCount: number;
  mixedCount: number;
  episodes: Record<number, EpisodeGuideItem>;
}

export interface AniListRelationEdge {
  relationType: string;
  node: {
    id: number;
    idMal?: number | null;
    type?: string | null;
    title: {
      romaji: string;
      english: string | null;
      native: string | null;
    };
    coverImage: {
      extraLarge: string | null;
      large: string | null;
      medium: string | null;
      color: string | null;
    };
    format: string | null;
    status: string | null;
    episodes: number | null;
    averageScore: number | null;
  };
}

export interface AniListMedia {
  id: number;
  idMal?: number | null;
  title: {
    romaji: string;
    english: string | null;
    native: string | null;
  };
  coverImage: {
    extraLarge: string | null;
    large: string | null;
    medium: string | null;
    color: string | null;
  };
  bannerImage: string | null;
  format: string | null;
  status: string | null;
  episodes: number | null;
  duration: number | null;
  season: string | null;
  seasonYear: number | null;
  averageScore: number | null;
  genres: string[];
  description: string | null;
  studios?: {
    nodes: Array<{ name: string }>;
  };
  nextAiringEpisode: {
    episode: number;
    airingAt: number;
    timeUntilAiring: number;
  } | null;
  relations?: {
    edges: AniListRelationEdge[];
  };
}

export interface WatchlistEntry {
  ownerId: string;
  anilistId: number;
  malId?: number;
  title: string;
  titleRomaji: string;
  coverImage: string;
  bannerImage: string;
  format: string;
  releaseStatus: string;
  watchStatus: WatchStatus;
  currentEpisode: number;
  totalEpisodes: number;
  rating: number;
  preferredLang: AudioTrack;
  notes: string;
  genres: string[];
  collections?: string[];
  nextAiringEpisode: number;
  nextAiringAt: number;
  resumeEpisode?: number;
  resumeSeconds?: number;
  resumeDuration?: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface EpisodeProgressRecord {
  anilistId: number;
  episode: number;
  seconds: number;
  duration: number;
  updatedAtMs: number;
}

export interface UserPreferences {
  preferredLang: AudioTrack;
  autoplay: boolean;
  malUsername?: string;
  preferredQuality?: VideoQuality;
  autoCleanOffline?: boolean;
  autoPreloadNext?: boolean;
  autoSkipIntro?: boolean;
}

export interface AniEmbedProvider {
  id: string;
  default?: boolean;
  tip?: string;
}

export interface AniEmbedCheckResult {
  available: boolean;
  error: string | null;
  slug?: string | null;
  subProviders: AniEmbedProvider[];
  dubProviders: AniEmbedProvider[];
  anmxAvailable?: boolean;
  probeFallback?: boolean;
}

export interface TheaterSession {
  anilistId: number;
  episode: number;
  lang: AudioTrack;
  autoplay: boolean;
  startSeconds: number;
  server?: string;
  preferOffline?: boolean;
  media?: AniListMedia;
}
