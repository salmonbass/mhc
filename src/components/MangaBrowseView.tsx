import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Download,
  ExternalLink,
  FolderGit2,
  Globe,
  Plus,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { type AniListTag, fetchAniListTags } from '../lib/anilist';
import {
  fetchDiscoverMangaPage,
  fetchFilteredManga,
  fetchMalMangaSuggestions,
  fetchMangaRepository,
  fetchRandomFilteredManga,
  getMangaDisplayTitle,
  getMangaFormatLabel,
  type MangaDiscoverSort,
  type MangaFilterParams,
  type MangaSuggestionsResult,
  parseMangaReference,
  resolveMangaFromReference,
  searchAniListManga,
  searchMangaSource,
  type SuggestedMangaItem,
} from '../lib/mangaApi';
import {
  buildRepoRecord,
  DEFAULT_KEIYOUSHI_REPO_URL,
  extensionToInstalledSources,
  getInstalledSourceKey,
} from '../lib/mangaStorage';
import { getCatalogGridClass, useAppearanceSettings } from '../lib/appearance';
import {
  BTN_GOLD,
  BTN_SILVER,
  BTN_TRACKED,
  folderTabCls,
  INPUT_CLS,
  PANEL_HEADER,
  TAB_BAR_CLS,
  TAP_BTN,
  TAP_ICON_BTN,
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
import {
  ActiveSearchBanner,
  CatalogSkeletonGrid,
  DiscoverSearchBar,
  FilterPaginationBar,
  HideTrackedToggle,
  MalSuggestedBanner,
} from './shared/DiscoverShared';
import { MediaDisplayStage } from './shared/MediaDisplayStage';

const HIDE_LIBRARY_STORAGE_KEY = 'mhc_manga_discover_hide_library';

function readHideLibraryPref(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(HIDE_LIBRARY_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export type MangaBrowseSubTab = 'discover' | 'sources' | 'repos';
type DiscoverTabId = Exclude<MangaDiscoverSort, 'UPDATED_AT_DESC'> | 'SUGGESTED' | 'FILTER_RANDOM';

interface MangaBrowseViewProps {
  initialSubTab?: MangaBrowseSubTab;
  onSubTabChange?: (tab: MangaBrowseSubTab) => void;
  mangaEntries: MangaEntry[];
  mangaByAnilistMap: Map<number, MangaEntry>;
  malConnected?: boolean;
  malUsername?: string;
  onOpenMalSync?: () => void;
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
  { id: 'SUGGESTED', label: 'Suggested' },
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
  malConnected = false,
  malUsername = '',
  onOpenMalSync,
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
  const { settings: appearance } = useAppearanceSettings();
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
  const [discoverItems, setDiscoverItems] = useState<SuggestedMangaItem[]>([]);
  const [suggestionMeta, setSuggestionMeta] = useState<Omit<MangaSuggestionsResult, 'items'> | null>(null);
  const [suggestRefreshNonce, setSuggestRefreshNonce] = useState(0);
  const latestMangaEntriesRef = useRef(mangaEntries);
  latestMangaEntriesRef.current = mangaEntries;
  const hasMangaEntries = mangaEntries.length > 0;
  const [discoverLoading, setDiscoverLoading] = useState(true);
  const [discoverLoadingMore, setDiscoverLoadingMore] = useState(false);
  const [discoverPage, setDiscoverPage] = useState(1);
  const [discoverHasNext, setDiscoverHasNext] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [trackingId, setTrackingId] = useState<number | null>(null);
  const [hideInLibrary, setHideInLibrary] = useState<boolean>(readHideLibraryPref);

  const toggleHideInLibrary = () => {
    setHideInLibrary((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(HIDE_LIBRARY_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const [filters, setFilters] = useState<MangaFilterParams>(DEFAULT_MANGA_FILTERS);
  const [filterPage, setFilterPage] = useState(1);
  const [filterHasNext, setFilterHasNext] = useState(false);
  const [allTags, setAllTags] = useState<AniListTag[]>([]);
  const [randomPick, setRandomPick] = useState<AniListMangaMedia | null>(null);
  const [randomLoading, setRandomLoading] = useState(false);
  const [randomEmpty, setRandomEmpty] = useState(false);

  // --- Sources Tab ---
  const [activeSourceKey, setActiveSourceKey] = useState<string>(() =>
    installedSources[0] ? getInstalledSourceKey(installedSources[0]) : ''
  );
  const activeSource = useMemo(
    () => installedSources.find((s) => getInstalledSourceKey(s) === activeSourceKey) || installedSources[0],
    [activeSourceKey, installedSources]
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
        let results: SuggestedMangaItem[] = [];
        if (activeQuery.trim()) {
          if (parseMangaReference(activeQuery)) {
            const media = await resolveMangaFromReference(activeQuery);
            results = media ? [media] : [];
          } else {
            results = await searchAniListManga(activeQuery, 1, 48);
          }
          if (!cancelled) {
            setFilterHasNext(false);
            setDiscoverHasNext(false);
            setDiscoverPage(1);
          }
        } else if (sort === 'SUGGESTED') {
          if (!malConnected && !malUsername.trim() && latestMangaEntriesRef.current.length === 0) {
            results = [];
            if (!cancelled) {
              setSuggestionMeta({
                topGenres: [],
                basedOnTitles: [],
                profileCount: 0,
                malUsernameUsed: '',
              });
              setFilterHasNext(false);
              setDiscoverHasNext(false);
              setDiscoverPage(1);
            }
          } else {
            const res = await fetchMalMangaSuggestions({
              mangaEntries: latestMangaEntriesRef.current,
              malConnected,
              malUsername,
              forceRefresh: suggestRefreshNonce > 0,
              refreshCount: suggestRefreshNonce,
            });
            results = res.items;
            if (!cancelled) {
              setSuggestionMeta({
                topGenres: res.topGenres,
                basedOnTitles: res.basedOnTitles,
                profileCount: res.profileCount,
                malUsernameUsed: res.malUsernameUsed,
              });
              setFilterHasNext(false);
              setDiscoverHasNext(false);
              setDiscoverPage(1);
            }
          }
        } else if (sort === 'FILTER_RANDOM') {
          const res = await fetchFilteredManga(filters, filterPage, 48);
          results = res.items;
          if (!cancelled) {
            setFilterHasNext(res.hasNextPage);
            setDiscoverHasNext(false);
            setDiscoverPage(1);
          }
        } else {
          const [p1, p2] = await Promise.all([
            fetchDiscoverMangaPage(sort, 1, 48),
            fetchDiscoverMangaPage(sort, 2, 48).catch(() => ({ items: [] as AniListMangaMedia[], hasNextPage: false })),
          ]);
          const seen = new Set<number>();
          results = [...p1.items, ...p2.items].filter((item) => {
            if (seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
          });
          if (!cancelled) {
            setFilterHasNext(false);
            setDiscoverPage(p2.items.length > 0 ? 2 : 1);
            setDiscoverHasNext(p2.items.length > 0 ? p2.hasNextPage : p1.hasNextPage);
          }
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
  }, [activeQuery, filterPage, filters, hasMangaEntries, malConnected, malUsername, sort, subTab, suggestRefreshNonce]);

  const handleLoadMoreDiscover = async () => {
    if (
      discoverLoadingMore ||
      !discoverHasNext ||
      activeQuery.trim() ||
      sort === 'FILTER_RANDOM' ||
      sort === 'SUGGESTED'
    ) {
      return;
    }
    const nextPage = discoverPage + 1;
    setDiscoverLoadingMore(true);
    try {
      const res = await fetchDiscoverMangaPage(sort, nextPage, 48);
      setDiscoverItems((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const additions = res.items.filter((m) => !seen.has(m.id));
        return [...prev, ...additions];
      });
      setDiscoverPage(nextPage);
      setDiscoverHasNext(res.hasNextPage);
    } catch (err) {
      setDiscoverError(err instanceof Error ? err.message : 'Failed to load more manga.');
    } finally {
      setDiscoverLoadingMore(false);
    }
  };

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

  const gridItems = useMemo(
    () => (hideInLibrary ? discoverItems.filter((m) => !mangaByAnilistMap.has(m.id)) : discoverItems),
    [discoverItems, hideInLibrary, mangaByAnilistMap]
  );

  const hiddenDiscoverCount = useMemo(
    () => (hideInLibrary ? discoverItems.filter((m) => mangaByAnilistMap.has(m.id)).length : 0),
    [discoverItems, hideInLibrary, mangaByAnilistMap]
  );

  const displayedSourceItems = useMemo(
    () => (hideInLibrary ? sourceItems.filter((item) => !trackedUrlSet.has(item.sourceUrl)) : sourceItems),
    [hideInLibrary, sourceItems, trackedUrlSet]
  );

  const hiddenSourceCount = useMemo(
    () => (hideInLibrary ? sourceItems.filter((item) => trackedUrlSet.has(item.sourceUrl)).length : 0),
    [hideInLibrary, sourceItems, trackedUrlSet]
  );

  const allDiscoverHiddenByFilter =
    hideInLibrary && !discoverLoading && discoverItems.length > 0 && gridItems.length === 0;

  const allSourcesHiddenByFilter =
    hideInLibrary && !sourceLoading && sourceItems.length > 0 && displayedSourceItems.length === 0;

  const isSourceMode = subTab === 'sources';
  const currentSearchInput = isSourceMode ? sourceInput : searchInput;

  return (
    <div className="space-y-3.5">
      {/* Header matching Anime DiscoverView */}
      <section className="border-b border-[#C5D5E5] dark:border-[#2A425C] pb-3 flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-[#527EA8] dark:text-[#7CC4FA]">
            {subTab === 'repos'
              ? 'Extension Repositories'
              : isSourceMode
                ? `Browse ${activeSource?.name || 'Manga Sources'}`
                : 'Discover Manga Catalog'}
          </h1>
          <p className="mt-0.5 text-[11px] text-[#4D6C8C] dark:text-[#93ADC7]">
            {subTab === 'repos'
              ? 'Add Tachimanga or Mihon repositories and manage installed manga reading sources.'
              : isSourceMode
                ? 'Search directly inside installed sources (auto-fallback still switches sources whenever needed).'
                : 'Browse trending, popular, and top-rated manga, filter by genre or theme, or search the full AniList catalog.'}
          </p>
        </div>

        <DiscoverSearchBar
          compact
          value={currentSearchInput}
          onChange={(val) => (isSourceMode ? setSourceInput(val) : setSearchInput(val))}
          onSubmit={() => {
            if (isSourceMode) {
              setSourceQuery(sourceInput.trim());
            } else {
              if (subTab !== 'discover') switchSubTab('discover');
              setActiveQuery(searchInput.trim());
            }
          }}
          onClear={() => {
            if (isSourceMode) {
              setSourceInput('');
              setSourceQuery('');
            } else {
              setSearchInput('');
              setActiveQuery('');
            }
          }}
          placeholder={isSourceMode ? `Search ${activeSource?.name || 'source'}...` : 'Search title, AniList or MAL URL...'}
          ariaLabel={isSourceMode ? 'Search active manga source' : 'Search AniList manga catalog'}
        />
      </section>

      {/* Unified Folder Tab Bar matching Anime DiscoverView */}
      {!activeQuery && (
        <div className={`${TAB_BAR_CLS} justify-between gap-2`}>
          <div className="flex flex-nowrap sm:flex-wrap items-end gap-1 overflow-x-auto no-scrollbar max-w-full">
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
                  className={`inline-flex items-center gap-1.5 shrink-0 ${folderTabCls(active)}`}
                >
                  {opt.id === 'SUGGESTED' && <Sparkles className="w-3 h-3" />}
                  {opt.id === 'FILTER_RANDOM' && <SlidersHorizontal className="w-3 h-3" />}
                  {opt.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => switchSubTab('sources')}
              className={`shrink-0 ${folderTabCls(subTab === 'sources')}`}
            >
              Sources ({installedSources.length})
            </button>
            <button
              type="button"
              onClick={() => switchSubTab('repos')}
              className={`shrink-0 ${folderTabCls(subTab === 'repos')}`}
            >
              Extensions &amp; Repos ({repos.length})
            </button>
          </div>
          {subTab !== 'repos' && mangaEntries.length > 0 && (
            <HideTrackedToggle
              active={hideInLibrary}
              label="Hide In Library"
              hiddenCount={subTab === 'sources' ? hiddenSourceCount : hiddenDiscoverCount}
              onToggle={toggleHideInLibrary}
              className="mb-1"
            />
          )}
        </div>
      )}

      {/* --- Discover Tab Content --- */}
      {subTab === 'discover' && (
        <>
          {!activeQuery && sort === 'SUGGESTED' && (
            <MalSuggestedBanner
              malConnected={malConnected}
              malUsername={malUsername}
              malUsernameUsed={suggestionMeta?.malUsernameUsed}
              topGenres={suggestionMeta?.topGenres || []}
              basedOnTitles={suggestionMeta?.basedOnTitles || []}
              defaultListTitle="Suggested From Your Manga List"
              emptyFallbackText="Personalized from your rated and completed MyAnimeList manga."
              loading={discoverLoading}
              onOpenMalSync={onOpenMalSync}
              onRefresh={() => setSuggestRefreshNonce((n) => n + 1)}
            />
          )}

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
                  const excludeIds =
                    hideInLibrary && mangaByAnilistMap.size > 0 ? new Set(mangaByAnilistMap.keys()) : undefined;
                  const pick = await fetchRandomFilteredManga(filters, randomPick?.id, excludeIds);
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
            <ActiveSearchBanner
              query={activeQuery}
              backLabel="Back to Discover"
              onClear={() => {
                setSearchInput('');
                setActiveQuery('');
              }}
              rightSlot={
                mangaEntries.length > 0 ? (
                  <HideTrackedToggle
                    active={hideInLibrary}
                    label="Hide In Library"
                    hiddenCount={hiddenDiscoverCount}
                    onToggle={toggleHideInLibrary}
                  />
                ) : undefined
              }
            />
          )}

          {discoverError && (
            <div className="bg-[#FEF2F2] dark:bg-rose-950/40 border border-[#FCA5A5] dark:border-rose-700/60 p-3 text-xs text-[#991B1B] dark:text-rose-300">
              {discoverError}
            </div>
          )}

          {discoverLoading ? (
            <MediaDisplayStage framedWhenActive>
              <CatalogSkeletonGrid count={12} compact />
            </MediaDisplayStage>
          ) : gridItems.length === 0 ? (
            <MediaDisplayStage framedWhenActive>
              <div className="mhc-stage-card bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#9AB0C6] dark:border-[#2E4866] p-6 sm:p-8 text-center space-y-2.5">
                <h3 className="text-sm font-bold text-[#1E4770] dark:text-[#E6EEF6]">
                  {allDiscoverHiddenByFilter
                    ? 'All results are already in your library'
                    : sort === 'SUGGESTED' && !activeQuery
                      ? 'No MAL manga suggestions ready yet'
                      : 'No manga found'}
                </h3>
                <p className="text-xs text-[#4C5F73] dark:text-[#93ADC7] max-w-md mx-auto">
                  {allDiscoverHiddenByFilter
                    ? `${hiddenDiscoverCount} title${hiddenDiscoverCount === 1 ? ' is' : 's are'} hidden by the Hide In Library filter.${discoverHasNext && sort !== 'FILTER_RANDOM' && sort !== 'SUGGESTED' && !activeQuery ? ' Load more manga or show tracked titles.' : ''}`
                    : sort === 'SUGGESTED' && !activeQuery
                      ? malConnected || malUsername
                        ? 'Your MyAnimeList manga list does not have enough rated or completed series yet. Track a few titles or refresh picks.'
                        : 'Connect your MyAnimeList profile to get manga recommendations tailored to your ratings and favorite genres.'
                      : 'Try a different title, Romaji spelling, or paste an AniList or MyAnimeList manga URL.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {allDiscoverHiddenByFilter && (
                    <button
                      type="button"
                      onClick={toggleHideInLibrary}
                      className={`px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
                    >
                      Show In Library
                    </button>
                  )}
                  {sort === 'SUGGESTED' && !activeQuery && !malConnected && onOpenMalSync && (
                    <button
                      type="button"
                      onClick={onOpenMalSync}
                      className={`px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
                    >
                      Link MyAnimeList Profile
                    </button>
                  )}
                  {activeQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchInput('');
                        setActiveQuery('');
                      }}
                      className={`px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
                    >
                      Reset search
                    </button>
                  )}
                </div>
              </div>
            </MediaDisplayStage>
          ) : (
            <MediaDisplayStage framedWhenActive>
              <div className={getCatalogGridClass(appearance.gridDensity, 'manga')}>
                {gridItems.map((media) => {
                  const title = getMangaDisplayTitle(media);
                  const tracked = mangaByAnilistMap.get(media.id);
                  const cover = media.coverImage.extraLarge || media.coverImage.large || media.coverImage.medium || '';
                  const knownTotal = tracked?.totalChapters || media.chapters || 0;
                  const isDoneOrCaughtUp = Boolean(
                    tracked &&
                      (tracked.readStatus === 'completed' ||
                        (knownTotal > 0 && tracked.currentChapter >= knownTotal) ||
                        (knownTotal === 0 && tracked.currentChapter > 0))
                  );
                  const nextCh = tracked && !isDoneOrCaughtUp ? tracked.currentChapter + 1 : 0;
                  const hoverAction =
                    tracked?.readStatus === 'completed'
                      ? 'Completed · Chapters'
                      : isDoneOrCaughtUp
                        ? 'Open Chapters'
                        : tracked && nextCh > 0
                          ? `Read Ch ${nextCh}`
                          : 'Read Manga';
                  const btnAction =
                    tracked?.readStatus === 'completed'
                      ? 'Completed'
                      : isDoneOrCaughtUp
                        ? 'Chapters'
                        : tracked && nextCh > 1
                          ? `Ch ${nextCh}`
                          : 'Read';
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
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 sm:via-transparent to-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-end p-2">
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#FFE27D] drop-shadow-xs">
                            <BookOpen className="w-3 h-3" />
                            {hoverAction}
                          </span>
                        </div>
                      </button>

                      <div className="p-2 flex-1 flex flex-col justify-between gap-1.5">
                        <div>
                          <h3 className="text-[11px] sm:text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] line-clamp-2 leading-tight">
                            {title}
                          </h3>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[10px] text-[#4C5F73] dark:text-[#93ADC7]">
                            <span>{getMangaFormatLabel(media)}</span>
                            {media.chapters ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">{media.chapters} ch</span>
                              </>
                            ) : null}
                            {appearance.showScoreBadges && media.averageScore ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums font-bold text-[#B45309] dark:text-amber-400">
                                  {media.averageScore}%
                                </span>
                              </>
                            ) : null}
                          </div>
                          {sort === 'SUGGESTED' && !activeQuery && media.suggestionReason && (
                            <p
                              title={media.suggestionReason}
                              className="mt-0.5 text-[10px] font-medium text-[#2A6298] dark:text-[#7CC4FA] truncate"
                            >
                              {media.suggestionReason}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1 pt-0.5">
                          <button
                            type="button"
                            onClick={() => onOpenAniListManga(media)}
                            className={`flex-1 justify-center inline-flex items-center gap-1 px-1.5 py-0.5 ${TAP_BTN} text-[10px] sm:text-[11px] font-bold ${BTN_GOLD} whitespace-nowrap`}
                          >
                            <BookOpen className="w-2.5 h-2.5" />
                            {btnAction}
                          </button>
                          {tracked ? (
                            <button
                              type="button"
                              onClick={() => onEditEntry(tracked)}
                              title="Edit library entry"
                              className={`inline-flex items-center justify-center gap-1 px-2 sm:px-1.5 py-0.5 ${TAP_BTN} text-[10px] sm:text-[11px] font-bold ${BTN_TRACKED} whitespace-nowrap shrink-0 tabular-nums`}
                            >
                              Ch {tracked.currentChapter}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={trackingId === media.id}
                              onClick={() => void handleTrack(media)}
                              title="Add to library"
                              className={`inline-flex items-center justify-center gap-1 px-2 sm:px-1.5 py-0.5 ${TAP_BTN} text-[10px] sm:text-[11px] font-bold ${BTN_SILVER} whitespace-nowrap shrink-0`}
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
            </MediaDisplayStage>
          )}

          {!activeQuery && sort !== 'FILTER_RANDOM' && sort !== 'SUGGESTED' && !discoverLoading && discoverHasNext && (
            <div className="flex items-center justify-between border border-[#B8C9DA] dark:border-[#2E4866] bg-[#F4F8FC] dark:bg-[#131E2C] px-3.5 sm:px-4 py-2 text-xs">
              <span className="text-[#355A82] dark:text-[#93ADC7] tabular-nums">
                Showing <strong className="text-[#1E4770] dark:text-[#E6EEF6]">{gridItems.length}</strong> manga
              </span>
              <button
                type="button"
                onClick={() => void handleLoadMoreDiscover()}
                disabled={discoverLoadingMore}
                className={`px-4 py-1 ${TAP_BTN} font-bold ${BTN_GOLD} disabled:opacity-50`}
              >
                {discoverLoadingMore ? 'Loading more...' : 'Load More Manga'}
              </button>
            </div>
          )}

          {!activeQuery && sort === 'FILTER_RANDOM' && !discoverLoading && (filterPage > 1 || filterHasNext) && (
            <FilterPaginationBar
              page={filterPage}
              hasNext={filterHasNext}
              onPrev={() => setFilterPage((p) => Math.max(1, p - 1))}
              onNext={() => setFilterPage((p) => p + 1)}
            />
          )}
        </>
      )}

      {/* --- Sources Tab --- */}
      {subTab === 'sources' && (
        <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
          <div className={`${PANEL_HEADER} px-3 sm:px-4 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar`}>
            {installedSources.map((src) => {
              const srcKey = getInstalledSourceKey(src);
              const active = activeSource ? getInstalledSourceKey(activeSource) === srcKey : false;
              return (
                <button
                  key={srcKey}
                  type="button"
                  onClick={() => setActiveSourceKey(srcKey)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 ${TAP_BTN} text-xs font-bold rounded-xs border whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'mhc-seg-active'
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
              className={`inline-flex items-center gap-1 px-2.5 py-1 ${TAP_BTN} text-xs font-bold text-[#FFE27D] hover:underline whitespace-nowrap shrink-0`}
            >
              <Plus className="w-3 h-3" />
              Install More
            </button>
          </div>

          <MediaDisplayStage className="p-3">
            {sourceError && (
              <div className="mb-3 p-2.5 text-xs bg-[#FEF2F2] dark:bg-rose-950/30 border border-[#FCA5A5] text-[#991B1B] dark:text-rose-300 flex flex-wrap items-center justify-between gap-2.5">
                <span>{sourceError}</span>
                {activeSource && activeSource.adapterId === 'generic' && (
                  <button
                    type="button"
                    onClick={() => {
                      const wc = installedSources.find((s) => s.adapterId === 'weebcentral');
                      if (wc) setActiveSourceKey(getInstalledSourceKey(wc));
                    }}
                    className={`px-2.5 py-1 ${TAP_BTN} text-xs font-bold shrink-0 ${BTN_SILVER}`}
                  >
                    Switch to WeebCentral
                  </button>
                )}
              </div>
            )}

            {sourceLoading ? (
              <CatalogSkeletonGrid count={12} compact />
            ) : displayedSourceItems.length === 0 ? (
              <div className="mhc-stage-card bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#9AB0C6] dark:border-[#2E4866] py-10 px-4 text-center space-y-2.5">
                <p className="text-xs text-[#5D738A] dark:text-[#93ADC7]">
                  {allSourcesHiddenByFilter
                    ? `All ${hiddenSourceCount} results from ${activeSource?.name || 'this source'} are already in your library.`
                    : `No titles returned from ${activeSource?.name || 'this source'}. Try another query or switch source.`}
                </p>
                {allSourcesHiddenByFilter && (
                  <button
                    type="button"
                    onClick={toggleHideInLibrary}
                    className={`px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
                  >
                    Show In Library
                  </button>
                )}
              </div>
            ) : (
              <div className={getCatalogGridClass(appearance.gridDensity, 'manga')}>
                {displayedSourceItems.map((item) => {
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
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 sm:via-transparent to-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-end p-2">
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#FFE27D] drop-shadow-xs">
                            <BookOpen className="w-3 h-3" />
                            Read Chapters
                          </span>
                        </div>
                      </button>

                      <div className="p-2 flex-1 flex flex-col justify-between gap-1.5">
                        <div>
                          <h3 className="text-[11px] sm:text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] line-clamp-2 leading-tight">
                            {item.title}
                          </h3>
                          <p className="mt-0.5 text-[10px] text-[#4C5F73] dark:text-[#93ADC7] truncate">
                            {activeSource?.name || item.sourceName}
                            {item.latestChapterLabel ? ` · ${item.latestChapterLabel}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 pt-0.5">
                          <button
                            type="button"
                            onClick={() => activeSource && onOpenSourceManga(item, activeSource)}
                            className={`flex-1 justify-center inline-flex items-center gap-1 px-1.5 py-0.5 ${TAP_BTN} text-[10px] sm:text-[11px] font-bold ${BTN_GOLD} whitespace-nowrap`}
                          >
                            <BookOpen className="w-2.5 h-2.5" />
                            Read
                          </button>
                          <button
                            type="button"
                            onClick={() => void onTrackSourceManga(item)}
                            className={`inline-flex items-center justify-center gap-1 px-2 sm:px-1.5 py-0.5 ${TAP_BTN} text-[10px] sm:text-[11px] font-bold shrink-0 ${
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
          </MediaDisplayStage>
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

            <div className="p-3.5 sm:p-4 space-y-3">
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
                  className={`flex-1 px-3 py-1.5 ${TAP_BTN} text-xs ${INPUT_CLS}`}
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="submit"
                    disabled={addingRepo || !repoInputUrl.trim()}
                    className={`w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold disabled:opacity-50 ${BTN_GOLD}`}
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
                  className={`px-2.5 py-1 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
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
                          className={`inline-flex items-center gap-1 px-2.5 py-1 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
                        >
                          <RefreshCw className="w-3 h-3" />
                          Refresh
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveRepo(repo.id)}
                          aria-label={`Remove ${repo.name}`}
                          className={`p-1.5 ${TAP_ICON_BTN} text-[#991B1B] dark:text-rose-400 ${BTN_SILVER}`}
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
            <div className={`${PANEL_HEADER} px-3.5 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2`}>
              <h2 className="text-sm sm:text-base font-bold">
                Repository Extensions ({filteredExtensions.length.toLocaleString()})
              </h2>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <input
                  type="search"
                  value={extSearch}
                  onChange={(e) => {
                    setExtSearch(e.target.value);
                    setExtLimit(60);
                  }}
                  placeholder="Filter extensions (e.g. WeebCentral, MangaPill, Asura)..."
                  aria-label="Filter extensions"
                  className={`px-2.5 py-1 ${TAP_BTN} text-xs w-full sm:w-64 ${INPUT_CLS}`}
                />
                <select
                  value={extLang}
                  onChange={(e) => {
                    setExtLang(e.target.value);
                    setExtLimit(60);
                  }}
                  aria-label="Filter extension language"
                  className={`px-2 py-1 ${TAP_BTN} text-xs font-bold ${INPUT_CLS}`}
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
                  className={`inline-flex items-center gap-1 px-2.5 py-1 ${TAP_BTN} text-xs font-bold ${
                    showNsfw ? BTN_GOLD : BTN_SILVER
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  {showNsfw ? '18+: Shown' : 'SFW Only'}
                </button>
              </div>
            </div>

            {repos.length === 0 ? (
              <div className="p-6 sm:p-8 text-center space-y-3">
                <p className="text-xs text-[#5D738A] dark:text-[#93ADC7]">
                  No external repositories added yet. Built-in sources (WeebCentral, MangaPill &amp; MangaDex) are
                  ready in the Sources tab, or click &quot;Sync Keiyoushi Extensions Repo&quot; above to browse 1,700+
                  extensions.
                </p>
              </div>
            ) : filteredExtensions.length === 0 ? (
              <div className="p-6 sm:p-8 text-center space-y-2.5">
                <p className="text-xs text-[#5D738A] dark:text-[#93ADC7]">
                  No extensions matched the current filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setExtSearch('');
                    setExtLang('ALL_LANGS');
                  }}
                  className={`px-3 py-1 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
                >
                  Clear Extension Filters
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#D7E1EC] dark:divide-[#213347]">
                {filteredExtensions.slice(0, extLimit).map(({ ext, repoUrl }) => {
                  const isInstalled = installedPkgSet.has(ext.pkg);
                  const primarySource = ext.sources[0];
                  return (
                    <div
                      key={ext.pkg}
                      className="px-3.5 sm:px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 hover:bg-[#EAF3FC] dark:hover:bg-[#19283B]"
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

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                        {isInstalled ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                const installed = extensionToInstalledSources(ext, repoUrl)[0];
                                if (installed) {
                                  setActiveSourceKey(getInstalledSourceKey(installed));
                                  switchSubTab('sources');
                                }
                              }}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
                            >
                              <ExternalLink className="w-3 h-3" />
                              Browse
                            </button>
                            <button
                              type="button"
                              onClick={() => onUninstallExtension(ext.pkg)}
                              className={`px-2.5 py-1 ${TAP_BTN} text-xs font-bold ${BTN_TRACKED}`}
                            >
                              Installed
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onInstallExtension(ext, repoUrl)}
                            className={`inline-flex items-center gap-1 px-3 py-1 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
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
                      className={`px-4 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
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
