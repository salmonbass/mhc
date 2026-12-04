import type {
  AniEmbedCheckResult,
  AniListMedia,
  AniListRelationEdge,
  AudioTrack,
  EpisodeGuideResponse,
  WatchStatus,
  WatchlistEntry,
} from '../types/anime';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const MEDIA_FIELDS = `id idMal title{romaji english native}coverImage{extraLarge large medium color}bannerImage format status episodes duration season seasonYear averageScore genres description(asHtml:false)studios(isMain:true){nodes{name}}nextAiringEpisode{episode airingAt timeUntilAiring}`;
const RELATION_FIELDS = `relations{edges{relationType(version:2) node{id idMal type title{romaji english native}coverImage{extraLarge large medium color}format status episodes averageScore}}}`;

const memoryCache = new Map<string, { data: unknown; expiresAt: number }>();
const inFlightRequests = new Map<string, Promise<unknown>>();
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

async function cachedRun<T>(
  cacheKey: string | undefined,
  ttlMs: number,
  fetcher: () => Promise<T>,
  shouldCache: (val: T) => boolean = () => true
): Promise<T> {
  if (cacheKey) {
    const cached = memoryCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.data as T;
    const flight = inFlightRequests.get(cacheKey);
    if (flight) return flight as Promise<T>;
  }
  const run = (async () => {
    const data = await fetcher();
    if (cacheKey && shouldCache(data)) {
      if (memoryCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = memoryCache.keys().next().value;
        if (oldestKey !== undefined) memoryCache.delete(oldestKey);
      }
      memoryCache.set(cacheKey, { data, expiresAt: Date.now() + ttlMs });
    }
    return data;
  })();
  if (cacheKey) inFlightRequests.set(cacheKey, run);
  try {
    return await run;
  } finally {
    if (cacheKey) inFlightRequests.delete(cacheKey);
  }
}

async function queryAniList<T>(query: string, variables: Record<string, unknown>, cacheKey?: string): Promise<T> {
  return cachedRun(cacheKey, CACHE_TTL_MS, async () => {
    const response = await fetch(ANILIST_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) throw new Error(`AniList API request failed (${response.status})`);
    const json = (await response.json()) as { data?: T; errors?: Array<{ message: string }> };
    if (json.errors?.length) throw new Error(json.errors[0].message || 'AniList query returned an error');
    if (!json.data) throw new Error('AniList returned empty response');
    return json.data;
  });
}

export type DiscoverSort = 'ANIEMBED_RELEASES' | 'TRENDING_DESC' | 'POPULARITY_DESC' | 'SCORE_DESC';

export interface AniEmbedReleaseItem extends AniListMedia {
  latestEpisode: number;
}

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

export const ANILIST_GENRES = [
  'Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha',
  'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller',
] as const;

export const POPULAR_ANIME_THEMES = [
  'Isekai', 'Shounen', 'Seinen', 'Shoujo', 'School', 'Magic', 'Military', 'Cyberpunk',
  'Dark Fantasy', 'Time Manipulation', 'Martial Arts', 'Space', 'Post-Apocalyptic', 'Survival', 'Samurai', 'Vampire',
  'Idol', 'Cute Girls Doing Cute Things', 'Video Games', 'Parody', 'Historical', 'Anti-Hero', 'Found Family', 'Tragedy',
] as const;

export async function searchAnime(search: string, page = 1, perPage = 24): Promise<AniListMedia[]> {
  const cleanSearch = search.trim();
  if (!cleanSearch) return fetchDiscoverAnime('TRENDING_DESC', page, perPage);
  const query = `query($search:String,$page:Int,$perPage:Int){Page(page:$page,perPage:$perPage){media(search:$search,type:ANIME,isAdult:false,status_not:NOT_YET_RELEASED,format_not_in:[MUSIC],sort:[SEARCH_MATCH,POPULARITY_DESC]){${MEDIA_FIELDS}}}}`;
  const data = await queryAniList<{ Page: { media: AniListMedia[] } }>(query, { search: cleanSearch, page, perPage }, `search:${cleanSearch.toLowerCase()}:${page}:${perPage}`);
  return data.Page.media;
}

export async function fetchAniEmbedReleases(page = 1): Promise<AniEmbedReleaseItem[]> {
  return cachedRun(`aniembed:releases:${page}`, 60_000, async () => {
    const response = await fetch(`/api/aniembed/releases?page=${page}`);
    if (!response.ok) throw new Error(`AniEmbed releases failed (${response.status})`);
    const json = (await response.json()) as {
      results?: Array<{
        id: number; idMal?: number | null; episode: number; episodes: number | null;
        titleRomaji: string; titleEnglish: string | null;
        coverImage: { extraLarge?: string | null; large?: string | null; medium?: string | null; color?: string | null };
        format: string | null; meanScore: number | null; genres: string[];
      }>;
    };
    return (json.results || []).map((item) => ({
      id: item.id,
      idMal: item.idMal ?? null,
      latestEpisode: Math.max(1, item.episode),
      title: { romaji: item.titleRomaji || `Anime #${item.id}`, english: item.titleEnglish, native: null },
      coverImage: { extraLarge: item.coverImage?.extraLarge || null, large: item.coverImage?.large || null, medium: item.coverImage?.medium || null, color: item.coverImage?.color || null },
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
      nextAiringEpisode: { episode: item.episode + 1, airingAt: 0, timeUntilAiring: 0 },
    }));
  });
}

export async function fetchAniListTags(): Promise<AniListTag[]> {
  const data = await queryAniList<{ MediaTagCollection: AniListTag[] }>(`query{MediaTagCollection{name category isAdult}}`, {}, 'anilist:media_tags');
  return (data.MediaTagCollection || []).filter((t) => !t.isAdult && Boolean(t.name)).sort((a, b) => a.name.localeCompare(b.name));
}

function buildFilterVariables(filters: AnimeFilterParams, page: number, perPage: number) {
  const vars: Record<string, unknown> = { page, perPage, sort: [filters.sort || 'POPULARITY_DESC'] };
  if (filters.genres?.length) vars.genreIn = filters.genres;
  if (filters.tags?.length) vars.tagIn = filters.tags;
  if (filters.formats?.length) vars.formatIn = filters.formats;
  else vars.formatNotIn = ['MUSIC'];

  if (filters.status === 'RELEASING' || filters.status === 'FINISHED' || filters.status === 'NOT_YET_RELEASED') vars.status = filters.status;
  else if (filters.status !== 'ALL') vars.statusNot = 'NOT_YET_RELEASED';

  if (filters.minScore && filters.minScore > 0) vars.averageScoreGreater = Math.max(0, filters.minScore - 1);
  if (filters.era === '2020s') vars.startDateGreater = 20191231;
  else if (filters.era === '2010s') Object.assign(vars, { startDateGreater: 20091231, startDateLesser: 20200101 });
  else if (filters.era === '2000s') Object.assign(vars, { startDateGreater: 19991231, startDateLesser: 20100101 });
  else if (filters.era === 'CLASSIC') vars.startDateLesser = 20000101;

  if (filters.episodeLength === 'SHORT') Object.assign(vars, { episodesGreater: 0, episodesLesser: 14 });
  else if (filters.episodeLength === 'STANDARD') Object.assign(vars, { episodesGreater: 13, episodesLesser: 27 });
  else if (filters.episodeLength === 'LONG') vars.episodesGreater = 26;
  return vars;
}

export async function fetchFilteredAnime(filters: AnimeFilterParams, page = 1, perPage = 25): Promise<{ items: AniListMedia[]; hasNextPage: boolean; lastPage: number }> {
  const query = `query($page:Int,$perPage:Int,$sort:[MediaSort],$genreIn:[String],$tagIn:[String],$formatIn:[MediaFormat],$formatNotIn:[MediaFormat],$status:MediaStatus,$statusNot:MediaStatus,$averageScoreGreater:Int,$startDateGreater:FuzzyDateInt,$startDateLesser:FuzzyDateInt,$episodesGreater:Int,$episodesLesser:Int){Page(page:$page,perPage:$perPage){pageInfo{hasNextPage lastPage}media(type:ANIME,isAdult:false,genre_in:$genreIn,tag_in:$tagIn,format_in:$formatIn,format_not_in:$formatNotIn,status:$status,status_not:$statusNot,averageScore_greater:$averageScoreGreater,startDate_greater:$startDateGreater,startDate_lesser:$startDateLesser,episodes_greater:$episodesGreater,episodes_lesser:$episodesLesser,sort:$sort){${MEDIA_FIELDS}}}}`;
  const variables = buildFilterVariables(filters, page, perPage);
  const data = await queryAniList<{ Page: { pageInfo: { hasNextPage: boolean; lastPage: number }; media: AniListMedia[] } }>(query, variables, `filtered:${JSON.stringify(variables)}`);
  return {
    items: data.Page.media || [],
    hasNextPage: Boolean(data.Page.pageInfo?.hasNextPage),
    lastPage: Math.max(1, Number(data.Page.pageInfo?.lastPage || 1)),
  };
}

export async function fetchRandomFilteredAnime(filters: AnimeFilterParams, excludeId?: number): Promise<AniListMedia | null> {
  const firstPage = await fetchFilteredAnime(filters, 1, 50);
  if (firstPage.items.length === 0) return null;
  let pool = firstPage.items;
  if (firstPage.hasNextPage) {
    const randomPage = 1 + Math.floor(Math.random() * Math.min(Math.max(firstPage.lastPage, 2), 8));
    if (randomPage > 1) {
      const sampled = await fetchFilteredAnime(filters, randomPage, 50).catch(() => null);
      if (sampled?.items.length) pool = sampled.items;
    }
  }
  const filteredPool = excludeId && pool.length > 1 ? pool.filter((item) => item.id !== excludeId) : pool;
  return filteredPool[Math.floor(Math.random() * filteredPool.length)] || pool[0] || null;
}

export async function fetchDiscoverAnime(sort: Exclude<DiscoverSort, 'ANIEMBED_RELEASES'> = 'TRENDING_DESC', page = 1, perPage = 24): Promise<AniListMedia[]> {
  const query = `query($sort:[MediaSort],$page:Int,$perPage:Int){Page(page:$page,perPage:$perPage){media(type:ANIME,isAdult:false,status_not:NOT_YET_RELEASED,format_not_in:[MUSIC],sort:$sort){${MEDIA_FIELDS}}}}`;
  const data = await queryAniList<{ Page: { media: AniListMedia[] } }>(query, { sort: [sort], page, perPage }, `discover:${sort}:${page}:${perPage}`);
  return data.Page.media;
}

export async function fetchAiringAnime(page = 1, perPage = 50): Promise<AniListMedia[]> {
  const query = `query($page:Int,$perPage:Int){Page(page:$page,perPage:$perPage){media(type:ANIME,status:RELEASING,isAdult:false,sort:[POPULARITY_DESC]){${MEDIA_FIELDS}}}}`;
  const data = await queryAniList<{ Page: { media: AniListMedia[] } }>(query, { page, perPage }, `airing:${page}:${perPage}`);
  return data.Page.media.filter((item) => item.nextAiringEpisode !== null && item.nextAiringEpisode.airingAt > 0);
}

export async function fetchAiringAnimeByIds(ids: number[]): Promise<AniListMedia[]> {
  const uniqueIds = Array.from(new Set(ids.filter((id) => Number.isInteger(id) && id > 0))).slice(0, 50);
  if (uniqueIds.length === 0) return [];
  const query = `query($ids:[Int]){Page(page:1,perPage:50){media(id_in:$ids,type:ANIME,status:RELEASING,isAdult:false){${MEDIA_FIELDS}}}}`;
  const key = `airing:ids:${uniqueIds.slice().sort((a, b) => a - b).join(',')}`;
  const data = await queryAniList<{ Page: { media: AniListMedia[] } }>(query, { ids: uniqueIds }, key);
  return (data.Page.media || []).filter((item) => item.nextAiringEpisode !== null && item.nextAiringEpisode.airingAt > 0);
}

export async function fetchAnimeById(id: number): Promise<AniListMedia> {
  return (
    await queryAniList<{ Media: AniListMedia }>(
      `query($id:Int){Media(id:$id,type:ANIME){${MEDIA_FIELDS} ${RELATION_FIELDS}}}`,
      { id },
      `media:rel:${id}`
    )
  ).Media;
}

export async function fetchAnimeByMalId(malId: number): Promise<AniListMedia> {
  return (
    await queryAniList<{ Media: AniListMedia }>(
      `query($malId:Int){Media(idMal:$malId,type:ANIME){${MEDIA_FIELDS} ${RELATION_FIELDS}}}`,
      { malId },
      `mal:rel:${malId}`
    )
  ).Media;
}

export async function resolveAnimeFromReference(input: string): Promise<AniListMedia | null> {
  const parsed = parseAnimeReference(input);
  return parsed ? (parsed.kind === 'mal' ? fetchAnimeByMalId(parsed.id) : fetchAnimeById(parsed.id)) : null;
}

export async function checkAniEmbedAvailability(anilistId: number, episode: number): Promise<AniEmbedCheckResult> {
  return cachedRun(
    `aniembed:check:${anilistId}:${episode}`,
    3 * 60 * 1000,
    async () => {
      const response = await fetch(`/api/aniembed/check?id=${encodeURIComponent(anilistId)}&ep=${encodeURIComponent(episode)}`);
      if (!response.ok) throw new Error(`Probe failed (${response.status})`);
      return (await response.json()) as AniEmbedCheckResult;
    },
    (res) => !res.probeFallback
  );
}

export async function fetchEpisodeGuide(
  anilistId: number,
  title?: string,
  titleRomaji?: string
): Promise<EpisodeGuideResponse> {
  const cleanTitle = (title || '').trim();
  const cleanRomaji = (titleRomaji || '').trim();
  const key = `epguide:${anilistId}:${cleanTitle.toLowerCase()}:${cleanRomaji.toLowerCase()}`;
  return cachedRun(
    key,
    15 * 60 * 1000,
    async () => {
      const params = new URLSearchParams({ id: String(anilistId) });
      if (cleanTitle) params.set('title', cleanTitle);
      if (cleanRomaji) params.set('romaji', cleanRomaji);
      const response = await fetch(`/api/episodes/meta?${params.toString()}`);
      if (!response.ok) throw new Error(`Episode guide failed (${response.status})`);
      return (await response.json()) as EpisodeGuideResponse;
    },
    (res) => Boolean(res && (res.hasFillerData || Object.keys(res.episodes || {}).length > 0))
  );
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
  if (!response.ok) throw new Error(data.error || `MyAnimeList lookup failed (${response.status})`);
  return data;
}

function mapXmlStatus(rawStatus: string): WatchStatus {
  const n = rawStatus.trim().toLowerCase();
  if (n === 'watching' || n === '1') return 'watching';
  if (n === 'completed' || n === '2') return 'completed';
  if (n === 'on-hold' || n === 'on hold' || n === '3') return 'on_hold';
  if (n === 'dropped' || n === '4') return 'dropped';
  return 'plan_to_watch';
}

export async function parseAndResolveMalXml(xmlText: string): Promise<MalSyncResponse> {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Could not parse XML file. Make sure it is an uncompressed MyAnimeList .xml export.');
  }
  const animeNodes = Array.from(doc.querySelectorAll('myanimelist > anime'));
  if (animeNodes.length === 0) throw new Error('No <anime> entries found in this XML file.');

  const parsedItems = animeNodes
    .map((node) => {
      const malId = Number(node.querySelector('series_animedb_id')?.textContent || 0);
      if (!Number.isInteger(malId) || malId <= 0) return null;
      return {
        malId,
        watchStatus: mapXmlStatus(node.querySelector('my_status')?.textContent || 'Plan to Watch'),
        currentEpisode: Math.max(0, Math.floor(Number(node.querySelector('my_watched_episodes')?.textContent || 0))),
        rating: Math.max(0, Math.min(10, Math.floor(Number(node.querySelector('my_score')?.textContent || 0)))),
        notes: (node.querySelector('my_comments')?.textContent || '').slice(0, 1000),
        title: node.querySelector('series_title')?.textContent || '',
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const response = await fetch('/api/mal/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: parsedItems }),
  });
  const data = (await response.json()) as MalSyncResponse & { error?: string };
  if (!response.ok) throw new Error(data.error || `Failed to resolve MyAnimeList XML (${response.status})`);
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
  const params = new URLSearchParams({ lang, autoplay: autoplay ? '1' : '0' });
  if (server && server !== 'auto') params.set('s', server);
  if (startSeconds > 0) params.set('t', String(Math.floor(startSeconds)));
  return `https://aniembed.se/e/${Math.max(1, Math.floor(anilistId))}/${Math.max(1, Math.floor(episode))}?${params.toString()}`;
}

export function getMaxAiredEpisode(media?: AniListMedia | null): number {
  if (!media) return 0;
  return media.nextAiringEpisode && media.nextAiringEpisode.episode > 1 ? media.nextAiringEpisode.episode - 1 : media.episodes ?? 0;
}

export const getDisplayTitle = (media: AniListMedia): string =>
  media.title.english || media.title.romaji || media.title.native || `Anime #${media.id}`;

export function stripHtmlTags(raw: string | null | undefined): string {
  return raw
    ? raw.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim()
    : '';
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

export function parseAnimeReference(input: string): { kind: 'anilist' | 'mal'; id: number } | null {
  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    return id > 0 ? { kind: 'anilist', id } : null;
  }
  const malMatch = trimmed.match(/myanimelist\.net\/anime\/(\d+)/i);
  if (malMatch?.[1] && Number(malMatch[1]) > 0) return { kind: 'mal', id: Number(malMatch[1]) };
  const alMatch = trimmed.match(/anilist\.co\/anime\/(\d+)/i) || trimmed.match(/aniembed\.se\/e\/(\d+)/i);
  if (alMatch?.[1] && Number(alMatch[1]) > 0) return { kind: 'anilist', id: Number(alMatch[1]) };
  return null;
}

export function parseAniListInput(input: string): number | null {
  const ref = parseAnimeReference(input);
  return ref?.kind === 'anilist' ? ref.id : null;
}

const RELATION_PRIORITY: Record<string, { order: number; label: string }> = {
  PREQUEL: { order: 0, label: 'Prequel' },
  SEQUEL: { order: 1, label: 'Sequel' },
  PARENT: { order: 2, label: 'Main Story' },
  SIDE_STORY: { order: 3, label: 'Side Story' },
  SPIN_OFF: { order: 4, label: 'Spin-Off' },
  ALTERNATIVE: { order: 5, label: 'Alternative' },
  SUMMARY: { order: 6, label: 'Recap' },
  CHARACTER: { order: 7, label: 'Crossover' },
  OTHER: { order: 8, label: 'Related' },
};

export interface ConnectedAnimeRelation {
  relationType: string;
  label: string;
  node: AniListRelationEdge['node'];
}

export function getConnectedAnimeRelations(media?: AniListMedia | null): ConnectedAnimeRelation[] {
  const edges = media?.relations?.edges;
  if (!Array.isArray(edges) || edges.length === 0) return [];
  const seen = new Set<number>();
  const out: ConnectedAnimeRelation[] = [];
  for (const edge of edges) {
    if (!edge?.node?.id || edge.node.type !== 'ANIME') continue;
    if (seen.has(edge.node.id)) continue;
    seen.add(edge.node.id);
    const meta = RELATION_PRIORITY[edge.relationType] || { order: 9, label: 'Related' };
    out.push({
      relationType: edge.relationType,
      label: meta.label,
      node: edge.node,
    });
  }
  out.sort((a, b) => {
    const pa = RELATION_PRIORITY[a.relationType]?.order ?? 9;
    const pb = RELATION_PRIORITY[b.relationType]?.order ?? 9;
    return pa - pb;
  });
  return out;
}
