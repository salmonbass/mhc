import {
  applyEraAndStatusVariables,
  buildSuggestionProfileSeeds,
  cachedRun,
  malRequestHeaders,
  mapRelationNodes,
  parseMalXmlElements,
  queryAniListGraphQL,
  rankSuggestionCandidates,
  safeReadJson,
  sampleRandomFromPagedQuery,
  writeMalSessionToken,
} from './apiShared';
import type {
  AniEmbedCheckResult,
  AniListMedia,
  AniListRelationEdge,
  AudioTrack,
  EpisodeGuideResponse,
  WatchStatus,
  WatchlistEntry,
} from '../types/anime';

const MEDIA_FIELDS = `id idMal title{romaji english native}coverImage{extraLarge large medium color}bannerImage format status episodes duration season seasonYear averageScore genres description(asHtml:false)studios(isMain:true){nodes{name}}nextAiringEpisode{episode airingAt timeUntilAiring}`;
const RELATION_FIELDS = `relations{edges{relationType(version:2) node{id idMal type title{romaji english native}coverImage{extraLarge large medium color}format status episodes averageScore}}}`;
const CACHE_TTL_MS = 5 * 60 * 1000;
const queryAniList = <T,>(query: string, variables: Record<string, unknown>, cacheKey?: string) =>
  queryAniListGraphQL<T>(query, variables, cacheKey, 'AniList API request failed');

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
    const json = await safeReadJson<{
      results?: Array<{
        id: number; idMal?: number | null; episode: number; episodes: number | null;
        titleRomaji: string; titleEnglish: string | null;
        coverImage: { extraLarge?: string | null; large?: string | null; medium?: string | null; color?: string | null };
        format: string | null; meanScore: number | null; genres: string[];
      }>;
    }>(response, 'AniEmbed releases');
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
  const vars: Record<string, unknown> = { page, perPage };
  if (filters.formats?.length) vars.formatIn = filters.formats;
  else vars.formatNotIn = ['MUSIC'];
  applyEraAndStatusVariables(vars, filters);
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

export const fetchRandomFilteredAnime = (
  filters: AnimeFilterParams,
  excludeId?: number,
  excludeIds?: ReadonlySet<number>
) => sampleRandomFromPagedQuery((page, perPage) => fetchFilteredAnime(filters, page, perPage), excludeId, excludeIds);

export async function fetchDiscoverAnime(sort: Exclude<DiscoverSort, 'ANIEMBED_RELEASES'> = 'TRENDING_DESC', page = 1, perPage = 24): Promise<AniListMedia[]> {
  const query = `query($sort:[MediaSort],$page:Int,$perPage:Int){Page(page:$page,perPage:$perPage){media(type:ANIME,isAdult:false,status_not:NOT_YET_RELEASED,format_not_in:[MUSIC],sort:$sort){${MEDIA_FIELDS}}}}`;
  const data = await queryAniList<{ Page: { media: AniListMedia[] } }>(query, { sort: [sort], page, perPage }, `discover:${sort}:${page}:${perPage}`);
  return data.Page.media;
}

export type SuggestedAnimeItem = AniListMedia & {
  suggestionReason?: string;
};

export interface AnimeSuggestionsResult {
  items: SuggestedAnimeItem[];
  topGenres: string[];
  basedOnTitles: string[];
  usedMalSuggestions: boolean;
  profileCount: number;
  malUsernameUsed: string;
}

export async function fetchMalAnimeSuggestions(opts: {
  entries: WatchlistEntry[];
  malConnected: boolean;
  malUsername?: string;
  forceRefresh?: boolean;
  refreshCount?: number;
}): Promise<AnimeSuggestionsResult> {
  const cleanUser = (opts.malUsername || '').trim();
  let profileEntries = opts.entries;
  let effectiveUsername = cleanUser;

  if (profileEntries.length === 0) {
    const mapLoaded = (list: MalSyncResponse['entries']) =>
      list.map((e, idx) => ({ ...e, ownerId: 'mal', createdAtMs: idx, updatedAtMs: idx }));
    if (opts.malConnected) {
      const res = await fetch('/api/mal/me/list', { credentials: 'include', headers: malRequestHeaders() }).catch(() => null);
      if (res?.ok) {
        const json = (await res.json().catch(() => null)) as (MalSyncResponse & { refreshedToken?: string }) | null;
        if (json?.refreshedToken) writeMalSessionToken(json.refreshedToken);
        if (json?.username) effectiveUsername = json.username;
        if (Array.isArray(json?.entries)) profileEntries = mapLoaded(json.entries);
      }
    } else if (cleanUser) {
      const pub = await fetchMalUserList(cleanUser).catch(() => null);
      if (pub?.username) effectiveUsername = pub.username;
      if (Array.isArray(pub?.entries)) profileEntries = mapLoaded(pub.entries);
    }
  }

  const profileSig = profileEntries.slice(0, 60).map((e) => `${e.anilistId}:${e.rating}:${e.watchStatus}`).join(',');
  const cacheKey = opts.forceRefresh
    ? undefined
    : `anime:suggestions:${opts.malConnected ? 'oauth' : 'pub'}:${effectiveUsername.toLowerCase()}:${profileEntries.length}:${profileSig}`;

  return cachedRun(cacheKey, CACHE_TTL_MS, async () => {
    const refreshOffset = Math.max(0, opts.refreshCount || 0);
    const { excludedIds, excludedMalIds, genreWeights, topGenres, activeSeeds } = buildSuggestionProfileSeeds(
      profileEntries.map((e) => ({
        anilistId: e.anilistId,
        malId: e.malId,
        title: e.title,
        rating: e.rating,
        status: e.watchStatus,
        genres: e.genres,
      })),
      { completed: 'completed', active: 'watching', planned: 'plan_to_watch', dropped: 'dropped' },
      refreshOffset
    );

    const malTask = opts.malConnected
      ? fetch(`/api/mal/me/suggestions${opts.forceRefresh ? '?fresh=1' : ''}`, {
          credentials: 'include',
          headers: malRequestHeaders(),
        })
          .then(async (res) => {
            if (!res.ok) return { items: [] as AniListMedia[], username: '' };
            const json = (await res.json().catch(() => null)) as { items?: AniListMedia[]; username?: string; refreshedToken?: string } | null;
            if (json?.refreshedToken) writeMalSessionToken(json.refreshedToken);
            return { items: Array.isArray(json?.items) ? json.items : [], username: json?.username || '' };
          })
          .catch(() => ({ items: [] as AniListMedia[], username: '' }))
      : Promise.resolve({ items: [] as AniListMedia[], username: '' });

    type SeedNode = {
      id: number;
      title: { romaji: string; english: string | null };
      recommendations?: { nodes?: Array<{ rating?: number | null; mediaRecommendation?: (AniListMedia & { isAdult?: boolean }) | null }> };
    } | null;

    const seedTask =
      activeSeeds.length > 0
        ? queryAniList<Record<string, SeedNode>>(
            `query(${activeSeeds.map((_, i) => `$id${i}:Int`).join(',')}){${activeSeeds
              .map((_, i) => `s${i}:Media(id:$id${i},type:ANIME){id title{romaji english}recommendations(sort:[RATING_DESC],perPage:14){nodes{rating mediaRecommendation{${MEDIA_FIELDS} isAdult}}}}`)
              .join(' ')}}`,
            Object.fromEntries(activeSeeds.map((s, i) => [`id${i}`, s.entry.anilistId])),
            opts.forceRefresh ? undefined : `anime:seedrecs:${activeSeeds.map((s) => s.entry.anilistId).join(',')}`
          ).catch(() => ({} as Record<string, SeedNode>))
        : Promise.resolve({} as Record<string, SeedNode>);

    const genreTask =
      topGenres.length > 0
        ? fetchFilteredAnime(
            { genres: topGenres.slice(0, 3), minScore: 72, status: 'RELEASED', sort: refreshOffset % 2 === 1 ? 'SCORE_DESC' : 'POPULARITY_DESC' },
            1 + (refreshOffset % 3),
            40
          ).catch(() => ({ items: [] as AniListMedia[], hasNextPage: false, lastPage: 1 }))
        : Promise.resolve({ items: [] as AniListMedia[], hasNextPage: false, lastPage: 1 });

    const [malRes, seedRes, genreRes] = await Promise.all([malTask, seedTask, genreTask]);
    if (!effectiveUsername && malRes.username) effectiveUsername = malRes.username;

    const { items, basedOnTitles } = rankSuggestionCandidates<AniListMedia>({
      malItems: malRes.items.map((media) => ({
        media,
        reason: effectiveUsername ? `MAL Pick for @${effectiveUsername}` : 'MAL Profile Pick',
      })),
      seedNodes: activeSeeds.map((s, i) => ({ fallbackTitle: s.entry.title, node: seedRes[`s${i}`] })),
      genreItems: genreRes.items,
      topGenres,
      genreWeights,
      shouldKeep: (m): m is AniListMedia =>
        Boolean(m && !m.isAdult && m.format !== 'MUSIC' && m.status !== 'NOT_YET_RELEASED' && !excludedIds.has(m.id) && !(m.idMal && excludedMalIds.has(m.idMal))),
      forceRefresh: opts.forceRefresh,
      refreshOffset,
      seedSalt: 17,
    });

    return {
      items,
      topGenres: topGenres.slice(0, 3),
      basedOnTitles,
      usedMalSuggestions: malRes.items.length > 0,
      profileCount: profileEntries.length,
      malUsernameUsed: effectiveUsername,
    };
  });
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
      return safeReadJson<AniEmbedCheckResult>(response, 'AniEmbed check');
    },
    (res) => !res.probeFallback
  );
}

export async function fetchEpisodeGuide(anilistId: number): Promise<EpisodeGuideResponse> {
  return cachedRun(
    `epguide:${anilistId}`,
    15 * 60 * 1000,
    async () => {
      const response = await fetch(`/api/episodes/meta?id=${encodeURIComponent(anilistId)}`);
      if (!response.ok) throw new Error(`Episode guide failed (${response.status})`);
      return safeReadJson<EpisodeGuideResponse>(response, 'Episode guide');
    },
    (res) => Boolean(res && Object.keys(res.episodes || {}).length > 0)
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
  const data = await safeReadJson<MalSyncResponse & { error?: string }>(response, 'MyAnimeList lookup');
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
  const animeNodes = parseMalXmlElements(xmlText, 'myanimelist > anime', 'anime');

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
  const data = await safeReadJson<MalSyncResponse & { error?: string }>(response, 'MyAnimeList XML resolve');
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

export const getConnectedAnimeRelations = (media?: AniListMedia | null): ConnectedAnimeRelation[] =>
  mapRelationNodes(
    media?.relations?.edges,
    RELATION_PRIORITY,
    (edge) => edge.node?.type === 'ANIME',
    (_, fallback) => fallback
  );
