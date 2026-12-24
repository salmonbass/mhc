import {
  applyEraAndStatusVariables,
  buildSuggestionProfileSeeds,
  cachedRun,
  createClientCache,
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
  AniListMangaMedia,
  InstalledMangaSource,
  MangaEntry,
  MangaPagesResult,
  MangaReadStatus,
  MangaRelationEdge,
  MangaRepoResponse,
  MangaSearchResult,
  MangaSeriesDetail,
} from '../types/manga';

const MANGA_FIELDS = `id idMal title{romaji english native}coverImage{extraLarge large medium color}bannerImage format status chapters volumes countryOfOrigin averageScore startDate{year} genres description(asHtml:false)staff(perPage:3,sort:[RELEVANCE]){nodes{name{full}}}`;
const MANGA_DETAIL_FIELDS = `${MANGA_FIELDS} relations{edges{relationType(version:2) node{id type title{romaji english native} format chapters episodes coverImage{extraLarge large medium}}}}`;
const CACHE_TTL_MS = 5 * 60 * 1000;
const chapterPagesStore = createClientCache(80);
const queryAniListManga = <T,>(query: string, variables: Record<string, unknown>, key?: string) =>
  queryAniListGraphQL<T>(query, variables, key, 'AniList Manga request failed');

export type MangaDiscoverSort = 'TRENDING_DESC' | 'POPULARITY_DESC' | 'SCORE_DESC' | 'UPDATED_AT_DESC';

export async function fetchDiscoverMangaPage(
  sort: MangaDiscoverSort = 'TRENDING_DESC',
  page = 1,
  perPage = 48,
  countryOfOrigin?: 'JP' | 'KR' | 'CN'
): Promise<{ items: AniListMangaMedia[]; hasNextPage: boolean }> {
  const safePerPage = Math.min(50, Math.max(1, perPage));
  if (sort === 'TRENDING_DESC') {
    const country = countryOfOrigin || 'JP';
    const minStartDate = (Math.min(new Date().getFullYear(), 2026) - 4) * 10000 + 1231;
    const query = `query($page:Int,$perPage:Int,$country:CountryCode,$startAfter:FuzzyDateInt){Page(page:$page,perPage:$perPage){pageInfo{hasNextPage}media(type:MANGA,isAdult:false,countryOfOrigin:$country,format_in:[MANGA],status_not:NOT_YET_RELEASED,startDate_greater:$startAfter,averageScore_greater:70,popularity_greater:2500,sort:[TRENDING_DESC,SCORE_DESC,POPULARITY_DESC]){${MANGA_FIELDS} trending popularity}}}`;
    const data = await queryAniListManga<{
      Page: {
        pageInfo?: { hasNextPage?: boolean };
        media: Array<AniListMangaMedia & { trending?: number | null; popularity?: number | null }>;
      };
    }>(
      query,
      { page, perPage: safePerPage, country, startAfter: minStartDate },
      `manga:discover:TRENDING_DESC:${page}:${safePerPage}:${country}:${minStartDate}:v4`
    );

    const ranked = (data.Page.media || [])
      .map((item) => {
        const trendPts = (item.trending || 0) * 1.3;
        const scorePts = Math.max(0, (item.averageScore || 71) - 68) * 1.4;
        const popPts = Math.log10(Math.max(1000, item.popularity || 1000)) * 6;
        return { item, rank: trendPts + scorePts + popPts };
      })
      .sort((a, b) => b.rank - a.rank)
      .map(({ item }) => item);

    return {
      items: ranked,
      hasNextPage: Boolean(data.Page.pageInfo?.hasNextPage),
    };
  }

  const query = `query($sort:[MediaSort],$page:Int,$perPage:Int,$country:CountryCode){Page(page:$page,perPage:$perPage){pageInfo{hasNextPage}media(type:MANGA,isAdult:false,countryOfOrigin:$country,sort:$sort){${MANGA_FIELDS}}}}`;
  const data = await queryAniListManga<{
    Page: { pageInfo?: { hasNextPage?: boolean }; media: AniListMangaMedia[] };
  }>(
    query,
    { sort: [sort], page, perPage: safePerPage, ...(countryOfOrigin ? { country: countryOfOrigin } : {}) },
    `manga:discover:${sort}:${page}:${safePerPage}:${countryOfOrigin || 'ALL'}`
  );
  return {
    items: data.Page.media || [],
    hasNextPage: Boolean(data.Page.pageInfo?.hasNextPage),
  };
}

export async function fetchDiscoverManga(
  sort: MangaDiscoverSort = 'TRENDING_DESC',
  page = 1,
  perPage = 48,
  countryOfOrigin?: 'JP' | 'KR' | 'CN'
): Promise<AniListMangaMedia[]> {
  const res = await fetchDiscoverMangaPage(sort, page, perPage, countryOfOrigin);
  return res.items;
}

export async function searchAniListManga(search: string, page = 1, perPage = 24): Promise<AniListMangaMedia[]> {
  const clean = search.trim();
  if (!clean) return fetchDiscoverManga('TRENDING_DESC', page, perPage);
  const query = `query($search:String,$page:Int,$perPage:Int){Page(page:$page,perPage:$perPage){media(search:$search,type:MANGA,isAdult:false,sort:[SEARCH_MATCH,POPULARITY_DESC]){${MANGA_FIELDS}}}}`;
  const data = await queryAniListManga<{ Page: { media: AniListMangaMedia[] } }>(
    query,
    { search: clean, page, perPage },
    `manga:search:${clean.toLowerCase()}:${page}:${perPage}`
  );
  return data.Page.media || [];
}

export const POPULAR_MANGA_THEMES = [
  'Isekai',
  'Shounen',
  'Seinen',
  'Shoujo',
  'School',
  'Magic',
  'Dark Fantasy',
  'Martial Arts',
  'Reincarnation',
  'Time Manipulation',
  'Regression',
  'Dungeon',
  'Cultivation',
  'Post-Apocalyptic',
  'Survival',
  'Samurai',
  'Vampire',
  'Villainess',
  'Historical',
  'Anti-Hero',
  'Found Family',
  'Tragedy',
  'Psychological',
  'Crime',
] as const;

export interface MangaFilterParams {
  genres?: string[];
  tags?: string[];
  originFormat?: 'ALL' | 'JP' | 'KR' | 'CN' | 'ONE_SHOT' | 'NOVEL';
  status?: 'RELEASED' | 'RELEASING' | 'FINISHED' | 'NOT_YET_RELEASED' | 'ALL';
  minScore?: number;
  era?: 'ALL' | '2020s' | '2010s' | '2000s' | 'CLASSIC';
  chapterLength?: 'ALL' | 'SHORT' | 'MEDIUM' | 'LONG';
  sort?: 'POPULARITY_DESC' | 'SCORE_DESC' | 'TRENDING_DESC' | 'START_DATE_DESC' | 'FAVOURITES_DESC';
}

function buildMangaFilterVariables(filters: MangaFilterParams, page: number, perPage: number) {
  const vars: Record<string, unknown> = { page, perPage };
  if (filters.originFormat === 'JP' || filters.originFormat === 'KR' || filters.originFormat === 'CN') {
    vars.countryOfOrigin = filters.originFormat;
  } else if (filters.originFormat === 'ONE_SHOT' || filters.originFormat === 'NOVEL') {
    vars.formatIn = [filters.originFormat];
  }
  applyEraAndStatusVariables(vars, filters);
  if (filters.chapterLength === 'SHORT') Object.assign(vars, { chaptersGreater: 0, chaptersLesser: 31 });
  else if (filters.chapterLength === 'MEDIUM') Object.assign(vars, { chaptersGreater: 30, chaptersLesser: 101 });
  else if (filters.chapterLength === 'LONG') vars.chaptersGreater = 100;
  return vars;
}

export async function fetchFilteredManga(
  filters: MangaFilterParams,
  page = 1,
  perPage = 25
): Promise<{ items: AniListMangaMedia[]; hasNextPage: boolean; lastPage: number }> {
  const query = `query($page:Int,$perPage:Int,$sort:[MediaSort],$genreIn:[String],$tagIn:[String],$countryOfOrigin:CountryCode,$formatIn:[MediaFormat],$status:MediaStatus,$statusNot:MediaStatus,$averageScoreGreater:Int,$startDateGreater:FuzzyDateInt,$startDateLesser:FuzzyDateInt,$chaptersGreater:Int,$chaptersLesser:Int){Page(page:$page,perPage:$perPage){pageInfo{hasNextPage lastPage}media(type:MANGA,isAdult:false,genre_in:$genreIn,tag_in:$tagIn,countryOfOrigin:$countryOfOrigin,format_in:$formatIn,status:$status,status_not:$statusNot,averageScore_greater:$averageScoreGreater,startDate_greater:$startDateGreater,startDate_lesser:$startDateLesser,chapters_greater:$chaptersGreater,chapters_lesser:$chaptersLesser,sort:$sort){${MANGA_FIELDS}}}}`;
  const variables = buildMangaFilterVariables(filters, page, perPage);
  const data = await queryAniListManga<{ Page: { pageInfo: { hasNextPage: boolean; lastPage: number }; media: AniListMangaMedia[] } }>(
    query,
    variables,
    `manga:filtered:${JSON.stringify(variables)}`
  );
  return {
    items: data.Page.media || [],
    hasNextPage: Boolean(data.Page.pageInfo?.hasNextPage),
    lastPage: Math.max(1, Number(data.Page.pageInfo?.lastPage || 1)),
  };
}

export const fetchRandomFilteredManga = (
  filters: MangaFilterParams,
  excludeId?: number,
  excludeIds?: ReadonlySet<number>
) => sampleRandomFromPagedQuery((page, perPage) => fetchFilteredManga(filters, page, perPage), excludeId, excludeIds);

export type SuggestedMangaItem = AniListMangaMedia & {
  suggestionReason?: string;
};

export interface MangaSuggestionsResult {
  items: SuggestedMangaItem[];
  topGenres: string[];
  basedOnTitles: string[];
  profileCount: number;
  malUsernameUsed: string;
}

function inferOriginFromFormat(format: string | undefined): 'JP' | 'KR' | 'CN' | null {
  const upper = (format || '').toUpperCase();
  if (upper.includes('MANHWA')) return 'KR';
  if (upper.includes('MANHUA')) return 'CN';
  if (upper.includes('MANGA') || upper.includes('ONE')) return 'JP';
  return null;
}

export async function fetchMalMangaSuggestions(opts: {
  mangaEntries: MangaEntry[];
  malConnected: boolean;
  malUsername?: string;
  forceRefresh?: boolean;
  refreshCount?: number;
}): Promise<MangaSuggestionsResult> {
  const cleanUser = (opts.malUsername || '').trim();
  let profileEntries = opts.mangaEntries;
  let effectiveUsername = cleanUser;

  if (profileEntries.length === 0) {
    const req = opts.malConnected
      ? fetch('/api/mal/me/mangalist', { credentials: 'include', headers: malRequestHeaders() })
      : cleanUser
        ? fetch(`/api/mal/mangalist?username=${encodeURIComponent(cleanUser)}`)
        : null;
    const res = req ? await req.catch(() => null) : null;
    if (res?.ok) {
      const json = (await res.json().catch(() => null)) as { username?: string; refreshedToken?: string; entries?: MangaEntry[] } | null;
      if (json?.refreshedToken) writeMalSessionToken(json.refreshedToken);
      if (json?.username) effectiveUsername = json.username;
      if (Array.isArray(json?.entries)) profileEntries = json.entries;
    }
  }

  const profileSig = profileEntries.slice(0, 60).map((e) => `${e.anilistId || e.malId || e.mangaKey}:${e.rating}:${e.readStatus}`).join(',');
  const cacheKey = opts.forceRefresh
    ? undefined
    : `manga:suggestions:${opts.malConnected ? 'oauth' : 'pub'}:${effectiveUsername.toLowerCase()}:${profileEntries.length}:${profileSig}`;

  return cachedRun(cacheKey, CACHE_TTL_MS, async () => {
    const refreshOffset = Math.max(0, opts.refreshCount || 0);
    const { excludedIds, excludedMalIds, genreWeights, extraTagWeights, topGenres, activeSeeds } = buildSuggestionProfileSeeds(
      profileEntries.map((e) => ({
        anilistId: e.anilistId,
        malId: e.malId,
        title: e.title,
        rating: e.rating,
        status: e.readStatus,
        genres: e.genres,
        extraTag: inferOriginFromFormat(e.format) || undefined,
      })),
      { completed: 'completed', active: 'reading', planned: 'plan_to_read', dropped: 'dropped' },
      refreshOffset
    );
    const dominantOrigin = Array.from(extraTagWeights.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];

    type SeedNode = {
      id: number;
      title: { romaji: string; english: string | null };
      recommendations?: { nodes?: Array<{ rating?: number | null; mediaRecommendation?: (AniListMangaMedia & { isAdult?: boolean }) | null }> };
    } | null;

    const seedTask =
      activeSeeds.length > 0
        ? queryAniListManga<Record<string, SeedNode>>(
            `query(${activeSeeds.map((_, i) => `$id${i}:Int`).join(',')}){${activeSeeds
              .map(
                (s, i) =>
                  `s${i}:Media(${s.entry.anilistId > 0 ? `id:$id${i}` : `idMal:$id${i}`},type:MANGA){id title{romaji english}recommendations(sort:[RATING_DESC],perPage:14){nodes{rating mediaRecommendation{${MANGA_FIELDS} isAdult}}}}`
              )
              .join(' ')}}`,
            Object.fromEntries(activeSeeds.map((s, i) => [`id${i}`, s.entry.anilistId > 0 ? s.entry.anilistId : s.entry.malId])),
            `manga:seedrecs:${opts.forceRefresh ? `f${refreshOffset}:` : ''}${activeSeeds.map((s) => s.entry.anilistId || s.entry.malId).join(',')}`
          ).catch(() => ({} as Record<string, SeedNode>))
        : Promise.resolve({} as Record<string, SeedNode>);

    const genreTask =
      topGenres.length > 0
        ? fetchFilteredManga(
            { genres: topGenres.slice(0, 3), minScore: 72, status: 'RELEASED', sort: refreshOffset % 2 === 1 ? 'SCORE_DESC' : 'POPULARITY_DESC' },
            1 + (refreshOffset % 3),
            48
          ).catch(() => ({ items: [] as AniListMangaMedia[], hasNextPage: false, lastPage: 1 }))
        : Promise.resolve({ items: [] as AniListMangaMedia[], hasNextPage: false, lastPage: 1 });

    const [seedRes, genreRes] = await Promise.all([seedTask, genreTask]);

    const { items, basedOnTitles } = rankSuggestionCandidates<AniListMangaMedia>({
      seedNodes: activeSeeds.map((s, i) => ({ fallbackTitle: s.entry.title, node: seedRes[`s${i}`] })),
      genreItems: genreRes.items,
      topGenres,
      genreWeights,
      extraTasteBoost: (media) => (dominantOrigin && media.countryOfOrigin === dominantOrigin ? 8 : 0),
      shouldKeep: (m): m is AniListMangaMedia =>
        Boolean(m && !m.isAdult && m.status !== 'NOT_YET_RELEASED' && !excludedIds.has(m.id) && !(m.idMal && excludedMalIds.has(m.idMal))),
      forceRefresh: opts.forceRefresh,
      refreshOffset,
      seedSalt: 19,
    });

    return {
      items,
      topGenres: topGenres.slice(0, 3),
      basedOnTitles,
      profileCount: profileEntries.length,
      malUsernameUsed: effectiveUsername,
    };
  });
}

export async function fetchAniListMangaById(id: number): Promise<AniListMangaMedia> {
  const data = await queryAniListManga<{ Media: AniListMangaMedia }>(
    `query($id:Int){Media(id:$id,type:MANGA){${MANGA_DETAIL_FIELDS}}}`,
    { id },
    `manga:id:detail:${id}`
  );
  return data.Media;
}

export async function fetchAniListMangaByMalId(malId: number): Promise<AniListMangaMedia> {
  const data = await queryAniListManga<{ Media: AniListMangaMedia }>(
    `query($malId:Int){Media(idMal:$malId,type:MANGA){${MANGA_FIELDS}}}`,
    { malId },
    `manga:mal:${malId}`
  );
  return data.Media;
}

export function parseMangaReference(input: string): { kind: 'anilist' | 'mal'; id: number } | null {
  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    return id > 0 ? { kind: 'anilist', id } : null;
  }
  const malMatch = trimmed.match(/myanimelist\.net\/manga\/(\d+)/i);
  if (malMatch?.[1] && Number(malMatch[1]) > 0) return { kind: 'mal', id: Number(malMatch[1]) };
  const alMatch = trimmed.match(/anilist\.co\/manga\/(\d+)/i);
  if (alMatch?.[1] && Number(alMatch[1]) > 0) return { kind: 'anilist', id: Number(alMatch[1]) };
  return null;
}

export async function resolveMangaFromReference(input: string): Promise<AniListMangaMedia | null> {
  const parsed = parseMangaReference(input);
  return parsed ? (parsed.kind === 'mal' ? fetchAniListMangaByMalId(parsed.id) : fetchAniListMangaById(parsed.id)) : null;
}

export function getMangaDisplayTitle(media: AniListMangaMedia): string {
  return media.title.english || media.title.romaji || media.title.native || `Manga #${media.id}`;
}

export function getMangaFormatLabel(media: AniListMangaMedia): string {
  if (media.countryOfOrigin === 'KR') return 'Manhwa';
  if (media.countryOfOrigin === 'CN') return 'Manhua';
  if (media.format === 'ONE_SHOT') return 'One-Shot';
  if (media.format === 'NOVEL') return 'Light Novel';
  return 'Manga';
}

const MANGA_RELATION_PRIORITY: Record<string, { order: number; label: string }> = {
  PREQUEL: { order: 0, label: 'Prequel' },
  SEQUEL: { order: 1, label: 'Sequel' },
  PARENT: { order: 2, label: 'Main Story' },
  SIDE_STORY: { order: 3, label: 'Side Story' },
  SPIN_OFF: { order: 4, label: 'Spin-Off' },
  ADAPTATION: { order: 5, label: 'Anime Adaptation' },
  ALTERNATIVE: { order: 6, label: 'Alternative' },
  SUMMARY: { order: 7, label: 'Summary' },
  CHARACTER: { order: 8, label: 'Crossover' },
  OTHER: { order: 9, label: 'Related' },
};

export interface ConnectedMangaRelation {
  relationType: string;
  label: string;
  node: MangaRelationEdge['node'];
}

export const getConnectedMangaRelations = (media?: AniListMangaMedia | null): ConnectedMangaRelation[] =>
  mapRelationNodes(
    media?.relations?.edges,
    MANGA_RELATION_PRIORITY,
    (edge) => edge.node?.type === 'MANGA' || edge.node?.type === 'ANIME',
    (edge, fallback) => (edge.node?.type === 'ANIME' && edge.relationType === 'ADAPTATION' ? 'Anime Adaptation' : fallback),
    (a, b) => (a.node.type === 'MANGA' ? 0 : 1) - (b.node.type === 'MANGA' ? 0 : 1)
  );

function normMangaTitleKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export async function resolveMangaMalId(
  entry: Pick<MangaEntry, 'malId' | 'anilistId' | 'title'>
): Promise<{ malId: number; anilistId?: number }> {
  if (entry.malId && entry.malId > 0) {
    return { malId: entry.malId, anilistId: entry.anilistId || undefined };
  }
  if (entry.anilistId && entry.anilistId > 0) {
    const media = await fetchAniListMangaById(entry.anilistId).catch(() => null);
    if (media?.idMal) return { malId: media.idMal, anilistId: media.id };
  }
  if (entry.title.trim()) {
    const results = await searchAniListManga(entry.title, 1, 6).catch(() => []);
    const target = normMangaTitleKey(entry.title);
    const exact = results.find(
      (m) =>
        Boolean(m.idMal) &&
        (normMangaTitleKey(m.title.english || '') === target ||
          normMangaTitleKey(m.title.romaji || '') === target ||
          normMangaTitleKey(m.title.native || '') === target)
    );
    const hit = exact || results.find((m) => Boolean(m.idMal));
    if (hit?.idMal) return { malId: hit.idMal, anilistId: hit.id };
  }
  return { malId: 0 };
}

export interface MalMangaSyncResponse {
  username?: string;
  totalMalCount: number;
  matchedCount: number;
  entries: Array<Partial<MangaEntry> & { mangaKey: string }>;
}

export async function fetchMalMangaUserList(username: string): Promise<MalMangaSyncResponse> {
  const response = await fetch(`/api/mal/mangalist?username=${encodeURIComponent(username.trim())}`);
  const data = await safeReadJson<MalMangaSyncResponse & { error?: string }>(response, 'MyAnimeList manga lookup');
  if (!response.ok) throw new Error(data.error || `MyAnimeList manga lookup failed (${response.status})`);
  return data;
}

function mapMalMangaXmlStatus(rawStatus: string): MangaReadStatus {
  const n = rawStatus.trim().toLowerCase();
  if (n === 'reading' || n === '1') return 'reading';
  if (n === 'completed' || n === '2') return 'completed';
  if (n === 'on-hold' || n === 'on hold' || n === '3') return 'on_hold';
  if (n === 'dropped' || n === '4') return 'dropped';
  return 'plan_to_read';
}

export async function parseAndResolveMalMangaXml(xmlText: string): Promise<MalMangaSyncResponse> {
  const mangaNodes = parseMalXmlElements(xmlText, 'myanimelist > manga', 'manga');

  const parsedItems = mangaNodes
    .map((node) => {
      const malId = Number(node.querySelector('manga_mangadb_id')?.textContent || 0);
      if (!Number.isInteger(malId) || malId <= 0) return null;
      return {
        malId,
        readStatus: mapMalMangaXmlStatus(node.querySelector('my_status')?.textContent || 'Plan to Read'),
        currentChapter: Math.max(0, Math.floor(Number(node.querySelector('my_read_chapters')?.textContent || 0))),
        rating: Math.max(0, Math.min(10, Math.floor(Number(node.querySelector('my_score')?.textContent || 0)))),
        notes: (node.querySelector('my_comments')?.textContent || '').slice(0, 1000),
        title: node.querySelector('manga_title')?.textContent || '',
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const response = await fetch('/api/mal/resolve-manga', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: parsedItems }),
  });
  const data = await safeReadJson<MalMangaSyncResponse & { error?: string }>(response, 'MyAnimeList manga XML resolve');
  if (!response.ok) throw new Error(data.error || `Failed to resolve MyAnimeList Manga XML (${response.status})`);
  return data;
}

export async function fetchMangaRepository(repoUrl: string, refresh = false): Promise<MangaRepoResponse> {
  const params = new URLSearchParams({ url: repoUrl.trim() });
  if (refresh) params.set('refresh', '1');
  const res = await fetch(`/api/manga/repo?${params.toString()}`);
  const data = await safeReadJson<MangaRepoResponse & { error?: string }>(res, 'Repository fetch');
  if (!res.ok) throw new Error(data.error || `Repository fetch failed (${res.status})`);
  return data;
}

export async function searchMangaSource(
  sourceId: string,
  query: string,
  baseUrl?: string
): Promise<{ results: MangaSearchResult[]; error?: string }> {
  const cleanQuery = query.trim();
  const key = `manga:srcsearch:${sourceId}|${baseUrl || ''}|${cleanQuery.toLowerCase()}`;
  return cachedRun(
    key,
    2 * 60 * 1000,
    async () => {
      const params = new URLSearchParams({ source: sourceId, q: cleanQuery });
      if (baseUrl) params.set('baseUrl', baseUrl);
      const res = await fetch(`/api/manga/search?${params.toString()}`);
      const data = await safeReadJson<{ results?: MangaSearchResult[]; error?: string }>(res, 'Manga source search');
      if (!res.ok && !data.results?.length) throw new Error(data.error || `Source search failed (${res.status})`);
      return { results: data.results || [], error: data.error };
    },
    (res) => !res.error && res.results.length > 0
  );
}

export async function fetchMangaSeriesDetail(
  sourceId: string,
  id: string,
  url?: string,
  baseUrl?: string
): Promise<MangaSeriesDetail> {
  const key = `manga:srcseries:${sourceId}|${id}|${url || ''}|${baseUrl || ''}`;
  return cachedRun(
    key,
    3 * 60 * 1000,
    async () => {
      const params = new URLSearchParams({ source: sourceId, id });
      if (url) params.set('url', url);
      if (baseUrl) params.set('baseUrl', baseUrl);
      const res = await fetch(`/api/manga/series?${params.toString()}`);
      const data = await safeReadJson<MangaSeriesDetail & { error?: string }>(res, 'Manga chapter list');
      if (!res.ok) throw new Error(data.error || `Could not load chapters (${res.status})`);
      return data;
    },
    (res) => !res.sourceBlocked && Array.isArray(res.chapters) && res.chapters.length > 0
  );
}

export function computeTotalChaptersFromDetail(detail?: MangaSeriesDetail | null): number {
  if (!detail) return 0;
  if (typeof detail.totalChapters === 'number' && detail.totalChapters > 0) {
    return Math.min(10000, Math.floor(detail.totalChapters));
  }
  const chapters = detail.chapters || [];
  if (chapters.length === 0) return 0;
  let maxNum = 0;
  for (const ch of chapters) {
    const n = Number(ch?.chapterNumber || 0);
    if (Number.isFinite(n) && n > maxNum && n <= 10000) maxNum = n;
  }
  return Math.min(10000, maxNum > 0 ? Math.floor(maxNum) : chapters.length);
}

export async function resolveMangaChapterCount(
  entry: Pick<MangaEntry, 'title' | 'titleRomaji' | 'malId' | 'sourceId' | 'sourceMangaId' | 'sourceUrl'> & {
    baseUrl?: string;
  }
): Promise<{ totalChapters: number; sourceUsed?: string; sourceId?: string; sourceMangaId?: string; sourceUrl?: string }> {
  const params = new URLSearchParams();
  if (entry.title?.trim()) params.set('title', entry.title.trim());
  if (entry.titleRomaji?.trim() && entry.titleRomaji.trim() !== entry.title?.trim()) {
    params.set('titleRomaji', entry.titleRomaji.trim());
  }
  if (entry.malId && entry.malId > 0) params.set('malId', String(entry.malId));
  if (entry.sourceId) params.set('sourceId', entry.sourceId);
  if (entry.sourceMangaId) params.set('sourceMangaId', entry.sourceMangaId);
  if (entry.sourceUrl) params.set('sourceUrl', entry.sourceUrl);
  if (entry.baseUrl) params.set('baseUrl', entry.baseUrl);
  const res = await fetch(`/api/manga/chapter-count?${params.toString()}`);
  if (!res.ok) return { totalChapters: 0 };
  const data = await safeReadJson<{
    totalChapters?: number;
    sourceUsed?: string;
    sourceId?: string;
    sourceMangaId?: string;
    sourceUrl?: string;
  }>(res, 'Chapter count lookup').catch(() => ({ totalChapters: 0 as number, sourceUsed: undefined, sourceId: undefined, sourceMangaId: undefined, sourceUrl: undefined }));
  return {
    totalChapters: Math.max(0, Math.min(10000, Math.floor(Number(data.totalChapters || 0)))),
    sourceUsed: data.sourceUsed,
    sourceId: data.sourceId,
    sourceMangaId: data.sourceMangaId,
    sourceUrl: data.sourceUrl,
  };
}

const CHAPTER_CACHE_TTL_MS = 15 * 60 * 1000;
const makeChapterPagesCacheKey = (sourceId: string, chapterId: string, url?: string, baseUrl?: string) =>
  `${sourceId}|${chapterId}|${url || ''}|${baseUrl || ''}`;

export function getCachedMangaChapterPages(sourceId: string, chapterId: string, url?: string, baseUrl?: string): MangaPagesResult | null {
  const hit = chapterPagesStore.data.get(makeChapterPagesCacheKey(sourceId, chapterId, url, baseUrl));
  if (hit && hit.expiresAt > Date.now()) return hit.value as MangaPagesResult;
  return null;
}

export function fetchMangaChapterPages(
  sourceId: string,
  chapterId: string,
  url?: string,
  baseUrl?: string,
  bypassCache = false
): Promise<MangaPagesResult> {
  return cachedRun(
    makeChapterPagesCacheKey(sourceId, chapterId, url, baseUrl),
    CHAPTER_CACHE_TTL_MS,
    async () => {
      const params = new URLSearchParams({ source: sourceId, chapterId });
      if (url) params.set('url', url);
      if (baseUrl) params.set('baseUrl', baseUrl);
      const res = await fetch(`/api/manga/pages?${params.toString()}`);
      const data = await safeReadJson<MangaPagesResult & { error?: string }>(res, 'Manga chapter pages');
      if (!res.ok) throw new Error(data.error || `Could not load pages (${res.status})`);
      return data;
    },
    (data) => Boolean(data.pages?.length > 0 && !data.sourceBlocked),
    chapterPagesStore,
    bypassCache
  );
}

export function scoreMangaTitleMatch(queries: string[], candidate: string): number {
  const cand = normMangaTitleKey(candidate);
  if (!cand) return 0;
  const candWords = cand.split(' ').filter(Boolean);
  const candHasNovel = /\b(?:light\s+novel|web\s+novel|novel)\b/.test(cand);
  let best = 0;
  for (const rawQ of queries) {
    const q = normMangaTitleKey(rawQ);
    if (!q) continue;
    if (cand === q) return 100;
    const qWords = q.split(' ').filter(Boolean);
    if (qWords.length === 0 || candWords.length === 0) continue;
    const qHasNovel = /\b(?:light\s+novel|web\s+novel|novel)\b/.test(q);
    let score = 0;
    const qSet = new Set(qWords);
    const shared = candWords.filter((w) => qSet.has(w)).length;
    const ratio = shared / Math.max(qWords.length, candWords.length);
    if (ratio >= 0.5) {
      score = Math.max(score, Math.round(ratio * 90));
    }
    if (cand.includes(q) || q.includes(cand)) {
      const lenRatio = Math.min(cand.length, q.length) / Math.max(cand.length, q.length);
      score = Math.max(score, Math.round(60 + lenRatio * 35));
    }
    if (score > 0 && candHasNovel && !qHasNovel) {
      score = Math.max(10, score - 28);
    }
    best = Math.max(best, score);
  }
  return best;
}

export interface AutoResolvedMangaSeries {
  detail: MangaSeriesDetail | null;
  matches: MangaSearchResult[];
  baseUrl?: string;
  switchedFromSourceId?: string;
  error?: string;
}

export async function resolveBestMangaSeriesWithChapters(opts: {
  titles: string[];
  installedSources: InstalledMangaSource[];
  preferredSource?: {
    sourceId?: string;
    sourceMangaId?: string;
    sourceUrl?: string;
    baseUrl?: string;
  };
  excludeSourceIds?: string[];
  allowFallback?: boolean;
  requiredChapterNumber?: number;
}): Promise<AutoResolvedMangaSeries> {
  const cleanTitles = Array.from(new Set(opts.titles.map((t) => t.trim()).filter(Boolean)));
  const excluded = new Set((opts.excludeSourceIds || []).map((s) => s.toLowerCase()));
  const prefSrcId = opts.preferredSource?.sourceId || 'weebcentral';
  const allowFallback = opts.allowFallback !== false;

  const findInstalled = (id: string) =>
    opts.installedSources.find(
      (s) => s.sourceId.toLowerCase() === id.toLowerCase() || s.adapterId.toLowerCase() === id.toLowerCase()
    );

  const hasUsableChapters = (d: MangaSeriesDetail | null | undefined): boolean => {
    if (!d || d.sourceBlocked || !Array.isArray(d.chapters) || d.chapters.length === 0) return false;
    if (typeof opts.requiredChapterNumber === 'number' && opts.requiredChapterNumber > 0) {
      return d.chapters.some((c) => Math.abs(c.chapterNumber - opts.requiredChapterNumber!) < 0.05);
    }
    return true;
  };

  let lastDetail: MangaSeriesDetail | null = null;
  let lastError: string | undefined;
  let collectedMatches: MangaSearchResult[] = [];

  const prefBoundId = opts.preferredSource?.sourceMangaId || '';
  const prefBoundUrl = opts.preferredSource?.sourceUrl || '';
  const prefInst = findInstalled(prefSrcId);
  const prefBaseUrl = opts.preferredSource?.baseUrl || prefInst?.baseUrl;

  if ((prefBoundId || prefBoundUrl) && !excluded.has(prefSrcId.toLowerCase())) {
    try {
      const directDetail = await fetchMangaSeriesDetail(
        prefSrcId,
        prefBoundId || prefBoundUrl,
        prefBoundUrl,
        prefBaseUrl
      );
      lastDetail = directDetail;
      if (hasUsableChapters(directDetail)) {
        return { detail: directDetail, matches: [], baseUrl: prefBaseUrl };
      }
      if (directDetail.warning) lastError = directDetail.warning;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Could not load manga chapters.';
    }
  }

  if (!allowFallback || cleanTitles.length === 0) {
    return { detail: lastDetail, matches: [], baseUrl: prefBaseUrl, error: lastError };
  }

  // Build ordered candidate sources: preferred first, then built-ins, then other installed extensions
  const orderedIds: string[] = [];
  const pushId = (id: string) => {
    const clean = id.trim();
    if (!clean) return;
    if (excluded.has(clean.toLowerCase())) return;
    if (!orderedIds.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
      orderedIds.push(clean);
    }
  };

  pushId(prefSrcId);
  pushId('weebcentral');
  pushId('mangapill');
  pushId('mangadex');
  for (const s of opts.installedSources) {
    if (!s.nsfw && (s.lang === 'en' || s.lang === 'all')) {
      pushId(s.adapterId === 'generic' ? s.sourceId : s.adapterId);
    }
  }

  // Cap external custom generic scrapers so broken sites don't stall UX
  const builtInSet = new Set(['weebcentral', 'mangapill', 'mangadex']);
  const candidates = orderedIds
    .filter((id, idx) => builtInSet.has(id.toLowerCase()) || idx < 6);

  for (const candId of candidates) {
    const candInst = findInstalled(candId);
    const candAdapterOrId =
      candInst?.adapterId === 'generic' ? candInst.sourceId : candInst?.adapterId || candId;
    const candBaseUrl =
      candId.toLowerCase() === prefSrcId.toLowerCase()
        ? prefBaseUrl || candInst?.baseUrl
        : candInst?.baseUrl;

    let rankedMatches: Array<{ item: MangaSearchResult; score: number }> = [];
    for (const q of cleanTitles.slice(0, 2)) {
      const searchRes = await searchMangaSource(candAdapterOrId, q, candBaseUrl).catch(() => ({
        results: [] as MangaSearchResult[],
      }));
      if (searchRes.results.length === 0) continue;

      const scored = searchRes.results
        .map((item) => ({
          item,
          score: scoreMangaTitleMatch(cleanTitles, item.title),
        }))
        .sort((a, b) => b.score - a.score);

      const good = scored.filter((s) => s.score >= 50);
      rankedMatches = good.length > 0 ? good : scored.slice(0, 1);
      if (rankedMatches[0] && rankedMatches[0].score >= 65) break;
    }

    if (rankedMatches.length === 0) continue;
    if (collectedMatches.length === 0) {
      collectedMatches = rankedMatches.slice(0, 8).map((r) => r.item);
    }

    for (const { item } of rankedMatches.slice(0, 2)) {
      try {
        const detail = await fetchMangaSeriesDetail(
          item.sourceId,
          item.sourceMangaId || item.sourceUrl,
          item.sourceUrl,
          item.baseUrl || candBaseUrl
        );
        if (!lastDetail) lastDetail = detail;
        if (hasUsableChapters(detail)) {
          const actualSrcId = detail.sourceId || item.sourceId;
          return {
            detail,
            matches: rankedMatches.slice(0, 12).map((r) => r.item),
            baseUrl: item.baseUrl || candBaseUrl,
            switchedFromSourceId:
              actualSrcId.toLowerCase() !== prefSrcId.toLowerCase() ? prefSrcId : undefined,
          };
        }
        if (detail.warning) lastError = detail.warning;
      } catch (err) {
        lastError = err instanceof Error ? err.message : lastError;
      }
    }
  }

  return {
    detail: lastDetail,
    matches: collectedMatches,
    baseUrl: prefBaseUrl,
    error: lastError,
  };
}
