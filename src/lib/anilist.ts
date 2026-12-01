import type {
  AniEmbedCheckResult,
  AniListMedia,
  AudioTrack,
  WatchStatus,
  WatchlistEntry,
} from '../types/anime';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';

const MEDIA_FIELDS = `
  id
  idMal
  title {
    romaji
    english
    native
  }
  coverImage {
    extraLarge
    large
    medium
    color
  }
  bannerImage
  format
  status
  episodes
  duration
  season
  seasonYear
  averageScore
  genres
  description(asHtml: false)
  studios(isMain: true) {
    nodes {
      name
    }
  }
  nextAiringEpisode {
    episode
    airingAt
    timeUntilAiring
  }
`;

const memoryCache = new Map<string, { data: unknown; expiresAt: number }>();
const inFlightRequests = new Map<string, Promise<unknown>>();
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

function setBoundedCache<T>(
  cache: Map<string, { data: T; expiresAt: number }>,
  key: string,
  data: T,
  ttlMs: number
) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

async function queryAniList<T>(
  query: string,
  variables: Record<string, unknown>,
  cacheKey?: string
): Promise<T> {
  if (cacheKey) {
    const cached = memoryCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data as T;
    }
    const existingFlight = inFlightRequests.get(cacheKey);
    if (existingFlight) {
      return existingFlight as Promise<T>;
    }
  }

  const run = (async () => {
    const response = await fetch(ANILIST_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    });

    if (!response.ok) {
      throw new Error(`AniList API request failed (${response.status})`);
    }

    const json = (await response.json()) as {
      data?: T;
      errors?: Array<{ message: string }>;
    };

    if (json.errors && json.errors.length > 0) {
      throw new Error(json.errors[0].message || 'AniList query returned an error');
    }

    if (!json.data) {
      throw new Error('AniList returned empty response');
    }

    if (cacheKey) {
      setBoundedCache(memoryCache, cacheKey, json.data, CACHE_TTL_MS);
    }

    return json.data;
  })();

  if (cacheKey) {
    inFlightRequests.set(cacheKey, run);
  }

  try {
    return await run;
  } finally {
    if (cacheKey) {
      inFlightRequests.delete(cacheKey);
    }
  }
}

export async function searchAnime(search: string, page = 1, perPage = 24): Promise<AniListMedia[]> {
  const cleanSearch = search.trim();
  if (!cleanSearch) {
    return fetchDiscoverAnime('TRENDING_DESC', page, perPage);
  }

  const query = `
    query SearchAnime($search: String, $page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        media(
          search: $search,
          type: ANIME,
          isAdult: false,
          status_not: NOT_YET_RELEASED,
          format_not_in: [MUSIC],
          sort: [SEARCH_MATCH, POPULARITY_DESC]
        ) {
          ${MEDIA_FIELDS}
        }
      }
    }
  `;

  const data = await queryAniList<{ Page: { media: AniListMedia[] } }>(
    query,
    { search: cleanSearch, page, perPage },
    `search:${cleanSearch.toLowerCase()}:${page}:${perPage}`
  );

  return data.Page.media;
}

export type DiscoverSort = 'ANIEMBED_RELEASES' | 'TRENDING_DESC' | 'POPULARITY_DESC' | 'SCORE_DESC';

export interface AniEmbedReleaseItem extends AniListMedia {
  latestEpisode: number;
}

export async function fetchAniEmbedReleases(page = 1): Promise<AniEmbedReleaseItem[]> {
  const cacheKey = `aniembed:releases:${page}`;
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data as AniEmbedReleaseItem[];
  }

  const existingFlight = inFlightRequests.get(cacheKey);
  if (existingFlight) {
    return existingFlight as Promise<AniEmbedReleaseItem[]>;
  }

  const run = (async () => {
    const response = await fetch(`/api/aniembed/releases?page=${page}`);
    if (!response.ok) {
      throw new Error(`AniEmbed releases failed (${response.status})`);
    }

    const json = (await response.json()) as {
      results?: Array<{
        id: number;
        idMal?: number | null;
        episode: number;
        episodes: number | null;
        titleRomaji: string;
        titleEnglish: string | null;
        coverImage: {
          extraLarge?: string | null;
          large?: string | null;
          medium?: string | null;
          color?: string | null;
        };
        format: string | null;
        meanScore: number | null;
        genres: string[];
      }>;
    };

    const mapped = (json.results || []).map((item) => ({
      id: item.id,
      idMal: item.idMal ?? null,
      latestEpisode: Math.max(1, item.episode),
      title: {
        romaji: item.titleRomaji || `Anime #${item.id}`,
        english: item.titleEnglish,
        native: null,
      },
      coverImage: {
        extraLarge: item.coverImage?.extraLarge || null,
        large: item.coverImage?.large || null,
        medium: item.coverImage?.medium || null,
        color: item.coverImage?.color || null,
      },
      bannerImage: null,
      format: item.format || 'TV',
      status: 'RELEASING',
      episodes: item.episodes,
      duration: null,
      season: null,
      seasonYear: null,
      averageScore: item.meanScore,
      genres: item.genres || [],
      description: null,
      nextAiringEpisode: {
        episode: item.episode + 1,
        airingAt: 0,
        timeUntilAiring: 0,
      },
    }));

    setBoundedCache(memoryCache, cacheKey, mapped, 60_000);
    return mapped;
  })();

  inFlightRequests.set(cacheKey, run);
  try {
    return await run;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

export const ANILIST_GENRES = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Ecchi',
  'Fantasy',
  'Horror',
  'Mahou Shoujo',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
] as const;

export const POPULAR_ANIME_THEMES = [
  'Isekai',
  'Shounen',
  'Seinen',
  'Shoujo',
  'School',
  'Magic',
  'Military',
  'Cyberpunk',
  'Dark Fantasy',
  'Time Manipulation',
  'Martial Arts',
  'Space',
  'Post-Apocalyptic',
  'Survival',
  'Samurai',
  'Vampire',
  'Idol',
  'Cute Girls Doing Cute Things',
  'Video Games',
  'Parody',
  'Historical',
  'Anti-Hero',
  'Found Family',
  'Tragedy',
] as const;

export interface AniListTag {
  name: string;
  category: string;
  isAdult?: boolean;
}

export interface AnimeFilterParams {
  genres?: string[];
  tags?: string[];
  formats?: string[];
  status?: 'RELEASED' | 'RELEASING' | 'FINISHED' | 'NOT_YET_RELEASED' | 'ALL';
  minScore?: number;
  era?: 'ALL' | '2020s' | '2010s' | '2000s' | 'CLASSIC';
  episodeLength?: 'ALL' | 'SHORT' | 'STANDARD' | 'LONG';
  sort?: 'POPULARITY_DESC' | 'SCORE_DESC' | 'TRENDING_DESC' | 'START_DATE_DESC' | 'FAVOURITES_DESC';
}

export async function fetchAniListTags(): Promise<AniListTag[]> {
  const query = `
    query AllMediaTags {
      MediaTagCollection {
        name
        category
        isAdult
      }
    }
  `;
  const data = await queryAniList<{ MediaTagCollection: AniListTag[] }>(
    query,
    {},
    'anilist:media_tags'
  );
  return (data.MediaTagCollection || [])
    .filter((tag) => !tag.isAdult && Boolean(tag.name))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function buildFilterVariables(filters: AnimeFilterParams, page: number, perPage: number) {
  const vars: Record<string, unknown> = {
    page,
    perPage,
    sort: [filters.sort || 'POPULARITY_DESC'],
  };

  if (filters.genres && filters.genres.length > 0) {
    vars.genreIn = filters.genres;
  }
  if (filters.tags && filters.tags.length > 0) {
    vars.tagIn = filters.tags;
  }
  if (filters.formats && filters.formats.length > 0) {
    vars.formatIn = filters.formats;
  } else {
    vars.formatNotIn = ['MUSIC'];
  }

  if (filters.status === 'RELEASING' || filters.status === 'FINISHED' || filters.status === 'NOT_YET_RELEASED') {
    vars.status = filters.status;
  } else if (filters.status !== 'ALL') {
    vars.statusNot = 'NOT_YET_RELEASED';
  }

  if (filters.minScore && filters.minScore > 0) {
    vars.averageScoreGreater = Math.max(0, filters.minScore - 1);
  }

  if (filters.era === '2020s') {
    vars.startDateGreater = 20191231;
  } else if (filters.era === '2010s') {
    vars.startDateGreater = 20091231;
    vars.startDateLesser = 20200101;
  } else if (filters.era === '2000s') {
    vars.startDateGreater = 19991231;
    vars.startDateLesser = 20100101;
  } else if (filters.era === 'CLASSIC') {
    vars.startDateLesser = 20000101;
  }

  if (filters.episodeLength === 'SHORT') {
    vars.episodesGreater = 0;
    vars.episodesLesser = 14;
  } else if (filters.episodeLength === 'STANDARD') {
    vars.episodesGreater = 13;
    vars.episodesLesser = 27;
  } else if (filters.episodeLength === 'LONG') {
    vars.episodesGreater = 26;
  }

  return vars;
}

export async function fetchFilteredAnime(
  filters: AnimeFilterParams,
  page = 1,
  perPage = 25
): Promise<{ items: AniListMedia[]; hasNextPage: boolean; lastPage: number }> {
  const query = `
    query FilteredAnime(
      $page: Int,
      $perPage: Int,
      $sort: [MediaSort],
      $genreIn: [String],
      $tagIn: [String],
      $formatIn: [MediaFormat],
      $formatNotIn: [MediaFormat],
      $status: MediaStatus,
      $statusNot: MediaStatus,
      $averageScoreGreater: Int,
      $startDateGreater: FuzzyDateInt,
      $startDateLesser: FuzzyDateInt,
      $episodesGreater: Int,
      $episodesLesser: Int
    ) {
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          hasNextPage
          lastPage
        }
        media(
          type: ANIME,
          isAdult: false,
          genre_in: $genreIn,
          tag_in: $tagIn,
          format_in: $formatIn,
          format_not_in: $formatNotIn,
          status: $status,
          status_not: $statusNot,
          averageScore_greater: $averageScoreGreater,
          startDate_greater: $startDateGreater,
          startDate_lesser: $startDateLesser,
          episodes_greater: $episodesGreater,
          episodes_lesser: $episodesLesser,
          sort: $sort
        ) {
          ${MEDIA_FIELDS}
        }
      }
    }
  `;

  const variables = buildFilterVariables(filters, page, perPage);
  const cacheKey = `filtered:${JSON.stringify(variables)}`;
  const data = await queryAniList<{
    Page: {
      pageInfo: { hasNextPage: boolean; lastPage: number };
      media: AniListMedia[];
    };
  }>(query, variables, cacheKey);

  return {
    items: data.Page.media || [],
    hasNextPage: Boolean(data.Page.pageInfo?.hasNextPage),
    lastPage: Math.max(1, Number(data.Page.pageInfo?.lastPage || 1)),
  };
}

export async function fetchRandomFilteredAnime(
  filters: AnimeFilterParams,
  excludeId?: number
): Promise<AniListMedia | null> {
  const firstPage = await fetchFilteredAnime(filters, 1, 50);
  if (firstPage.items.length === 0) {
    return null;
  }

  let pool = firstPage.items;
  if (firstPage.hasNextPage) {
    const maxSamplePage = Math.min(Math.max(firstPage.lastPage, 2), 8);
    const randomPage = 1 + Math.floor(Math.random() * maxSamplePage);
    if (randomPage > 1) {
      const sampled = await fetchFilteredAnime(filters, randomPage, 50).catch(() => null);
      if (sampled && sampled.items.length > 0) {
        pool = sampled.items;
      }
    }
  }

  const filteredPool =
    excludeId && pool.length > 1 ? pool.filter((item) => item.id !== excludeId) : pool;
  const pickIndex = Math.floor(Math.random() * filteredPool.length);
  return filteredPool[pickIndex] || pool[0] || null;
}

export async function fetchDiscoverAnime(
  sort: Exclude<DiscoverSort, 'ANIEMBED_RELEASES'> = 'TRENDING_DESC',
  page = 1,
  perPage = 24
): Promise<AniListMedia[]> {
  const query = `
    query DiscoverAnime($sort: [MediaSort], $page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        media(
          type: ANIME,
          isAdult: false,
          status_not: NOT_YET_RELEASED,
          format_not_in: [MUSIC],
          sort: $sort
        ) {
          ${MEDIA_FIELDS}
        }
      }
    }
  `;

  const data = await queryAniList<{ Page: { media: AniListMedia[] } }>(
    query,
    { sort: [sort], page, perPage },
    `discover:${sort}:${page}:${perPage}`
  );

  return data.Page.media;
}

export async function fetchAiringAnime(page = 1, perPage = 50): Promise<AniListMedia[]> {
  const query = `
    query AiringAnime($page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        media(type: ANIME, status: RELEASING, isAdult: false, sort: [POPULARITY_DESC]) {
          ${MEDIA_FIELDS}
        }
      }
    }
  `;

  const data = await queryAniList<{ Page: { media: AniListMedia[] } }>(
    query,
    { page, perPage },
    `airing:${page}:${perPage}`
  );

  return data.Page.media.filter(
    (item) => item.nextAiringEpisode !== null && item.nextAiringEpisode.airingAt > 0
  );
}

export async function fetchAnimeById(id: number): Promise<AniListMedia> {
  const query = `
    query AnimeById($id: Int) {
      Media(id: $id, type: ANIME) {
        ${MEDIA_FIELDS}
      }
    }
  `;

  const data = await queryAniList<{ Media: AniListMedia }>(
    query,
    { id },
    `media:${id}`
  );

  return data.Media;
}

export async function fetchAnimeByMalId(malId: number): Promise<AniListMedia> {
  const query = `
    query AnimeByMalId($malId: Int) {
      Media(idMal: $malId, type: ANIME) {
        ${MEDIA_FIELDS}
      }
    }
  `;

  const data = await queryAniList<{ Media: AniListMedia }>(
    query,
    { malId },
    `mal:${malId}`
  );

  return data.Media;
}

export async function resolveAnimeFromReference(input: string): Promise<AniListMedia | null> {
  const parsed = parseAnimeReference(input);
  if (!parsed) return null;
  if (parsed.kind === 'mal') {
    return fetchAnimeByMalId(parsed.id);
  }
  return fetchAnimeById(parsed.id);
}

export async function checkAniEmbedAvailability(
  anilistId: number,
  episode: number
): Promise<AniEmbedCheckResult> {
  const cacheKey = `aniembed:check:${anilistId}:${episode}`;
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data as AniEmbedCheckResult;
  }

  const existingFlight = inFlightRequests.get(cacheKey);
  if (existingFlight) {
    return existingFlight as Promise<AniEmbedCheckResult>;
  }

  const run = (async () => {
    const response = await fetch(
      `/api/aniembed/check?id=${encodeURIComponent(anilistId)}&ep=${encodeURIComponent(episode)}`
    );
    if (!response.ok) {
      throw new Error(`Probe failed (${response.status})`);
    }
    const result = (await response.json()) as AniEmbedCheckResult;
    if (!result.probeFallback) {
      setBoundedCache(memoryCache, cacheKey, result, 3 * 60 * 1000);
    }
    return result;
  })();

  inFlightRequests.set(cacheKey, run);
  try {
    return await run;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

export interface MalSyncResponse {
  username?: string;
  totalMalCount: number;
  matchedCount: number;
  entries: Array<Omit<WatchlistEntry, 'ownerId' | 'createdAtMs' | 'updatedAtMs'>>;
}

export async function fetchMalUserList(username: string): Promise<MalSyncResponse> {
  const response = await fetch(`/api/mal/list?username=${encodeURIComponent(username.trim())}`);
  const data = (await response.json()) as MalSyncResponse & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `MyAnimeList lookup failed (${response.status})`);
  }
  return data;
}

function mapXmlStatus(rawStatus: string): WatchStatus {
  const normalized = rawStatus.trim().toLowerCase();
  if (normalized === 'watching' || normalized === '1') return 'watching';
  if (normalized === 'completed' || normalized === '2') return 'completed';
  if (normalized === 'on-hold' || normalized === 'on hold' || normalized === '3') return 'on_hold';
  if (normalized === 'dropped' || normalized === '4') return 'dropped';
  return 'plan_to_watch';
}

export async function parseAndResolveMalXml(xmlText: string): Promise<MalSyncResponse> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parserError = doc.querySelector('parsererror');
  if (parserError) {
    throw new Error('Could not parse XML file. Make sure it is an uncompressed MyAnimeList .xml export.');
  }

  const animeNodes = Array.from(doc.querySelectorAll('myanimelist > anime'));
  if (animeNodes.length === 0) {
    throw new Error('No <anime> entries found in this XML file.');
  }

  const parsedItems = animeNodes
    .map((node) => {
      const malId = Number(node.querySelector('series_animedb_id')?.textContent || 0);
      const statusText = node.querySelector('my_status')?.textContent || 'Plan to Watch';
      const watched = Number(node.querySelector('my_watched_episodes')?.textContent || 0);
      const rating = Number(node.querySelector('my_score')?.textContent || 0);
      const notes = node.querySelector('my_comments')?.textContent || '';
      const title = node.querySelector('series_title')?.textContent || '';
      if (!Number.isInteger(malId) || malId <= 0) return null;
      return {
        malId,
        watchStatus: mapXmlStatus(statusText),
        currentEpisode: Math.max(0, Math.floor(watched)),
        rating: Math.max(0, Math.min(10, Math.floor(rating))),
        notes: notes.slice(0, 1000),
        title,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const response = await fetch('/api/mal/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: parsedItems }),
  });

  const data = (await response.json()) as MalSyncResponse & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Failed to resolve MyAnimeList XML (${response.status})`);
  }
  return data;
}

export function buildAniEmbedUrl(
  anilistId: number,
  episode: number,
  lang: AudioTrack,
  autoplay: boolean,
  startSeconds = 0,
  server?: string
): string {
  const safeId = Math.max(1, Math.floor(anilistId));
  const safeEp = Math.max(1, Math.floor(episode));
  const params = new URLSearchParams({
    lang,
    autoplay: autoplay ? '1' : '0',
  });
  if (server && server !== 'auto') {
    params.set('s', server);
  }
  if (startSeconds > 0) {
    params.set('t', String(Math.floor(startSeconds)));
  }
  return `https://aniembed.se/e/${safeId}/${safeEp}?${params.toString()}`;
}

export function getMaxAiredEpisode(media?: AniListMedia | null): number {
  if (!media) return 0;
  if (media.nextAiringEpisode && media.nextAiringEpisode.episode > 1) {
    return media.nextAiringEpisode.episode - 1;
  }
  return media.episodes ?? 0;
}

export function getDisplayTitle(media: AniListMedia): string {
  return media.title.english || media.title.romaji || media.title.native || `Anime #${media.id}`;
}

export function stripHtmlTags(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

export function formatAiringCountdown(airingAtSeconds: number): string {
  if (!airingAtSeconds) return '';
  const diff = airingAtSeconds - Math.floor(Date.now() / 1000);
  if (diff <= 0) return 'Aired';
  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const minutes = Math.floor((diff % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${Math.max(1, minutes)}m`;
}

export function parseAnimeReference(
  input: string
): { kind: 'anilist' | 'mal'; id: number } | null {
  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    return id > 0 ? { kind: 'anilist', id } : null;
  }
  const malMatch = trimmed.match(/myanimelist\.net\/anime\/(\d+)/i);
  if (malMatch && malMatch[1]) {
    const id = Number(malMatch[1]);
    return id > 0 ? { kind: 'mal', id } : null;
  }
  const alMatch =
    trimmed.match(/anilist\.co\/anime\/(\d+)/i) ||
    trimmed.match(/aniembed\.se\/e\/(\d+)/i);
  if (alMatch && alMatch[1]) {
    const id = Number(alMatch[1]);
    return id > 0 ? { kind: 'anilist', id } : null;
  }
  return null;
}

export function parseAniListInput(input: string): number | null {
  const ref = parseAnimeReference(input);
  return ref && ref.kind === 'anilist' ? ref.id : null;
}
