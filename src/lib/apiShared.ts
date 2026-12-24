const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAL_SESSION_STORAGE_KEY = 'mhc_mal_session_v1';

interface CacheStore {
  data: Map<string, { value: unknown; expiresAt: number }>;
  inFlight: Map<string, Promise<unknown>>;
  maxEntries: number;
}

export function createClientCache(maxEntries = 200): CacheStore {
  return { data: new Map(), inFlight: new Map(), maxEntries };
}

export const sharedApiCache = createClientCache(220);

export async function cachedRun<T>(
  key: string | undefined,
  ttlMs: number,
  fn: () => Promise<T>,
  shouldCache: (val: T) => boolean = () => true,
  store: CacheStore = sharedApiCache,
  bypassCache = false
): Promise<T> {
  if (key && !bypassCache) {
    const hit = store.data.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      store.data.delete(key);
      store.data.set(key, hit);
      return hit.value as T;
    }
    if (hit) store.data.delete(key);

    const pending = store.inFlight.get(key);
    if (pending) return pending as Promise<T>;
  }

  const req = (async () => {
    const val = await fn();
    if (key && shouldCache(val)) {
      if (store.data.size >= store.maxEntries) {
        const oldest = store.data.keys().next().value;
        if (oldest !== undefined) store.data.delete(oldest);
      }
      store.data.set(key, { value: val, expiresAt: Date.now() + ttlMs });
    }
    return val;
  })();

  if (key) store.inFlight.set(key, req);
  try {
    return await req;
  } finally {
    if (key && store.inFlight.get(key) === req) {
      store.inFlight.delete(key);
    }
  }
}

export async function safeReadJson<T>(res: Response, fallbackLabel = 'API request'): Promise<T> {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();
  const trimmed = text.trimStart();
  const looksHtml = ct.includes('text/html') || /^<!doctype\b|^<html\b/i.test(trimmed);
  if (looksHtml) {
    throw new Error(
      res.status === 404
        ? `${fallbackLabel} endpoint is unavailable (404). Make sure the backend server is running.`
        : `${fallbackLabel} received an HTML page instead of JSON (HTTP ${res.status}). The backend or upstream service may be unavailable.`
    );
  }
  if (!trimmed) {
    throw new Error(`${fallbackLabel} returned an empty response (HTTP ${res.status}).`);
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(`${fallbackLabel} returned invalid JSON (HTTP ${res.status}).`);
  }
}

export async function queryAniListGraphQL<T>(
  query: string,
  variables: Record<string, unknown>,
  cacheKey?: string,
  errorPrefix = 'AniList API request failed'
): Promise<T> {
  return cachedRun(cacheKey, CACHE_TTL_MS, async () => {
    const res = await fetch(ANILIST_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`${errorPrefix} (${res.status})`);
    const json = await safeReadJson<{ data?: T; errors?: Array<{ message: string }> }>(res, errorPrefix);
    if (json.errors?.length) throw new Error(json.errors[0].message || 'AniList query returned an error');
    if (!json.data) throw new Error('AniList returned empty response');
    return json.data;
  });
}

export function applyEraAndStatusVariables(
  vars: Record<string, unknown>,
  opts: {
    genres?: string[];
    tags?: string[];
    status?: string;
    minScore?: number;
    era?: string;
    sort?: string;
  }
) {
  vars.sort = [opts.sort || 'POPULARITY_DESC'];
  if (opts.genres?.length) vars.genreIn = opts.genres;
  if (opts.tags?.length) vars.tagIn = opts.tags;
  if (opts.status === 'RELEASING' || opts.status === 'FINISHED' || opts.status === 'NOT_YET_RELEASED') {
    vars.status = opts.status;
  } else if (opts.status !== 'ALL') {
    vars.statusNot = 'NOT_YET_RELEASED';
  }
  if (opts.minScore && opts.minScore > 0) vars.averageScoreGreater = Math.max(0, opts.minScore - 1);
  if (opts.era === '2020s') vars.startDateGreater = 20191231;
  else if (opts.era === '2010s') Object.assign(vars, { startDateGreater: 20091231, startDateLesser: 20200101 });
  else if (opts.era === '2000s') Object.assign(vars, { startDateGreater: 19991231, startDateLesser: 20100101 });
  else if (opts.era === 'CLASSIC') vars.startDateLesser = 20000101;
  return vars;
}

export async function sampleRandomFromPagedQuery<T extends { id: number }>(
  fetchPage: (page: number, perPage: number) => Promise<{ items: T[]; hasNextPage: boolean; lastPage: number }>,
  excludeId?: number,
  excludeIds?: ReadonlySet<number>
): Promise<T | null> {
  const firstPage = await fetchPage(1, 50);
  if (firstPage.items.length === 0) return null;

  const filterCandidates = (items: T[]) => {
    const withoutSet = excludeIds && excludeIds.size > 0 ? items.filter((item) => !excludeIds.has(item.id)) : items;
    if (excludeId && withoutSet.length > 1) {
      return withoutSet.filter((item) => item.id !== excludeId);
    }
    return withoutSet;
  };

  const maxPage = Math.min(Math.max(firstPage.lastPage, 1), 10);
  const triedPages = new Set<number>();

  if (firstPage.hasNextPage && maxPage > 1) {
    const maxAttempts = excludeIds && excludeIds.size > 0 ? Math.min(3, maxPage) : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const randomPage = 1 + Math.floor(Math.random() * maxPage);
      if (triedPages.has(randomPage)) continue;
      triedPages.add(randomPage);
      const pageItems =
        randomPage === 1 ? firstPage.items : (await fetchPage(randomPage, 50).catch(() => null))?.items || [];
      const candidates = filterCandidates(pageItems);
      if (candidates.length > 0) {
        return candidates[Math.floor(Math.random() * candidates.length)] || null;
      }
    }
  }

  const fallbackCandidates = filterCandidates(firstPage.items);
  if (fallbackCandidates.length > 0) {
    return fallbackCandidates[Math.floor(Math.random() * fallbackCandidates.length)] || null;
  }
  return excludeIds && excludeIds.size > 0 ? null : firstPage.items[0] || null;
}

export function readMalSessionToken(): string | null {
  try {
    return window.localStorage.getItem(MAL_SESSION_STORAGE_KEY)?.trim() || null;
  } catch {
    return null;
  }
}

export function writeMalSessionToken(token: string | null, removeOnEmpty = false) {
  try {
    if (token?.trim()) window.localStorage.setItem(MAL_SESSION_STORAGE_KEY, token.trim());
    else if (removeOnEmpty) window.localStorage.removeItem(MAL_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function malRequestHeaders(): Record<string, string> {
  const token = readMalSessionToken();
  return {
    'X-Requested-With': 'MHC',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export function mapRelationNodes<
  TEdge extends { relationType: string; node?: { id?: number | null; type?: string | null } | null }
>(
  edges: TEdge[] | null | undefined,
  priorityMap: Record<string, { order: number; label: string }>,
  filterEdge: (edge: TEdge) => boolean,
  getLabel: (edge: TEdge, fallback: string) => string,
  extraSort?: (a: { node: NonNullable<TEdge['node']> }, b: { node: NonNullable<TEdge['node']> }) => number
): Array<{ relationType: string; label: string; node: NonNullable<TEdge['node']> }> {
  if (!Array.isArray(edges) || edges.length === 0) return [];
  const seen = new Set<string>();
  const out: Array<{ relationType: string; label: string; node: NonNullable<TEdge['node']> }> = [];
  for (const edge of edges) {
    if (!edge?.node?.id || !filterEdge(edge)) continue;
    const key = `${edge.node.type || 'M'}:${edge.node.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const meta = priorityMap[edge.relationType] || { order: 99, label: 'Related' };
    out.push({
      relationType: edge.relationType,
      label: getLabel(edge, meta.label),
      node: edge.node as NonNullable<TEdge['node']>,
    });
  }
  return out.sort((a, b) => {
    const extra = extraSort ? extraSort(a, b) : 0;
    if (extra !== 0) return extra;
    return (priorityMap[a.relationType]?.order ?? 99) - (priorityMap[b.relationType]?.order ?? 99);
  });
}

export interface SuggestionProfileItem {
  anilistId: number;
  malId?: number;
  title: string;
  rating: number;
  status: string;
  genres?: string[];
  extraTag?: string;
}

export function buildSuggestionProfileSeeds(
  items: SuggestionProfileItem[],
  activeStatuses: { completed: string; active: string; planned: string; dropped: string },
  refreshOffset: number
) {
  const excludedIds = new Set<number>();
  const excludedMalIds = new Set<number>();
  const genreWeights = new Map<string, number>();
  const extraTagWeights = new Map<string, number>();

  for (const entry of items) {
    if (entry.anilistId > 0) excludedIds.add(entry.anilistId);
    if (entry.malId && entry.malId > 0) excludedMalIds.add(entry.malId);

    const weight =
      entry.rating > 0
        ? entry.rating - 5.5
        : entry.status === activeStatuses.completed
          ? 2
          : entry.status === activeStatuses.active
            ? 1.6
            : entry.status === activeStatuses.planned
              ? 0.6
              : entry.status === activeStatuses.dropped
                ? -2.2
                : 0;

    if (weight !== 0) {
      for (const g of entry.genres || []) {
        genreWeights.set(g, (genreWeights.get(g) || 0) + weight);
      }
      if (entry.extraTag && weight > 0) {
        extraTagWeights.set(entry.extraTag, (extraTagWeights.get(entry.extraTag) || 0) + weight);
      }
    }
  }

  const topGenres = Array.from(genreWeights.entries())
    .filter(([, w]) => w > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([g]) => g);

  const seedEntries = items
    .filter((e) => (e.anilistId > 0 || (e.malId ?? 0) > 0) && e.status !== activeStatuses.dropped)
    .map((e) => ({
      entry: e,
      seedScore:
        e.rating * 12 +
        (e.status === activeStatuses.completed
          ? 6
          : e.status === activeStatuses.active
            ? 4
            : e.status === 'on_hold'
              ? 1
              : 0),
    }))
    .sort((a, b) => b.seedScore - a.seedScore)
    .slice(0, 6);

  const activeSeeds =
    seedEntries.length > 4 && refreshOffset > 0
      ? [...seedEntries.slice(refreshOffset % seedEntries.length, (refreshOffset % seedEntries.length) + 4), ...seedEntries].slice(0, 4)
      : seedEntries.slice(0, 4);

  return { excludedIds, excludedMalIds, genreWeights, extraTagWeights, topGenres, activeSeeds };
}

export function rankSuggestionCandidates<
  T extends { id: number; idMal?: number | null; genres?: string[]; averageScore?: number | null }
>(opts: {
  malItems?: Array<{ media: T; reason: string }>;
  seedNodes: Array<{
    fallbackTitle: string;
    node?: {
      title?: { romaji?: string; english?: string | null };
      recommendations?: { nodes?: Array<{ rating?: number | null; mediaRecommendation?: (T & { isAdult?: boolean }) | null }> };
    } | null;
  }>;
  genreItems: T[];
  topGenres: string[];
  genreWeights: Map<string, number>;
  shouldKeep: (media: (T & { isAdult?: boolean }) | null | undefined) => media is T;
  extraTasteBoost?: (media: T) => number;
  forceRefresh?: boolean;
  refreshOffset: number;
  seedSalt: number;
}) {
  type Candidate = { media: T; score: number; reason: string; malRankBonus: number; peerBonus: number };
  const candidates = new Map<number, Candidate>();

  const scoreTaste = (media: T): number => {
    let gPts = 0;
    for (const g of media.genres || []) gPts += opts.genreWeights.get(g) || 0;
    return Math.max(-15, Math.min(45, gPts * 1.4)) + (opts.extraTasteBoost ? opts.extraTasteBoost(media) : 0);
  };

  (opts.malItems || []).forEach(({ media, reason }, idx) => {
    if (!opts.shouldKeep(media)) return;
    const malBoost = 72 + Math.max(0, 24 - idx * 0.6);
    const qualityBoost = ((media.averageScore || 72) - 65) * 0.45;
    candidates.set(media.id, {
      media,
      score: malBoost + scoreTaste(media) + qualityBoost,
      reason,
      malRankBonus: malBoost,
      peerBonus: 0,
    });
  });

  const basedOnTitles: string[] = [];
  for (const { fallbackTitle, node } of opts.seedNodes) {
    const seedTitle = node?.title?.english || node?.title?.romaji || fallbackTitle || '';
    if (seedTitle && !basedOnTitles.includes(seedTitle)) basedOnTitles.push(seedTitle);

    for (const rec of node?.recommendations?.nodes || []) {
      const recMedia = rec?.mediaRecommendation;
      if (!opts.shouldKeep(recMedia)) continue;
      const votes = Math.max(1, Number(rec.rating || 1));
      const peerPts = 36 + Math.min(34, Math.log2(votes + 1) * 7.5);
      const existing = candidates.get(recMedia.id);
      if (existing) {
        existing.score += peerPts * 0.75;
        if (peerPts > existing.peerBonus && existing.malRankBonus === 0) {
          existing.reason = `Because you liked ${seedTitle}`;
        }
        existing.peerBonus = Math.max(existing.peerBonus, peerPts);
      } else {
        candidates.set(recMedia.id, {
          media: recMedia,
          score: peerPts + scoreTaste(recMedia) + ((recMedia.averageScore || 72) - 65) * 0.45,
          reason: `Because you liked ${seedTitle}`,
          malRankBonus: 0,
          peerBonus: peerPts,
        });
      }
    }
  }

  for (const media of opts.genreItems) {
    if (!opts.shouldKeep(media) || candidates.has(media.id)) continue;
    const matched = (media.genres || []).filter((g) => opts.topGenres.includes(g)).slice(0, 2);
    candidates.set(media.id, {
      media,
      score: 22 + scoreTaste(media) + ((media.averageScore || 72) - 65) * 0.55,
      reason: matched.length > 0 ? `Matches ${matched.join(' · ')}` : 'Genre Match',
      malRankBonus: 0,
      peerBonus: 0,
    });
  }

  const items = Array.from(candidates.values())
    .sort((a, b) => {
      if (opts.forceRefresh && Math.abs(b.score - a.score) < 6) {
        const factor = opts.refreshOffset + opts.seedSalt;
        return ((b.media.id * factor) % 13) - ((a.media.id * factor) % 13);
      }
      return b.score - a.score;
    })
    .slice(0, 48)
    .map((c) => ({ ...c.media, suggestionReason: c.reason }));

  return { items, basedOnTitles: basedOnTitles.slice(0, 3) };
}

export function parseMalXmlElements(xmlText: string, selector: string, tagLabel: string): Element[] {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Could not parse XML file. Make sure it is an uncompressed MyAnimeList .xml export.');
  }
  const nodes = Array.from(doc.querySelectorAll(selector));
  if (nodes.length === 0) throw new Error(`No <${tagLabel}> entries found in this XML file.`);
  return nodes;
}
