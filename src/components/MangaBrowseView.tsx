import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FolderGit2,
  Globe,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { type AniListTag, fetchAniListTags, stripHtmlTags } from '../lib/anilist';
import {
  fetchDiscoverManga,
  fetchFilteredManga,
  fetchMangaRepository,
  fetchRandomFilteredManga,
  getMangaDisplayTitle,
  getMangaFormatLabel,
  type MangaDiscoverSort,
  type MangaFilterParams,
  parseMangaReference,
  resolveMangaFromReference,
  searchAniListManga,
  searchMangaSource,
} from '../lib/mangaApi';
import {
  buildRepoRecord,
  DEFAULT_KEIYOUSHI_REPO_URL,
  extensionToInstalledSources,
} from '../lib/mangaStorage';
import {
  BTN_GOLD,
  BTN_GREEN,
  BTN_SILVER,
  BTN_TRACKED,
  folderTabCls,
  INPUT_CLS,
  PANEL_HEADER,
  TAB_BAR_CLS,
} from '../lib/ui';
import type {
  AniListMangaMedia,
  InstalledMangaSource,
  MangaEntry,
  MangaRepoExtension,
  MangaRepoRecord,
  MangaSearchResult,
} from '../types/manga';
import { AnimePoster } from './AnimePoster';
import { MangaFilterRandomPanel } from './MangaFilterRandomPanel';

export type MangaBrowseSubTab = 'discover' | 'sources' | 'repos';
type DiscoverTabId = Exclude<MangaDiscoverSort, 'UPDATED_AT_DESC'> | 'FILTER_RANDOM';

const FALLBACK_HERO_BACKDROP = '/src/assets/images/cinema_screening_backdrop_1796098682619.jpg';

interface MangaBrowseViewProps {
  initialSubTab?: MangaBrowseSubTab;
  onSubTabChange?: (tab: MangaBrowseSubTab) => void;
  mangaEntries: MangaEntry[];
  mangaByAnilistMap: Map<number, MangaEntry>;
  repos: MangaRepoRecord[];
  installedSources: InstalledMangaSource[];
  onAddOrUpdateRepo: (repo: MangaRepoRecord) => void;
  onRemoveRepo: (repoId: string) => void;
  onInstallExtension: (ext: MangaRepoExtension, repoUrl: string) => void;
  onUninstallExtension: (pkg: string) => void;
  onOpenAniListManga: (media: AniListMangaMedia) => void;
  onTrackAniListManga: (media: AniListMangaMedia) => Promise<void>;
  onOpenSourceManga: (item: MangaSearchResult, source: InstalledMangaSource) => void;
  onTrackSourceManga: (item: MangaSearchResult) => Promise<void>;
  onEditEntry: (entry: MangaEntry) => void;
}

const SORT_OPTIONS: Array<{ id: DiscoverTabId; label: string }> = [
  { id: 'TRENDING_DESC', label: 'Trending' },
  { id: 'POPULARITY_DESC', label: 'Most Popular' },
  { id: 'SCORE_DESC', label: 'Top Rated' },
  { id: 'FILTER_RANDOM', label: 'Filter & Random' },
];

const DEFAULT_MANGA_FILTERS: MangaFilterParams = {
  genres: [],
  tags: [],
  originFormat: 'ALL',
  status: 'RELEASED',
  minScore: 0,
  era: 'ALL',
  chapterLength: 'ALL',
  sort: 'POPULARITY_DESC',
};

export function MangaBrowseView({
  initialSubTab = 'discover',
  onSubTabChange,
  mangaEntries,
  mangaByAnilistMap,
  repos,
  installedSources,
  onAddOrUpdateRepo,
  onRemoveRepo,
  onInstallExtension,
  onUninstallExtension,
  onOpenAniListManga,
  onTrackAniListManga,
  onOpenSourceManga,
  onTrackSourceManga,
  onEditEntry,
}: MangaBrowseViewProps) {
  const [subTab, setSubTab] = useState<MangaBrowseSubTab>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const switchSubTab = (next: MangaBrowseSubTab) => {
    setSubTab(next);
    onSubTabChange?.(next);
  };

  // --- Discover (AniList Manga — mirrors Anime DiscoverView) ---
  const [sort, setSort] = useState<DiscoverTabId>('TRENDING_DESC');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [discoverItems, setDiscoverItems] = useState<AniListMangaMedia[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(true);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [trackingId, setTrackingId] = useState<number | null>(null);

  const [filters, setFilters] = useState<MangaFilterParams>(DEFAULT_MANGA_FILTERS);
  const [filterPage, setFilterPage] = useState(1);
  const [filterHasNext, setFilterHasNext] = useState(false);
  const [allTags, setAllTags] = useState<AniListTag[]>([]);
  const [randomPick, setRandomPick] = useState<AniListMangaMedia | null>(null);
  const [randomLoading, setRandomLoading] = useState(false);
  const [randomEmpty, setRandomEmpty] = useState(false);

  // --- Sources Tab ---
  const [activeSourcePkg, setActiveSourcePkg] = useState<string>(() => installedSources[0]?.pkg || '');
  const activeSource = useMemo(
    () => installedSources.find((s) => s.pkg === activeSourcePkg) || installedSources[0],
    [activeSourcePkg, installedSources]
  );
  const [sourceInput, setSourceInput] = useState('');
  const [sourceQuery, setSourceQuery] = useState('');
  const [sourceItems, setSourceItems] = useState<MangaSearchResult[]>([]);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  // --- Extensions & Repos Tab ---
  const [repoInputUrl, setRepoInputUrl] = useState(DEFAULT_KEIYOUSHI_REPO_URL);
  const [addingRepo, setAddingRepo] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [repoNotice, setRepoNotice] = useState<string | null>(null);
  const [extSearch, setExtSearch] = useState('');
  const [extLang, setExtLang] = useState('en');
  const [showNsfw, setShowNsfw] = useState(false);
  const [extLimit, setExtLimit] = useState(60);

  useEffect(() => {
    if (subTab !== 'discover' || sort !== 'FILTER_RANDOM' || allTags.length > 0) return;
    let cancelled = false;
    fetchAniListTags()
      .then((tags) => !cancelled && setAllTags(tags))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [allTags.length, sort, subTab]);

  useEffect(() => {
    if (subTab !== 'discover') return;
    let cancelled = false;
    const load = async () => {
      setDiscoverLoading(true);
      setDiscoverError(null);
      try {
        let results: AniListMangaMedia[] = [];
        if (activeQuery.trim()) {
          if (parseMangaReference(activeQuery)) {
            const media = await resolveMangaFromReference(activeQuery);
            results = media ? [media] : [];
          } else {
            results = await searchAniListManga(activeQuery, 1, 24);
          }
          if (!cancelled) setFilterHasNext(false);
        } else if (sort === 'FILTER_RANDOM') {
          const res = await fetchFilteredManga(filters, filterPage, 25);
          results = res.items;
          if (!cancelled) setFilterHasNext(res.hasNextPage);
        } else {
          results = await fetchDiscoverManga(sort, 1, 24);
          if (!cancelled) setFilterHasNext(false);
        }
        if (!cancelled) setDiscoverItems(results);
      } catch (err) {
        if (!cancelled) setDiscoverError(err instanceof Error ? err.message : 'Failed to reach AniList Manga catalog.');
      } finally {
        if (!cancelled) setDiscoverLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeQuery, filterPage, filters, sort, subTab]);

  useEffect(() => {
    if (subTab !== 'sources' || !activeSource) return;
    let cancelled = false;
    setSourceLoading(true);
    setSourceError(null);
    searchMangaSource(
      activeSource.adapterId === 'generic' ? activeSource.sourceId : activeSource.adapterId,
      sourceQuery,
      activeSource.baseUrl
    )
      .then((res) => {
        if (!cancelled) {
          setSourceItems(res.results);
          if (res.error) setSourceError(res.error);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSourceItems([]);
          setSourceError(err instanceof Error ? err.message : 'Could not reach source.');
        }
      })
      .finally(() => {
        if (!cancelled) setSourceLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSource, sourceQuery, subTab]);

  const installedPkgSet = useMemo(() => new Set(installedSources.map((s) => s.pkg)), [installedSources]);
  const trackedUrlSet = useMemo(() => new Set(mangaEntries.map((e) => e.sourceUrl).filter(Boolean)), [mangaEntries]);

  const allRepoExtensions = useMemo(() => {
    const out: Array<{ ext: MangaRepoExtension; repoUrl: string; repoName: string }> = [];
    const seenPkg = new Set<string>();
    for (const repo of repos) {
      for (const ext of repo.extensions) {
        if (seenPkg.has(ext.pkg)) continue;
        seenPkg.add(ext.pkg);
        out.push({ ext, repoUrl: repo.url, repoName: repo.name });
      }
    }
    return out;
  }, [repos]);

  const availableLangs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { ext } of allRepoExtensions) {
      counts.set(ext.lang, (counts.get(ext.lang) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([lang, count]) => ({ lang, count }));
  }, [allRepoExtensions]);

  const filteredExtensions = useMemo(() => {
    const q = extSearch.trim().toLowerCase();
    return allRepoExtensions.filter(({ ext }) => {
      if (!showNsfw && ext.nsfw > 0) return false;
      if (extLang !== 'ALL_LANGS' && ext.lang !== extLang && ext.lang !== 'all') return false;
      if (
        q &&
        !ext.name.toLowerCase().includes(q) &&
        !ext.pkg.toLowerCase().includes(q) &&
        !ext.sources.some((s) => s.baseUrl.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [allRepoExtensions, extLang, extSearch, showNsfw]);

  const toggleFilterItem = (key: 'genres' | 'tags', value: string) => {
    setFilterPage(1);
    setRandomEmpty(false);
    setFilters((prev) => {
      const cur = prev[key] || [];
      return { ...prev, [key]: cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value] };
    });
  };

  const updateFilterParam = <K extends keyof MangaFilterParams>(key: K, value: MangaFilterParams[K]) => {
    setFilterPage(1);
    setRandomEmpty(false);
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const activeFilterCount =
    (filters.genres?.length || 0) +
    (filters.tags?.length || 0) +
    (filters.originFormat && filters.originFormat !== 'ALL' ? 1 : 0) +
    (filters.status && filters.status !== 'RELEASED' ? 1 : 0) +
    (filters.minScore && filters.minScore > 0 ? 1 : 0) +
    (filters.era && filters.era !== 'ALL' ? 1 : 0) +
    (filters.chapterLength && filters.chapterLength !== 'ALL' ? 1 : 0);

  const handleTrack = async (media: AniListMangaMedia) => {
    setTrackingId(media.id);
    try {
      await onTrackAniListManga(media);
    } finally {
      setTrackingId(null);
    }
  };

  const handleAddRepo = async (rawUrl: string, existingId?: string, forceRefresh = false) => {
    const url = rawUrl.trim();
    if (!url) return;
    setAddingRepo(true);
    setRepoError(null);
    setRepoNotice(null);
    try {
      const data = await fetchMangaRepository(url, forceRefresh);
      const record = buildRepoRecord(data, existingId);
      onAddOrUpdateRepo(record);
      setRepoNotice(
        data.note || `Synced "${record.name}" with ${record.extensionCount.toLocaleString()} manga extensions.`
      );
      setExtLimit(60);
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : 'Failed to load repository URL.');
    } finally {
      setAddingRepo(false);
    }
  };

  const spotlight =
    subTab === 'discover' && !activeQuery && sort !== 'FILTER_RANDOM' && discoverItems.length > 0
      ? discoverItems[0]
      : null;
  const gridItems = spotlight ? discoverItems.slice(1) : discoverItems;

  const isSourceMode = subTab === 'sources';
  const currentSearchInput = isSourceMode ? sourceInput : searchInput;

  return (
    <div className="space-y-5">
      {/* Header matching Anime DiscoverView */}
      <section className="border-b border-[#C5D5E5] dark:border-[#2A425C] pb-4 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-[20px] sm:text-2xl font-bold text-[#527EA8] dark:text-[#7CC4FA]">
            {subTab === 'repos'
              ? 'Extension Repositories'
              : isSourceMode
                ? `Browse ${activeSource?.name || 'Manga Sources'}`
                : 'Discover Manga Catalog'}
          </h1>
          <p className="mt-0.5 text-xs text-[#4D6C8C] dark:text-[#93ADC7]">
            {subTab === 'repos'
              ? 'Add Tachimanga or Mihon repositories and manage installed manga reading sources.'
              : isSourceMode
                ? 'Search directly inside installed sources (auto-fallback still switches sources whenever needed).'
                : 'Browse trending, popular, and top-rated manga, filter by genre or theme, or search the full AniList catalog.'}
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (isSourceMode) {
              setSourceQuery(sourceInput.trim());
            } else {
              if (subTab !== 'discover') switchSubTab('discover');
              setActiveQuery(searchInput.trim());
            }
          }}
          className="flex items-center gap-1.5 bg-[#D6EBAD] dark:bg-[#1E2E14] border border-[#79AC30] dark:border-[#5D8C22] p-1 rounded-xs"
        >
          <div className="relative w-56 sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#5E768E] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={currentSearchInput}
              onChange={(e) => (isSourceMode ? setSourceInput(e.target.value) : setSearchInput(e.target.value))}
              placeholder={
                isSourceMode ? `Search ${activeSource?.name || 'source'}...` : 'Search title, AniList or MAL URL...'
              }
              aria-label={isSourceMode ? 'Search active manga source' : 'Search AniList manga catalog'}
              className={`w-full pl-8 pr-7 py-1.5 text-xs ${INPUT_CLS}`}
            />
            {currentSearchInput && (
              <button
                type="button"
                onClick={() => {
                  if (isSourceMode) {
                    setSourceInput('');
                    setSourceQuery('');
                  } else {
                    setSearchInput('');
                    setActiveQuery('');
                  }
                }}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#5E768E] hover:text-[#111]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button type="submit" className={`px-3.5 py-1.5 text-xs font-bold ${BTN_GREEN} whitespace-nowrap shrink-0`}>
            Search
          </button>
        </form>
      </section>

      {/* Unified Folder Tab Bar matching Anime DiscoverView */}
      {!activeQuery && (
        <div className={`${TAB_BAR_CLS} flex-wrap justify-between gap-2`}>
          <div className="flex flex-wrap items-end gap-1">
            {SORT_OPTIONS.map((opt) => {
              const active = subTab === 'discover' && sort === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    switchSubTab('discover');
                    setSort(opt.id);
                  }}
                  className={`inline-flex items-center gap-1.5 ${folderTabCls(active)}`}
                >
                  {opt.id === 'FILTER_RANDOM' && <SlidersHorizontal className="w-3 h-3" />}
                  {opt.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => switchSubTab('sources')}
              className={folderTabCls(subTab === 'sources')}
            >
              Sources ({installedSources.length})
            </button>
            <button
              type="button"
              onClick={() => switchSubTab('repos')}
              className={folderTabCls(subTab === 'repos')}
            >
              Extensions &amp; Repos ({repos.length})
            </button>
          </div>
        </div>
      )}

      {/* --- Discover Tab Content --- */}
      {subTab === 'discover' && (
        <>
          {!activeQuery && sort === 'FILTER_RANDOM' && (
            <MangaFilterRandomPanel
              filters={filters}
              allTags={allTags}
              activeFilterCount={activeFilterCount}
              randomPick={randomPick}
              randomLoading={randomLoading}
              randomEmpty={randomEmpty}
              mangaByAnilistMap={mangaByAnilistMap}
              trackingId={trackingId}
              onToggleItem={toggleFilterItem}
              onUpdateParam={updateFilterParam}
              onReset={() => {
                setFilters(DEFAULT_MANGA_FILTERS);
                setFilterPage(1);
                setRandomPick(null);
                setRandomEmpty(false);
              }}
              onFindRandom={async () => {
                setRandomLoading(true);
                setRandomEmpty(false);
                setDiscoverError(null);
                try {
                  const pick = await fetchRandomFilteredManga(filters, randomPick?.id);
                  setRandomPick(pick);
                  setRandomEmpty(!pick);
                } catch (err) {
                  setDiscoverError(err instanceof Error ? err.message : 'Could not fetch a random manga.');
                } finally {
                  setRandomLoading(false);
                }
              }}
              onDismissRandom={() => setRandomPick(null)}
              onOpenManga={onOpenAniListManga}
              onTrackManga={handleTrack}
              onEditEntry={onEditEntry}
            />
          )}

          {activeQuery && (
            <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9EB6CE] dark:border-[#2E4866] px-3 py-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setActiveQuery('');
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold ${BTN_SILVER} whitespace-nowrap shrink-0`}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Discover
                </button>
                <span className="text-xs text-[#355A82] dark:text-[#93ADC7] truncate">
                  Results for <strong className="text-[#111111] dark:text-white">&ldquo;{activeQuery}&rdquo;</strong>
                </span>
              </div>
            </div>
          )}

          {spotlight && !discoverLoading && (
            <section className="relative overflow-hidden border border-[#8FA8C2] dark:border-[#34506E] bg-[#132235] min-h-[240px] flex items-end">
              <img
                src={spotlight.bannerImage || spotlight.coverImage.extraLarge || FALLBACK_HERO_BACKDROP}
                alt={getMangaDisplayTitle(spotlight)}
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover opacity-60"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#09121E] via-[#09121E]/75 to-black/25" />
              <div className="relative z-10 w-full p-5 sm:p-6 flex flex-col md:flex-row md:items-end justify-between gap-5">
                <div className="max-w-2xl space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#FFE27D] font-bold">
                    <span>Featured Pick</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-200">{getMangaFormatLabel(spotlight)}</span>
                    {spotlight.startDate?.year && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-200 tabular-nums">{spotlight.startDate.year}</span>
                      </>
                    )}
                    {spotlight.chapters && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-200 tabular-nums">{spotlight.chapters} ch</span>
                      </>
                    )}
                    {spotlight.averageScore && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-200 tabular-nums">{spotlight.averageScore}% score</span>
                      </>
                    )}
                  </div>
                  <h2 className="text-2xl font-bold text-white drop-shadow-xs">{getMangaDisplayTitle(spotlight)}</h2>
                  <p className="text-xs text-slate-200 line-clamp-2 leading-relaxed">
                    {stripHtmlTags(spotlight.description) ||
                      'Read chapters right inside MHC Reader with automatic multi-source fallback and MAL sync.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {(() => {
                    const tracked = mangaByAnilistMap.get(spotlight.id);
                    return (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenAniListManga(spotlight)}
                          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold ${BTN_GOLD} whitespace-nowrap`}
                        >
                          <BookOpen className="w-3.5 h-3.5" />
                          {tracked && tracked.currentChapter > 0
                            ? `Read Ch ${tracked.currentChapter + 1}`
                            : 'Read Manga'}
                        </button>
                        {tracked ? (
                          <button
                            type="button"
                            onClick={() => onEditEntry(tracked)}
                            className={`inline-flex items-center gap-1 px-3.5 py-2 text-xs font-bold ${BTN_SILVER} whitespace-nowrap tabular-nums`}
                          >
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                            Tracked (Ch {tracked.currentChapter})
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={trackingId === spotlight.id}
                            onClick={() => void handleTrack(spotlight)}
                            className={`inline-flex items-center gap-1 px-3.5 py-2 text-xs font-bold ${BTN_SILVER} whitespace-nowrap`}
                          >
                            <Plus className="w-3.5 h-3.5" />
                            {trackingId === spotlight.id ? '...' : 'Add to Library'}
                          </button>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            </section>
          )}

          {discoverError && (
            <div className="bg-[#FEF2F2] dark:bg-rose-950/40 border border-[#FCA5A5] dark:border-rose-700/60 p-4 text-xs text-[#991B1B] dark:text-rose-300">
              {discoverError}
            </div>
          )}

          {discoverLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div
                  key={idx}
                  className="bg-white dark:bg-[#131E2C] border border-[#C2D2E2] dark:border-[#2E4866] animate-pulse"
                >
                  <div className="aspect-[3/4] bg-[#E2EAF2] dark:bg-[#1B2A3D]" />
                  <div className="p-3 space-y-2">
                    <div className="h-3.5 w-3/4 bg-[#E2EAF2] dark:bg-[#1B2A3D]" />
                    <div className="h-3 w-1/2 bg-[#EEF4FA] dark:bg-[#152233]" />
                  </div>
                </div>
              ))}
            </div>
          ) : gridItems.length === 0 ? (
            <div className="bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#9AB0C6] dark:border-[#2E4866] p-10 text-center space-y-3">
              <h3 className="text-base font-bold text-[#1E4770] dark:text-[#E6EEF6]">No manga found</h3>
              <p className="text-xs text-[#4C5F73] dark:text-[#93ADC7]">
                Try a different title, Romaji spelling, or paste an AniList or MyAnimeList manga URL.
              </p>
              {activeQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setActiveQuery('');
                  }}
                  className={`px-4 py-1.5 text-xs font-bold ${BTN_SILVER}`}
                >
                  Reset search
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
              {gridItems.map((media) => {
                const title = getMangaDisplayTitle(media);
                const tracked = mangaByAnilistMap.get(media.id);
                const cover = media.coverImage.extraLarge || media.coverImage.large || media.coverImage.medium || '';
                const nextCh = tracked ? tracked.currentChapter + 1 : 1;
                return (
                  <article
                    key={media.id}
                    className="bg-white dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] flex flex-col hover:border-[#4982B8] dark:hover:border-[#5D9AD4] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenAniListManga(media)}
                      className="group relative aspect-[3/4] w-full overflow-hidden text-left border-b border-[#D7E1EC] dark:border-[#213347]"
                    >
                      <AnimePoster
                        src={cover}
                        alt={title}
                        className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-2.5">
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#FFE27D]">
                          <BookOpen className="w-3.5 h-3.5" />
                          {tracked && tracked.currentChapter > 0 ? `Read Ch ${nextCh}` : 'Read Manga'}
                        </span>
                      </div>
                    </button>

                    <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                      <div>
                        <h3 className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] line-clamp-2 leading-snug">
                          {title}
                        </h3>
                        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#4C5F73] dark:text-[#93ADC7]">
                          <span>{getMangaFormatLabel(media)}</span>
                          {media.chapters ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">{media.chapters} ch</span>
                            </>
                          ) : null}
                          {media.averageScore ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums font-bold text-[#B45309] dark:text-amber-400">
                                {media.averageScore}%
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => onOpenAniListManga(media)}
                          className={`flex-1 justify-center inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold ${BTN_GOLD} whitespace-nowrap`}
                        >
                          <BookOpen className="w-2.5 h-2.5" />
                          {tracked && tracked.currentChapter > 0 ? `Read ${nextCh}` : 'Read'}
                        </button>
                        {tracked ? (
                          <button
                            type="button"
                            onClick={() => onEditEntry(tracked)}
                            title="Edit library entry"
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold ${BTN_TRACKED} whitespace-nowrap shrink-0 tabular-nums`}
                          >
                            Ch {tracked.currentChapter}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={trackingId === media.id}
                            onClick={() => void handleTrack(media)}
                            title="Add to library"
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold ${BTN_SILVER} whitespace-nowrap shrink-0`}
                          >
                            {trackingId === media.id ? '...' : '+ Track'}
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {!activeQuery && sort === 'FILTER_RANDOM' && !discoverLoading && (filterPage > 1 || filterHasNext) && (
            <div className="flex items-center justify-between border border-[#B8C9DA] dark:border-[#2E4866] bg-[#F4F8FC] dark:bg-[#131E2C] px-4 py-2 text-xs">
              <button
                type="button"
                onClick={() => setFilterPage((p) => Math.max(1, p - 1))}
                disabled={filterPage <= 1}
                className={`inline-flex items-center gap-1 px-3 py-1 font-bold ${BTN_SILVER} disabled:opacity-40`}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev Page
              </button>
              <span className="font-bold text-[#355A82] dark:text-[#93ADC7] tabular-nums">Page {filterPage}</span>
              <button
                type="button"
                onClick={() => setFilterPage((p) => p + 1)}
                disabled={!filterHasNext}
                className={`inline-flex items-center gap-1 px-3 py-1 font-bold ${BTN_SILVER} disabled:opacity-40`}
              >
                Next Page
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </>
      )}

      {/* --- Sources Tab --- */}
      {subTab === 'sources' && (
        <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
          <div className={`${PANEL_HEADER} px-4 py-2.5 flex items-center gap-2 overflow-x-auto`}>
            {installedSources.map((src) => {
              const active = activeSource?.pkg === src.pkg;
              return (
                <button
                  key={src.pkg}
                  type="button"
                  onClick={() => setActiveSourcePkg(src.pkg)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-xs border whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-[#FFE27D] text-[#2F1D00] border-[#B5720C]'
                      : 'bg-white/15 text-white border-white/25 hover:bg-white/25'
                  }`}
                >
                  {src.icon && (
                    <img
                      src={src.icon}
                      alt=""
                      className="w-3.5 h-3.5 rounded-xs object-cover"
                      referrerPolicy="no-referrer"
                    />
                  )}
                  <span>{src.name}</span>
                  <span className="text-[10px] opacity-80 uppercase">{src.lang}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => switchSubTab('repos')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-[#FFE27D] hover:underline whitespace-nowrap shrink-0"
            >
              <Plus className="w-3 h-3" />
              Install More
            </button>
          </div>

          <div className="p-4">
            {sourceError && (
              <div className="mb-3 p-3 text-xs bg-[#FEF2F2] dark:bg-rose-950/30 border border-[#FCA5A5] text-[#991B1B] dark:text-rose-300 flex items-center justify-between gap-3">
                <span>{sourceError}</span>
                {activeSource && activeSource.adapterId === 'generic' && (
                  <button
                    type="button"
                    onClick={() => {
                      const wc = installedSources.find((s) => s.adapterId === 'weebcentral');
                      if (wc) setActiveSourcePkg(wc.pkg);
                    }}
                    className={`px-2.5 py-1 text-xs font-bold shrink-0 ${BTN_SILVER}`}
                  >
                    Switch to WeebCentral
                  </button>
                )}
              </div>
            )}

            {sourceLoading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
                {Array.from({ length: 10 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="bg-white dark:bg-[#131E2C] border border-[#C2D2E2] dark:border-[#2E4866] animate-pulse"
                  >
                    <div className="aspect-[3/4] bg-[#E2EAF2] dark:bg-[#1B2A3D]" />
                    <div className="p-3 space-y-2">
                      <div className="h-3.5 w-3/4 bg-[#E2EAF2] dark:bg-[#1B2A3D]" />
                      <div className="h-3 w-1/2 bg-[#EEF4FA] dark:bg-[#152233]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : sourceItems.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <p className="text-xs text-[#5D738A] dark:text-[#93ADC7]">
                  No titles returned from {activeSource?.name || 'this source'}. Try another query or switch source.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
                {sourceItems.map((item) => {
                  const inLib = trackedUrlSet.has(item.sourceUrl);
                  return (
                    <article
                      key={`${item.sourceId}:${item.sourceMangaId}`}
                      className="bg-white dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] flex flex-col hover:border-[#4982B8] dark:hover:border-[#5D9AD4] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => activeSource && onOpenSourceManga(item, activeSource)}
                        className="group relative aspect-[3/4] w-full overflow-hidden text-left border-b border-[#D7E1EC] dark:border-[#213347]"
                      >
                        <AnimePoster
                          src={item.coverImage}
                          alt={item.title}
                          className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-2.5">
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-[#FFE27D]">
                            <BookOpen className="w-3.5 h-3.5" />
                            Read Chapters
                          </span>
                        </div>
                      </button>

                      <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                        <div>
                          <h3 className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] line-clamp-2 leading-snug">
                            {item.title}
                          </h3>
                          <p className="mt-1 text-[11px] text-[#4C5F73] dark:text-[#93ADC7] truncate">
                            {activeSource?.name || item.sourceName}
                            {item.latestChapterLabel ? ` · ${item.latestChapterLabel}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => activeSource && onOpenSourceManga(item, activeSource)}
                            className={`flex-1 justify-center inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold ${BTN_GOLD} whitespace-nowrap`}
                          >
                            <BookOpen className="w-2.5 h-2.5" />
                            Read
                          </button>
                          <button
                            type="button"
                            onClick={() => void onTrackSourceManga(item)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold shrink-0 ${
                              inLib ? BTN_TRACKED : BTN_SILVER
                            }`}
                            title={inLib ? 'Saved in Library' : 'Add to Library'}
                          >
                            {inLib ? 'Tracked' : '+ Track'}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* --- Extensions & Repos Tab --- */}
      {subTab === 'repos' && (
        <div className="space-y-4">
          <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
            <div className={`${PANEL_HEADER} px-4 py-2 flex flex-wrap items-center justify-between gap-2`}>
              <div className="flex items-center gap-2">
                <FolderGit2 className="w-4 h-4 text-[#FFE27D]" />
                <h2 className="text-sm sm:text-base font-bold">Extension Repositories (Tachimanga / Mihon)</h2>
              </div>
              <span className="text-xs text-[#DCE7F2] dark:text-[#93ADC7]">
                Supports index.min.json, index.json, and index.pb
              </span>
            </div>

            <div className="p-4 space-y-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAddRepo(repoInputUrl);
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="url"
                  value={repoInputUrl}
                  onChange={(e) => setRepoInputUrl(e.target.value)}
                  placeholder="https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.min.json"
                  aria-label="Repository index URL"
                  className={`flex-1 px-3 py-1.5 text-xs ${INPUT_CLS}`}
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="submit"
                    disabled={addingRepo || !repoInputUrl.trim()}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold disabled:opacity-50 ${BTN_GOLD}`}
                  >
                    <Download className="w-3.5 h-3.5" />
                    {addingRepo ? 'Syncing Repo...' : 'Add Repository'}
                  </button>
                </div>
              </form>

              <div className="flex flex-wrap items-center gap-2 text-xs text-[#5D738A] dark:text-[#93ADC7]">
                <span>Quick preset:</span>
                <button
                  type="button"
                  onClick={() => {
                    setRepoInputUrl(DEFAULT_KEIYOUSHI_REPO_URL);
                    void handleAddRepo(DEFAULT_KEIYOUSHI_REPO_URL);
                  }}
                  disabled={addingRepo}
                  className={`px-2.5 py-1 text-xs font-bold ${BTN_SILVER}`}
                >
                  Sync Keiyoushi Extensions Repo
                </button>
              </div>

              {repoError && (
                <div className="p-3 text-xs bg-[#FEF2F2] dark:bg-rose-950/30 border border-[#FCA5A5] text-[#991B1B] dark:text-rose-300">
                  {repoError}
                </div>
              )}
              {repoNotice && (
                <div className="p-3 text-xs bg-[#EEF7F0] dark:bg-[#11241B] border border-[#6EB884] text-[#14532D] dark:text-emerald-300">
                  {repoNotice}
                </div>
              )}

              {repos.length > 0 && (
                <div className="divide-y divide-[#D7E1EC] dark:divide-[#213347] border border-[#B8C9DA] dark:border-[#2E4866]">
                  {repos.map((repo) => (
                    <div
                      key={repo.id}
                      className="p-3 bg-[#F6FAFE] dark:bg-[#131E2C] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {repo.icon ? (
                          <img
                            src={repo.icon}
                            alt={repo.name}
                            className="w-9 h-9 rounded-xs border border-[#8FA8C2] dark:border-[#34506E] object-cover shrink-0"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-9 h-9 flex items-center justify-center bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
                            <Globe className="w-4 h-4 text-[#4982B8]" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA] truncate">
                            {repo.name} · {repo.extensionCount.toLocaleString()} extensions
                          </p>
                          <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7] truncate">{repo.url}</p>
                          {repo.note && (
                            <p className="text-[11px] text-[#1F6B2E] dark:text-emerald-400 mt-0.5">{repo.note}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={addingRepo}
                          onClick={() => void handleAddRepo(repo.url, repo.id, true)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold ${BTN_SILVER}`}
                        >
                          <RefreshCw className="w-3 h-3" />
                          Refresh
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveRepo(repo.id)}
                          aria-label={`Remove ${repo.name}`}
                          className={`p-1.5 text-[#991B1B] dark:text-rose-400 ${BTN_SILVER}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
            <div className={`${PANEL_HEADER} px-4 py-2 flex flex-wrap items-center justify-between gap-2`}>
              <h2 className="text-sm sm:text-base font-bold">
                Repository Extensions ({filteredExtensions.length.toLocaleString()})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={extSearch}
                  onChange={(e) => {
                    setExtSearch(e.target.value);
                    setExtLimit(60);
                  }}
                  placeholder="Filter extensions (e.g. WeebCentral, MangaPill, Asura)..."
                  aria-label="Filter extensions"
                  className={`px-2.5 py-1 text-xs w-52 sm:w-64 ${INPUT_CLS}`}
                />
                <select
                  value={extLang}
                  onChange={(e) => {
                    setExtLang(e.target.value);
                    setExtLimit(60);
                  }}
                  aria-label="Filter extension language"
                  className={`px-2 py-1 text-xs font-bold ${INPUT_CLS}`}
                >
                  <option value="ALL_LANGS">All Languages</option>
                  {availableLangs.map((item) => (
                    <option key={item.lang} value={item.lang}>
                      {item.lang.toUpperCase()} ({item.count})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowNsfw((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold ${
                    showNsfw ? BTN_GOLD : BTN_SILVER
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  {showNsfw ? '18+: Shown' : 'SFW Only'}
                </button>
              </div>
            </div>

            {repos.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-xs text-[#5D738A] dark:text-[#93ADC7]">
                  No external repositories added yet. Built-in sources (WeebCentral, MangaPill &amp; MangaDex) are
                  ready in the Sources tab, or click &quot;Sync Keiyoushi Extensions Repo&quot; above to browse 1,700+
                  extensions.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#D7E1EC] dark:divide-[#213347]">
                {filteredExtensions.slice(0, extLimit).map(({ ext, repoUrl }) => {
                  const isInstalled = installedPkgSet.has(ext.pkg);
                  const primarySource = ext.sources[0];
                  return (
                    <div
                      key={ext.pkg}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#EAF3FC] dark:hover:bg-[#19283B]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {ext.icon ? (
                          <img
                            src={ext.icon}
                            alt=""
                            loading="lazy"
                            className="w-8 h-8 rounded-xs border border-[#8FA8C2] dark:border-[#34506E] object-cover shrink-0 bg-[#EEF4FA] dark:bg-[#131E2C]"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-8 h-8 flex items-center justify-center bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#8FA8C2] dark:border-[#34506E] shrink-0 text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA]">
                            {ext.name.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#1E4770] dark:text-[#E6EEF6] truncate">
                            {ext.name}
                            {ext.nsfw > 0 && <span className="ml-2 text-[#B91C1C] dark:text-rose-400">18+</span>}
                          </p>
                          <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7] truncate">
                            {ext.lang.toUpperCase()} · v{ext.version}
                            {primarySource?.baseUrl ? ` · ${primarySource.baseUrl}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isInstalled ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                const installed = extensionToInstalledSources(ext, repoUrl)[0];
                                if (installed) {
                                  setActiveSourcePkg(installed.pkg);
                                  switchSubTab('sources');
                                }
                              }}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold ${BTN_GOLD}`}
                            >
                              <ExternalLink className="w-3 h-3" />
                              Browse
                            </button>
                            <button
                              type="button"
                              onClick={() => onUninstallExtension(ext.pkg)}
                              className={`px-2.5 py-1 text-xs font-bold ${BTN_TRACKED}`}
                            >
                              Installed
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onInstallExtension(ext, repoUrl)}
                            className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-bold ${BTN_SILVER}`}
                          >
                            <Plus className="w-3 h-3" />
                            Install
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {filteredExtensions.length > extLimit && (
                  <div className="p-3 text-center bg-[#F7FAFC] dark:bg-[#131E2C]">
                    <button
                      type="button"
                      onClick={() => setExtLimit((n) => n + 80)}
                      className={`px-4 py-1.5 text-xs font-bold ${BTN_SILVER}`}
                    >
                      Show More ({filteredExtensions.length - extLimit} remaining)
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
