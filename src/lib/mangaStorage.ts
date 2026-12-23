import type {
  AniListMangaMedia,
  AppMediaMode,
  InstalledMangaSource,
  MangaEntry,
  MangaFitMode,
  MangaNavTab,
  MangaReadingMode,
  MangaReadStatus,
  MangaRepoExtension,
  MangaRepoRecord,
  MangaRepoResponse,
  MangaSearchResult,
  MangaReaderSession,
} from '../types/manga';
import { getMangaDisplayTitle, getMangaFormatLabel } from './mangaApi';
import {
  clampInt,
  clampText,
  readJsonStorage,
  removeStorageKey,
  sanitizeCollections,
  sanitizeGenres,
  writeJsonStorage,
} from './storage';

const MEDIA_MODE_KEY = 'mhc_media_mode_v1';
const LOCAL_MANGA_LIBRARY_KEY = 'mhc_local_mangalist_v1';
const MANGA_REPOS_KEY = 'mhc_manga_repos_v1';
const INSTALLED_SOURCES_KEY = 'mhc_installed_manga_sources_v1';
const MANGA_READ_CHAPTERS_KEY = 'mhc_manga_read_chapters_v1';
const MANGA_READER_PREFS_KEY = 'mhc_manga_reader_prefs_v1';
const MANGA_SESSION_KEY = 'mhc_last_manga_session_v1';

export const DEFAULT_KEIYOUSHI_REPO_URL = 'https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.min.json';

export const MANGA_STATUS_LABELS: Record<MangaReadStatus, string> = {
  reading: 'Reading',
  plan_to_read: 'Plan to Read',
  completed: 'Completed',
  on_hold: 'On Hold',
  dropped: 'Dropped',
};

export const MANGA_STATUS_OPTIONS: MangaReadStatus[] = ['reading', 'plan_to_read', 'completed', 'on_hold', 'dropped'];
const VALID_MANGA_STATUSES = MANGA_STATUS_OPTIONS;

export const BUILTIN_MANGA_SOURCES: InstalledMangaSource[] = [
  {
    sourceId: 'weebcentral',
    adapterId: 'weebcentral',
    pkg: 'eu.kanade.tachiyomi.extension.en.weebcentral',
    name: 'WeebCentral',
    lang: 'en',
    baseUrl: 'https://weebcentral.com',
    icon: 'https://cdn.jsdelivr.net/gh/keiyoushi/extensions-source@main/src/en/weebcentral/res/mipmap-xhdpi/ic_launcher.png',
    version: '1.6.0',
    nsfw: false,
    repoUrl: 'built-in',
    builtIn: true,
    installedAtMs: 0,
  },
  {
    sourceId: 'mangapill',
    adapterId: 'mangapill',
    pkg: 'eu.kanade.tachiyomi.extension.en.mangapill',
    name: 'MangaPill',
    lang: 'en',
    baseUrl: 'https://mangapill.com',
    icon: 'https://cdn.jsdelivr.net/gh/keiyoushi/extensions-source@main/src/en/mangapill/res/mipmap-xhdpi/ic_launcher.png',
    version: '1.6.1',
    nsfw: false,
    repoUrl: 'built-in',
    builtIn: true,
    installedAtMs: 0,
  },
  {
    sourceId: 'mangadex',
    adapterId: 'mangadex',
    pkg: 'eu.kanade.tachiyomi.extension.en.mangadex',
    name: 'MangaDex',
    lang: 'en',
    baseUrl: 'https://mangadex.org',
    icon: 'https://cdn.jsdelivr.net/gh/keiyoushi/extensions-source@main/src/en/mangadex/res/mipmap-xhdpi/ic_launcher.png',
    version: '1.4.0',
    nsfw: false,
    repoUrl: 'built-in',
    builtIn: true,
    installedAtMs: 0,
  },
];

const readJson = readJsonStorage;
const writeJson = writeJsonStorage;

export function loadMediaMode(): AppMediaMode {
  try {
    return window.localStorage.getItem(MEDIA_MODE_KEY) === 'manga' ? 'manga' : 'anime';
  } catch {
    return 'anime';
  }
}

export function saveMediaMode(mode: AppMediaMode): void {
  try {
    window.localStorage.setItem(MEDIA_MODE_KEY, mode);
  } catch {
    // Ignore
  }
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function makeMangaKey(opts: { anilistId?: number; sourceId?: string; sourceMangaId?: string }): string {
  if (opts.anilistId && opts.anilistId > 0) return `al_${clampInt(opts.anilistId, 1, 999999999)}`;
  const raw = `${opts.sourceId || 'src'}_${opts.sourceMangaId || 'item'}`;
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 72);
  return `src_${slug || 'manga'}_${stableHash(raw)}`;
}

export function clampChapterNum(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(10000, Math.round(value * 100) / 100);
}

export function resolveMangaStatusForChapter(
  currentStatus: MangaReadStatus,
  chapter: number,
  totalChapters: number
): MangaReadStatus {
  if (totalChapters > 0 && chapter >= totalChapters) return 'completed';
  if (chapter > 0 && currentStatus === 'plan_to_read') return 'reading';
  return currentStatus;
}

export function sanitizeMangaEntry(entry: MangaEntry, ownerId: string): MangaEntry {
  const readStatus: MangaReadStatus = VALID_MANGA_STATUSES.includes(entry.readStatus) ? entry.readStatus : 'reading';
  const totalChapters = clampInt(entry.totalChapters || 0, 0, 10000);
  const rawCurrent = clampChapterNum(entry.currentChapter || 0);
  const mangaKey = (entry.mangaKey || makeMangaKey(entry)).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'manga_1';

  return {
    ownerId,
    mangaKey,
    anilistId: clampInt(entry.anilistId || 0, 0, 999999999),
    malId: clampInt(entry.malId || 0, 0, 999999999),
    sourceId: clampText(entry.sourceId || 'weebcentral', 120) || 'weebcentral',
    sourceMangaId: clampText(entry.sourceMangaId || '', 240),
    sourceUrl: clampText(entry.sourceUrl || '', 500),
    title: clampText(entry.title || 'Untitled Manga', 240) || 'Untitled Manga',
    titleRomaji: clampText(entry.titleRomaji || '', 240),
    coverImage: clampText(entry.coverImage || '', 500),
    bannerImage: clampText(entry.bannerImage || '', 500),
    format: clampText(entry.format || 'MANGA', 40) || 'MANGA',
    releaseStatus: clampText(entry.releaseStatus || 'RELEASING', 40) || 'RELEASING',
    readStatus,
    currentChapter: readStatus === 'completed' && totalChapters > 0 ? totalChapters : rawCurrent,
    totalChapters,
    rating: clampInt(entry.rating || 0, 0, 10),
    notes: (entry.notes || '').slice(0, 1000),
    genres: sanitizeGenres(entry.genres),
    collections: sanitizeCollections(entry.collections),
    resumeChapterId: clampText(entry.resumeChapterId || '', 240),
    resumeChapterNum: clampChapterNum(entry.resumeChapterNum ?? 0),
    resumePage: clampInt(entry.resumePage ?? 0, 0, 2000),
    resumeTotalPages: clampInt(entry.resumeTotalPages ?? 0, 0, 2000),
    createdAtMs: typeof entry.createdAtMs === 'number' && Number.isFinite(entry.createdAtMs) ? entry.createdAtMs : 0,
    updatedAtMs: typeof entry.updatedAtMs === 'number' && Number.isFinite(entry.updatedAtMs) ? entry.updatedAtMs : 0,
  };
}

export function createMangaEntryFromAniList(
  media: AniListMangaMedia,
  ownerId: string,
  options?: { readStatus?: MangaReadStatus; currentChapter?: number; sourceId?: string; sourceMangaId?: string; sourceUrl?: string }
): MangaEntry {
  const now = Date.now();
  const totalChapters = media.chapters ?? 0;
  const currentChapter = options?.currentChapter ?? 0;
  return sanitizeMangaEntry(
    {
      ownerId,
      mangaKey: makeMangaKey({ anilistId: media.id }),
      anilistId: media.id,
      malId: media.idMal ?? 0,
      sourceId: options?.sourceId || 'weebcentral',
      sourceMangaId: options?.sourceMangaId || '',
      sourceUrl: options?.sourceUrl || '',
      title: getMangaDisplayTitle(media),
      titleRomaji: media.title.romaji || '',
      coverImage: media.coverImage.extraLarge || media.coverImage.large || media.coverImage.medium || '',
      bannerImage: media.bannerImage || '',
      format: getMangaFormatLabel(media).toUpperCase(),
      releaseStatus: media.status || 'RELEASING',
      readStatus:
        options?.readStatus ?? (totalChapters > 0 && currentChapter >= totalChapters ? 'completed' : 'reading'),
      currentChapter,
      totalChapters,
      rating: 0,
      notes: '',
      genres: media.genres || [],
      createdAtMs: now,
      updatedAtMs: now,
    },
    ownerId
  );
}

export function createMangaEntryFromSearch(
  item: MangaSearchResult,
  ownerId: string,
  options?: { readStatus?: MangaReadStatus; currentChapter?: number }
): MangaEntry {
  const now = Date.now();
  return sanitizeMangaEntry(
    {
      ownerId,
      mangaKey: makeMangaKey({ sourceId: item.sourceId, sourceMangaId: item.sourceMangaId }),
      anilistId: 0,
      malId: 0,
      sourceId: item.sourceId,
      sourceMangaId: item.sourceMangaId,
      sourceUrl: item.sourceUrl,
      title: item.title,
      titleRomaji: '',
      coverImage: item.coverImage || '',
      bannerImage: '',
      format: 'MANGA',
      releaseStatus: item.status || 'RELEASING',
      readStatus: options?.readStatus ?? 'reading',
      currentChapter: options?.currentChapter ?? 0,
      totalChapters: 0,
      rating: 0,
      notes: '',
      genres: item.genres || [],
      createdAtMs: now,
      updatedAtMs: now,
    },
    ownerId
  );
}

export function loadLocalMangaLibrary(): MangaEntry[] {
  const parsed = readJson<MangaEntry[]>(LOCAL_MANGA_LIBRARY_KEY, []);
  return Array.isArray(parsed) ? parsed.map((item) => sanitizeMangaEntry(item, 'local')) : [];
}

export const saveLocalMangaLibrary = (entries: MangaEntry[]) => writeJson(LOCAL_MANGA_LIBRARY_KEY, entries);

export const clearLocalMangaLibrary = () => removeStorageKey(LOCAL_MANGA_LIBRARY_KEY);

let cachedMangaRepos: MangaRepoRecord[] | null = null;
let cachedReadChaptersMap: Record<string, string[]> | null = null;
let cachedRecentlyReadMap: Record<string, RecentlyReadMangaRecord> | null = null;
let cachedDismissedRecentMangaMap: Record<string, number> | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === MANGA_REPOS_KEY) cachedMangaRepos = null;
    else if (e.key === MANGA_READ_CHAPTERS_KEY) cachedReadChaptersMap = null;
    else if (e.key === RECENTLY_READ_MANGA_KEY) cachedRecentlyReadMap = null;
    else if (e.key === DISMISSED_RECENT_MANGA_KEY) cachedDismissedRecentMangaMap = null;
  });
}

export function loadMangaRepos(): MangaRepoRecord[] {
  if (cachedMangaRepos) return cachedMangaRepos;
  const parsed = readJson<MangaRepoRecord[]>(MANGA_REPOS_KEY, []);
  if (!Array.isArray(parsed)) {
    cachedMangaRepos = [];
    return cachedMangaRepos;
  }
  let migrated = false;
  const next = parsed.map((repo) => {
    if (
      Array.isArray(repo?.extensions) &&
      repo.extensions.length > 0 &&
      repo.extensions.every((e) => e.nsfw >= 1 && e.nsfw <= 3)
    ) {
      migrated = true;
      return {
        ...repo,
        extensions: repo.extensions.map((e) => ({ ...e, nsfw: e.nsfw >= 3 ? 1 : 0 })),
      };
    }
    return repo;
  });
  if (migrated) saveMangaRepos(next);
  else cachedMangaRepos = next;
  return next;
}

export function saveMangaRepos(repos: MangaRepoRecord[]): void {
  // Strip raw apk links if large so localStorage comfortably holds full 1700+ extension catalogs
  const compact = repos.map((repo) => ({
    ...repo,
    extensions: repo.extensions.map(({ apk: _apk, ...rest }) => rest),
  }));
  cachedMangaRepos = compact;
  writeJson(MANGA_REPOS_KEY, compact);
}

export function buildRepoRecord(res: MangaRepoResponse, existingId?: string): MangaRepoRecord {
  const now = Date.now();
  return {
    id: existingId || `repo_${stableHash(res.repoUrl)}`,
    url: res.repoUrl,
    resolvedUrl: res.resolvedUrl,
    name: res.repoName || 'Manga Repository',
    icon: res.repoIcon,
    extensionCount: res.extensions.length,
    addedAtMs: now,
    lastSyncedAtMs: now,
    note: res.note,
    extensions: res.extensions,
  };
}

export function getInstalledSourceKey(
  src: Pick<InstalledMangaSource, 'pkg' | 'sourceId' | 'lang'>
): string {
  return `${src.pkg}::${src.sourceId}::${src.lang || ''}`;
}

function sourceLangRank(lang: string): number {
  const lower = (lang || '').toLowerCase();
  return lower === 'en' ? 0 : lower === 'all' ? 1 : 2;
}

export function loadInstalledMangaSources(): InstalledMangaSource[] {
  const custom = readJson<InstalledMangaSource[]>(INSTALLED_SOURCES_KEY, []);
  const repos = loadMangaRepos();
  const nsfwByPkg = new Map<string, boolean>();
  for (const repo of repos) {
    for (const ext of repo.extensions || []) {
      nsfwByPkg.set(ext.pkg, ext.nsfw > 0);
    }
  }

  const byKey = new Map<string, InstalledMangaSource>();
  for (const b of BUILTIN_MANGA_SOURCES) byKey.set(getInstalledSourceKey(b), b);

  let changed = false;
  if (Array.isArray(custom)) {
    const sortedCustom = [...custom].sort(
      (a, b) => sourceLangRank(a?.lang || '') - sourceLangRank(b?.lang || '')
    );
    if (sortedCustom.length !== custom.length) changed = true;
    const seenSiteKey = new Set<string>();
    for (const item of sortedCustom) {
      if (!item || !item.sourceId || !item.pkg) {
        changed = true;
        continue;
      }
      const siteKey = `${item.pkg}::${(item.baseUrl || '').toLowerCase()}::${(item.name || '').toLowerCase()}`;
      if (seenSiteKey.has(siteKey)) {
        changed = true;
        continue;
      }
      seenSiteKey.add(siteKey);

      const repoNsfw = nsfwByPkg.get(item.pkg);
      const nextItem =
        repoNsfw !== undefined && repoNsfw !== item.nsfw
          ? ((changed = true), { ...item, nsfw: repoNsfw })
          : item;
      byKey.set(getInstalledSourceKey(nextItem), nextItem);
    }
  }

  const list = Array.from(byKey.values());
  if (changed) saveInstalledMangaSources(list);
  return list;
}

export function saveInstalledMangaSources(sources: InstalledMangaSource[]): void {
  writeJson(
    INSTALLED_SOURCES_KEY,
    sources.filter((s) => !s.builtIn)
  );
}

export function extensionToInstalledSources(ext: MangaRepoExtension, repoUrl: string): InstalledMangaSource[] {
  const now = Date.now();
  const sorted = [...(ext.sources || [])].sort(
    (a, b) => sourceLangRank(a.lang || '') - sourceLangRank(b.lang || '')
  );
  const seenSite = new Set<string>();
  const out: InstalledMangaSource[] = [];
  for (let idx = 0; idx < sorted.length; idx += 1) {
    const src = sorted[idx];
    const name = src.name || ext.name;
    const baseUrl = src.baseUrl || '';
    const siteKey = `${baseUrl.toLowerCase()}::${name.toLowerCase()}`;
    if (seenSite.has(siteKey)) continue;
    seenSite.add(siteKey);
    out.push({
      sourceId: src.id || `${ext.pkg}:${idx}`,
      adapterId: inferClientAdapterId(name, baseUrl),
      pkg: ext.pkg,
      name,
      lang: src.lang || ext.lang || 'en',
      baseUrl,
      icon: ext.icon,
      version: ext.version,
      nsfw: ext.nsfw > 0,
      repoUrl,
      installedAtMs: now,
    });
  }
  return out;
}

function inferClientAdapterId(name: string, baseUrl: string): string {
  const combined = `${name} ${baseUrl}`.toLowerCase();
  if (combined.includes('weebcentral')) return 'weebcentral';
  if (combined.includes('mangapill')) return 'mangapill';
  if (combined.includes('mangadex')) return 'mangadex';
  if (combined.includes('tcb')) return 'tcbscans';
  return 'generic';
}

export const MANGA_ZOOM_PRESETS = [75, 90, 100, 115, 130, 150] as const;
export type MangaZoomPreset = (typeof MANGA_ZOOM_PRESETS)[number];

export interface MangaReaderPrefs {
  readingMode: MangaReadingMode;
  fitMode: MangaFitMode;
  zoomPercent: MangaZoomPreset;
  pageGap: boolean;
  showPageNumber: boolean;
  hideFullscreenOverlay: boolean;
}

const DEFAULT_READER_PREFS: MangaReaderPrefs = {
  readingMode: 'vertical',
  fitMode: 'width',
  zoomPercent: 100,
  pageGap: true,
  showPageNumber: true,
  hideFullscreenOverlay: false,
};

export function loadMangaReaderPrefs(): MangaReaderPrefs {
  const raw = readJson<Partial<MangaReaderPrefs>>(MANGA_READER_PREFS_KEY, {});
  const rawZoom = Number(raw.zoomPercent);
  const zoomPercent = MANGA_ZOOM_PRESETS.includes(rawZoom as MangaZoomPreset)
    ? (rawZoom as MangaZoomPreset)
    : DEFAULT_READER_PREFS.zoomPercent;
  return {
    readingMode:
      raw.readingMode === 'ltr' || raw.readingMode === 'rtl' || raw.readingMode === 'vertical'
        ? raw.readingMode
        : DEFAULT_READER_PREFS.readingMode,
    fitMode:
      raw.fitMode === 'height' || raw.fitMode === 'original' || raw.fitMode === 'width'
        ? raw.fitMode
        : DEFAULT_READER_PREFS.fitMode,
    zoomPercent,
    pageGap: typeof raw.pageGap === 'boolean' ? raw.pageGap : true,
    showPageNumber: typeof raw.showPageNumber === 'boolean' ? raw.showPageNumber : true,
    hideFullscreenOverlay: Boolean(raw.hideFullscreenOverlay),
  };
}

export const MANGA_READER_PREFS_EVENT = 'mhc:manga-reader-prefs-changed';

export function saveMangaReaderPrefs(prefs: MangaReaderPrefs): void {
  writeJson(MANGA_READER_PREFS_KEY, prefs);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MANGA_READER_PREFS_EVENT));
  }
}

export function loadReadChaptersMap(): Record<string, string[]> {
  if (cachedReadChaptersMap) return cachedReadChaptersMap;
  const raw = readJson<Record<string, unknown>>(MANGA_READ_CHAPTERS_KEY, {});
  if (!raw || typeof raw !== 'object') {
    cachedReadChaptersMap = {};
    return cachedReadChaptersMap;
  }
  const clean: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) clean[k] = v.filter((x): x is string => typeof x === 'string').slice(-2500);
  }
  cachedReadChaptersMap = clean;
  return clean;
}

export function markChaptersReadLocal(mangaKey: string, chapterIds: string[], read = true): Record<string, string[]> {
  const map = { ...loadReadChaptersMap() };
  const list = new Set(map[mangaKey] || []);
  for (const id of chapterIds) {
    if (!id) continue;
    if (read) list.add(id);
    else list.delete(id);
  }
  map[mangaKey] = Array.from(list).slice(-2500);
  cachedReadChaptersMap = map;
  writeJson(MANGA_READ_CHAPTERS_KEY, map);
  return map;
}

export function markChapterReadLocal(mangaKey: string, chapterId: string, read = true): Record<string, string[]> {
  return markChaptersReadLocal(mangaKey, [chapterId], read);
}

export function clearReadChaptersLocal(mangaKey: string): Record<string, string[]> {
  const map = { ...loadReadChaptersMap() };
  delete map[mangaKey];
  cachedReadChaptersMap = map;
  writeJson(MANGA_READ_CHAPTERS_KEY, map);
  return map;
}

export function isChapterMarkedRead(
  ch: { id: string; chapterNumber: number },
  entry: Pick<MangaEntry, 'readStatus' | 'currentChapter'> | undefined,
  readSet: Set<string>
): boolean {
  if (readSet.has(ch.id)) return true;
  if (!entry) return false;
  if (entry.readStatus === 'completed') return true;
  return entry.currentChapter > 0 && ch.chapterNumber <= entry.currentChapter;
}

const RECENTLY_READ_MANGA_KEY = 'mhc_recently_read_manga_v1';
const DISMISSED_RECENT_MANGA_KEY = 'mhc_dismissed_recent_manga_v1';

export interface RecentlyReadMangaRecord {
  chapterNumber: number;
  page: number;
  totalPages: number;
  readAtMs: number;
}

export function loadRecentlyReadMap(): Record<string, RecentlyReadMangaRecord> {
  if (cachedRecentlyReadMap) return cachedRecentlyReadMap;
  const raw = readJson<Record<string, RecentlyReadMangaRecord>>(RECENTLY_READ_MANGA_KEY, {});
  cachedRecentlyReadMap = raw && typeof raw === 'object' ? raw : {};
  return cachedRecentlyReadMap;
}

let recentlyReadFlushTimer: number | null = null;
let recentlyReadFlushBound = false;

function flushRecentlyReadMap(): void {
  if (recentlyReadFlushTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(recentlyReadFlushTimer);
    recentlyReadFlushTimer = null;
  }
  if (cachedRecentlyReadMap) {
    writeJson(RECENTLY_READ_MANGA_KEY, cachedRecentlyReadMap);
  }
}

export function recordRecentlyRead(mangaKey: string, chapterNumber: number, page = 0, totalPages = 0): void {
  if (!mangaKey) return;
  const current = loadRecentlyReadMap();
  const existing = current[mangaKey];
  const nextCh = clampChapterNum(chapterNumber);
  const nextPage = clampInt(page, 0, 2000);
  const nextTotal = clampInt(totalPages, 0, 2000);
  if (
    existing &&
    existing.chapterNumber === nextCh &&
    existing.page === nextPage &&
    existing.totalPages === nextTotal
  ) {
    return;
  }
  const map = { ...current };
  map[mangaKey] = {
    chapterNumber: nextCh,
    page: nextPage,
    totalPages: nextTotal,
    readAtMs: Date.now(),
  };
  const keys = Object.keys(map);
  if (keys.length > 40) {
    keys
      .sort((a, b) => (map[a]?.readAtMs || 0) - (map[b]?.readAtMs || 0))
      .slice(0, keys.length - 40)
      .forEach((k) => delete map[k]);
  }
  cachedRecentlyReadMap = map;
  if (typeof window === 'undefined') return;
  if (!recentlyReadFlushBound) {
    recentlyReadFlushBound = true;
    window.addEventListener('pagehide', flushRecentlyReadMap);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushRecentlyReadMap();
    });
  }
  if (recentlyReadFlushTimer === null) {
    recentlyReadFlushTimer = window.setTimeout(flushRecentlyReadMap, 1200);
  }
}

export function loadDismissedRecentMangaMap(): Record<string, number> {
  if (cachedDismissedRecentMangaMap) return cachedDismissedRecentMangaMap;
  const raw = readJson<Record<string, number>>(DISMISSED_RECENT_MANGA_KEY, {});
  cachedDismissedRecentMangaMap = raw && typeof raw === 'object' ? raw : {};
  return cachedDismissedRecentMangaMap;
}

export function dismissFromRecentlyRead(mangaKey: string, recencyMs: number): void {
  if (!mangaKey) return;
  const map = { ...loadDismissedRecentMangaMap() };
  map[mangaKey] = Math.max(Date.now(), recencyMs || Date.now());
  cachedDismissedRecentMangaMap = map;
  writeJson(DISMISSED_RECENT_MANGA_KEY, map);
}

export function loadSavedMangaSession(): { mangaTab: MangaNavTab; session: MangaReaderSession | null } | null {
  const raw = readJson<{ mangaTab?: MangaNavTab; session?: MangaReaderSession | null } | null>(MANGA_SESSION_KEY, null);
  if (!raw) return null;
  const valid: MangaNavTab[] = ['library', 'updates', 'browse', 'reader'];
  const mangaTab = valid.includes(raw.mangaTab as MangaNavTab) ? (raw.mangaTab as MangaNavTab) : 'library';
  return { mangaTab, session: raw.session?.title ? raw.session : null };
}

export function saveActiveMangaSession(mangaTab: MangaNavTab, session: MangaReaderSession | null): void {
  if (!session) {
    writeJson(MANGA_SESSION_KEY, { mangaTab, session: null });
    return;
  }
  // Drop large nested AniList metadata objects so session saves stay tiny and fast on mobile
  const { anilistMedia: _drop, ...leanSession } = session;
  writeJson(MANGA_SESSION_KEY, { mangaTab, session: leanSession });
}
