import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Play,
  Plus,
  RotateCcw,
  Search,
  Shuffle,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  ANILIST_GENRES,
  type AniEmbedReleaseItem,
  type AniListTag,
  type AnimeFilterParams,
  type DiscoverSort,
  POPULAR_ANIME_THEMES,
  fetchAiringAnime,
  fetchAniListTags,
  fetchDiscoverAnime,
  fetchFilteredAnime,
  fetchRandomFilteredAnime,
  formatAiringCountdown,
  getDisplayTitle,
  getMaxAiredEpisode,
  parseAnimeReference,
  resolveAnimeFromReference,
  searchAnime,
  stripHtmlTags,
} from '../lib/anilist';
import type { AniListMedia, WatchlistEntry } from '../types/anime';
import { AnimePoster } from './AnimePoster';

const FALLBACK_HERO_BACKDROP = '/src/assets/images/cinema_screening_backdrop_1796098682619.jpg';

interface DiscoverViewProps {
  mode: 'discover' | 'airing';
  entryMap: Map<number, WatchlistEntry>;
  onWatchMedia: (media: AniListMedia, episode?: number) => void;
  onTrackMedia: (media: AniListMedia) => Promise<void>;
  onEditEntry: (entry: WatchlistEntry) => void;
}

type DiscoverTabId = Exclude<DiscoverSort, 'ANIEMBED_RELEASES'> | 'FILTER_RANDOM';

const SORT_OPTIONS: Array<{ id: DiscoverTabId; label: string }> = [
  { id: 'TRENDING_DESC', label: 'Trending' },
  { id: 'POPULARITY_DESC', label: 'Most Popular' },
  { id: 'SCORE_DESC', label: 'Top Rated' },
  { id: 'FILTER_RANDOM', label: 'Filter & Random' },
];

const DEFAULT_FILTERS: AnimeFilterParams = {
  genres: [],
  tags: [],
  formats: [],
  status: 'RELEASED',
  minScore: 0,
  era: 'ALL',
  episodeLength: 'ALL',
  sort: 'POPULARITY_DESC',
};

export function DiscoverView({
  mode,
  entryMap,
  onWatchMedia,
  onTrackMedia,
  onEditEntry,
}: DiscoverViewProps) {
  const [sort, setSort] = useState<DiscoverTabId>('TRENDING_DESC');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [items, setItems] = useState<Array<AniListMedia | AniEmbedReleaseItem>>([]);
  const [selectedDay, setSelectedDay] = useState<number | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [trackingId, setTrackingId] = useState<number | null>(null);

  // Filter & Random state
  const [filters, setFilters] = useState<AnimeFilterParams>(DEFAULT_FILTERS);
  const [filterPage, setFilterPage] = useState(1);
  const [filterHasNext, setFilterHasNext] = useState(false);
  const [allTags, setAllTags] = useState<AniListTag[]>([]);
  const [themeSearch, setThemeSearch] = useState('');
  const [randomPick, setRandomPick] = useState<AniListMedia | null>(null);
  const [randomLoading, setRandomLoading] = useState(false);
  const [randomEmpty, setRandomEmpty] = useState(false);

  useEffect(() => {
    if (mode !== 'discover' || sort !== 'FILTER_RANDOM' || allTags.length > 0) return;
    let cancelled = false;
    fetchAniListTags()
      .then((tags) => {
        if (!cancelled) setAllTags(tags);
      })
      .catch(() => {
        // Fallback cleanly to POPULAR_ANIME_THEMES
      });
    return () => {
      cancelled = true;
    };
  }, [allTags.length, mode, sort]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        let results: Array<AniListMedia | AniEmbedReleaseItem> = [];
        if (activeQuery.trim()) {
          const directRef = parseAnimeReference(activeQuery);
          if (directRef) {
            const media = await resolveAnimeFromReference(activeQuery);
            results = media ? [media] : [];
          } else {
            results = await searchAnime(activeQuery, 1, 24);
          }
          setFilterHasNext(false);
        } else if (mode === 'airing') {
          results = await fetchAiringAnime(1, 50);
          setFilterHasNext(false);
        } else if (sort === 'FILTER_RANDOM') {
          const res = await fetchFilteredAnime(filters, filterPage, 25);
          results = res.items;
          if (!cancelled) {
            setFilterHasNext(res.hasNextPage);
          }
        } else {
          results = await fetchDiscoverAnime(sort, 1, 24);
          setFilterHasNext(false);
        }
        if (!cancelled) {
          setItems(results);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to reach catalog.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [activeQuery, filterPage, filters, mode, sort]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveQuery(searchInput.trim());
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setActiveQuery('');
  };

  const handleTrack = async (media: AniListMedia) => {
    setTrackingId(media.id);
    try {
      await onTrackMedia(media);
    } finally {
      setTrackingId(null);
    }
  };

  const resolveTargetEpisode = (
    media: AniListMedia | AniEmbedReleaseItem,
    tracked?: WatchlistEntry
  ): number => {
    const maxAired = getMaxAiredEpisode(media);
    if (tracked) {
      const next = Math.max(1, tracked.currentEpisode + 1);
      return maxAired > 0 ? Math.min(maxAired, next) : next;
    }
    if ('latestEpisode' in media && media.latestEpisode > 0) {
      return media.latestEpisode;
    }
    return 1;
  };

  const airingSchedule = useMemo(() => {
    if (mode !== 'airing' || activeQuery) return [];
    const todayIdx = new Date().getDay();
    const dayBuckets = new Map<number, AniListMedia[]>();
    for (let offset = 0; offset < 7; offset += 1) {
      dayBuckets.set((todayIdx + offset) % 7, []);
    }

    for (const item of items) {
      const airingAt = item.nextAiringEpisode?.airingAt || 0;
      if (!airingAt) continue;
      const d = new Date(airingAt * 1000).getDay();
      dayBuckets.get(d)?.push(item);
    }

    const fullNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const shortNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    return Array.from(dayBuckets.entries()).map(([dayIdx, list], offset) => {
      const sorted = [...list].sort(
        (a, b) => (a.nextAiringEpisode?.airingAt || 0) - (b.nextAiringEpisode?.airingAt || 0)
      );
      const label =
        offset === 0
          ? `Today (${fullNames[dayIdx]})`
          : offset === 1
          ? `Tomorrow (${fullNames[dayIdx]})`
          : fullNames[dayIdx];
      const tabLabel = offset === 0 ? 'Today' : shortNames[dayIdx];
      return {
        dayIdx,
        label,
        tabLabel,
        items: sorted,
      };
    });
  }, [activeQuery, items, mode]);

  const visibleAiringGroups = useMemo(() => {
    if (selectedDay === 'all') {
      return airingSchedule.filter((g) => g.items.length > 0);
    }
    return airingSchedule.filter((g) => g.dayIdx === selectedDay);
  }, [airingSchedule, selectedDay]);

  const toggleFilterItem = (key: 'genres' | 'tags', value: string) => {
    setFilterPage(1);
    setRandomEmpty(false);
    setFilters((prev) => {
      const current = prev[key] || [];
      const next = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value];
      return { ...prev, [key]: next };
    });
  };

  const updateFilterParam = <K extends keyof AnimeFilterParams>(
    key: K,
    value: AnimeFilterParams[K]
  ) => {
    setFilterPage(1);
    setRandomEmpty(false);
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const handleResetFilters = () => {
    setFilters(DEFAULT_FILTERS);
    setFilterPage(1);
    setThemeSearch('');
    setRandomPick(null);
    setRandomEmpty(false);
  };

  const handleFindRandom = async () => {
    setRandomLoading(true);
    setRandomEmpty(false);
    setError(null);
    try {
      const pick = await fetchRandomFilteredAnime(filters, randomPick?.id);
      if (!pick) {
        setRandomPick(null);
        setRandomEmpty(true);
      } else {
        setRandomPick(pick);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fetch a random anime.');
    } finally {
      setRandomLoading(false);
    }
  };

  const activeFilterCount =
    (filters.genres?.length || 0) +
    (filters.tags?.length || 0) +
    (filters.formats?.length || 0) +
    (filters.status && filters.status !== 'RELEASED' ? 1 : 0) +
    (filters.minScore && filters.minScore > 0 ? 1 : 0) +
    (filters.era && filters.era !== 'ALL' ? 1 : 0) +
    (filters.episodeLength && filters.episodeLength !== 'ALL' ? 1 : 0);

  const matchingThemeSuggestions = useMemo(() => {
    const q = themeSearch.trim().toLowerCase();
    if (!q) return [];
    const selected = new Set(filters.tags || []);
    const source =
      allTags.length > 0
        ? allTags.map((t) => t.name)
        : [...POPULAR_ANIME_THEMES];
    return source
      .filter((name) => !selected.has(name) && name.toLowerCase().includes(q))
      .slice(0, 12);
  }, [allTags, filters.tags, themeSearch]);

  const displayedThemeChips = useMemo(() => {
    const customSelected = (filters.tags || []).filter(
      (tag) => !(POPULAR_ANIME_THEMES as readonly string[]).includes(tag)
    );
    return [...customSelected, ...POPULAR_ANIME_THEMES];
  }, [filters.tags]);

  const spotlight =
    mode === 'discover' && !activeQuery && sort !== 'FILTER_RANDOM' && items.length > 0
      ? items[0]
      : null;
  const gridItems = spotlight ? items.slice(1) : items;

  return (
    <div className="space-y-5">
      {/* Portal Header & Search Bar */}
      <section className="border-b border-[#C5D5E5] dark:border-[#2A425C] pb-4 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-[20px] sm:text-2xl font-bold text-[#527EA8] dark:text-[#7CC4FA]">
            {mode === 'airing' ? 'Currently Airing Schedule' : 'Discover Anime Catalog'}
          </h1>
          <p className="mt-0.5 text-xs text-[#4D6C8C] dark:text-[#93ADC7]">
            {mode === 'airing'
              ? 'Live broadcast countdowns from AniList. Jump straight into aired episodes via AniEmbed.'
              : 'Browse trending, popular, and top-rated anime or search the full AniList catalog.'}
          </p>
        </div>

        <form
          onSubmit={handleSearchSubmit}
          className="flex items-center gap-1.5 bg-[#D6EBAD] dark:bg-[#1E2E14] border border-[#79AC30] dark:border-[#5D8C22] p-1 rounded-xs"
        >
          <div className="relative w-56 sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#5E768E] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search title, AniList or MAL URL..."
              aria-label="Search AniList catalog"
              className="w-full pl-8 pr-7 py-1.5 text-xs bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] placeholder:text-[#6E849C] focus:outline-none"
            />
            {searchInput && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#5E768E] hover:text-[#111]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            className="px-3.5 py-1.5 text-xs font-bold text-[#1D3B06] dark:text-[#ECFCCB] bg-[linear-gradient(180deg,#FAFFF0_0%,#CAE497_100%)] dark:bg-[linear-gradient(180deg,#4D7C1C_0%,#345811_100%)] border border-[#6E9E2A] dark:border-[#6FA32F] rounded-xs hover:brightness-105 whitespace-nowrap shrink-0"
          >
            Search
          </button>
        </form>
      </section>

      {/* Channel Folder Tabs */}
      {mode === 'discover' && !activeQuery && (
        <div className="border-b border-[#B7C8DA] dark:border-[#2E4866] bg-[#F7FAFD] dark:bg-[#131E2C] px-2 pt-2 flex flex-wrap items-end gap-1">
          {SORT_OPTIONS.map((opt) => {
            const active = sort === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSort(opt.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold border-t border-x rounded-t-xs transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-[#0F1722] border-[#8EA8C3] dark:border-[#3A5A7D] text-[#111111] dark:text-white -mb-[1px] pb-[7px]'
                    : 'bg-[linear-gradient(180deg,#FFFFFF_0%,#E6EEF6_100%)] dark:bg-[linear-gradient(180deg,#223247_0%,#182433_100%)] border-[#B8C9DA] dark:border-[#2B435F] text-[#355A82] dark:text-[#93ADC7]'
                }`}
              >
                {opt.id === 'FILTER_RANDOM' && <SlidersHorizontal className="w-3 h-3" />}
                {opt.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Filter & Random Finder Panel */}
      {mode === 'discover' && !activeQuery && sort === 'FILTER_RANDOM' && (
        <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
          <div className="bg-[linear-gradient(180deg,#89A1B8_0%,#6A8299_100%)] dark:bg-[linear-gradient(180deg,#263950_0%,#1B293B_100%)] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-white border-b border-[#7B94AD] dark:border-[#2E4866]">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#FFE27D]" />
              <h2 className="text-xs sm:text-sm font-bold">
                Filter by Genre, Theme &amp; Parameters
              </h2>
              {activeFilterCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-[#1E3A56] text-[#FFE27D] rounded-xs tabular-nums">
                  {activeFilterCount} active
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#5B7C9E] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#E6EEF6] rounded-xs hover:brightness-105 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleFindRandom()}
                disabled={randomLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] text-[#2F1D00] dark:text-[#1C0F00] rounded-xs hover:brightness-105 disabled:opacity-60 whitespace-nowrap shadow-xs"
              >
                <Shuffle className={`w-3.5 h-3.5 ${randomLoading ? 'animate-spin' : ''}`} />
                {randomLoading ? 'Rolling...' : 'Find Random Anime'}
              </button>
            </div>
          </div>

          <div className="p-3.5 space-y-3.5">
            {/* Genres */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#355A82] dark:text-[#93ADC7]">
                  Genres
                </span>
                {(filters.genres?.length || 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => updateFilterParam('genres', [])}
                    className="text-[11px] font-bold text-[#004C99] dark:text-[#7CC4FA] underline"
                  >
                    Clear genres
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ANILIST_GENRES.map((genre) => {
                  const selected = filters.genres?.includes(genre) ?? false;
                  return (
                    <button
                      key={genre}
                      type="button"
                      onClick={() => toggleFilterItem('genres', genre)}
                      className={`px-2 py-1 text-[11px] font-bold border rounded-xs transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border-[#B5720C] text-[#2F1D00] dark:text-[#1C0F00]'
                          : 'bg-[#F4F8FC] dark:bg-[#131E2C] border-[#B8C9DA] dark:border-[#2E4866] text-[#1E3A56] dark:text-[#C7DAEE] hover:border-[#4982B8]'
                      }`}
                    >
                      {genre}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Themes & Demographics */}
            <div className="pt-2.5 border-t border-[#DCE5EE] dark:border-[#213347]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#355A82] dark:text-[#93ADC7]">
                  Themes &amp; Tags
                </span>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <input
                      type="text"
                      value={themeSearch}
                      onChange={(e) => setThemeSearch(e.target.value)}
                      placeholder="Add any theme (e.g. Time Loop)..."
                      aria-label="Search all AniList themes and tags"
                      className="w-52 px-2 py-1 text-[11px] bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] placeholder:text-[#6E849C] focus:outline-none"
                    />
                    {matchingThemeSuggestions.length > 0 && (
                      <div className="absolute right-0 mt-1 w-56 max-h-48 overflow-y-auto bg-white dark:bg-[#0F1722] border border-[#6D9BC7] dark:border-[#345982] shadow-lg z-30">
                        {matchingThemeSuggestions.map((tagName) => (
                          <button
                            key={tagName}
                            type="button"
                            onClick={() => {
                              toggleFilterItem('tags', tagName);
                              setThemeSearch('');
                            }}
                            className="w-full text-left px-2.5 py-1.5 text-[11px] font-bold text-[#004C99] dark:text-[#7CC4FA] hover:bg-[#EDF4FB] dark:hover:bg-[#19283B] border-b border-[#E6EEF6] dark:border-[#1E3147] last:border-b-0"
                          >
                            + {tagName}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {(filters.tags?.length || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => updateFilterParam('tags', [])}
                      className="text-[11px] font-bold text-[#004C99] dark:text-[#7CC4FA] underline"
                    >
                      Clear themes
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {displayedThemeChips.map((theme) => {
                  const selected = filters.tags?.includes(theme) ?? false;
                  return (
                    <button
                      key={theme}
                      type="button"
                      onClick={() => toggleFilterItem('tags', theme)}
                      className={`px-2 py-1 text-[11px] font-bold border rounded-xs transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-[#D6EBAD] dark:bg-[#1E2E14] border-[#6E9E2A] dark:border-[#6FA32F] text-[#1D3B06] dark:text-[#ECFCCB]'
                          : 'bg-[#F4F8FC] dark:bg-[#131E2C] border-[#B8C9DA] dark:border-[#2E4866] text-[#1E3A56] dark:text-[#C7DAEE] hover:border-[#4982B8]'
                      }`}
                    >
                      {theme}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Parameters Row */}
            <div className="pt-2.5 border-t border-[#DCE5EE] dark:border-[#213347] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div>
                <label
                  htmlFor="filter-format"
                  className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1"
                >
                  Format
                </label>
                <select
                  id="filter-format"
                  value={filters.formats?.[0] || 'ALL'}
                  onChange={(e) =>
                    updateFilterParam(
                      'formats',
                      e.target.value === 'ALL' ? [] : [e.target.value]
                    )
                  }
                  className="w-full px-2 py-1.5 text-xs bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
                >
                  <option value="ALL">All Formats</option>
                  <option value="TV">TV Series</option>
                  <option value="MOVIE">Movie</option>
                  <option value="OVA">OVA</option>
                  <option value="ONA">ONA</option>
                  <option value="SPECIAL">Special</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="filter-status"
                  className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1"
                >
                  Status
                </label>
                <select
                  id="filter-status"
                  value={filters.status || 'RELEASED'}
                  onChange={(e) =>
                    updateFilterParam(
                      'status',
                      e.target.value as AnimeFilterParams['status']
                    )
                  }
                  className="w-full px-2 py-1.5 text-xs bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
                >
                  <option value="RELEASED">Released Only</option>
                  <option value="FINISHED">Finished Airing</option>
                  <option value="RELEASING">Currently Airing</option>
                  <option value="ALL">All (incl. Upcoming)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="filter-score"
                  className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1"
                >
                  Min Score
                </label>
                <select
                  id="filter-score"
                  value={String(filters.minScore || 0)}
                  onChange={(e) => updateFilterParam('minScore', Number(e.target.value))}
                  className="w-full px-2 py-1.5 text-xs bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
                >
                  <option value="0">Any Score</option>
                  <option value="60">60%+</option>
                  <option value="70">70%+</option>
                  <option value="75">75%+</option>
                  <option value="80">80%+</option>
                  <option value="85">85%+</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="filter-era"
                  className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1"
                >
                  Era
                </label>
                <select
                  id="filter-era"
                  value={filters.era || 'ALL'}
                  onChange={(e) =>
                    updateFilterParam('era', e.target.value as AnimeFilterParams['era'])
                  }
                  className="w-full px-2 py-1.5 text-xs bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
                >
                  <option value="ALL">Any Era</option>
                  <option value="2020s">2020s</option>
                  <option value="2010s">2010s</option>
                  <option value="2000s">2000s</option>
                  <option value="CLASSIC">90s &amp; Earlier</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="filter-length"
                  className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1"
                >
                  Episode Length
                </label>
                <select
                  id="filter-length"
                  value={filters.episodeLength || 'ALL'}
                  onChange={(e) =>
                    updateFilterParam(
                      'episodeLength',
                      e.target.value as AnimeFilterParams['episodeLength']
                    )
                  }
                  className="w-full px-2 py-1.5 text-xs bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
                >
                  <option value="ALL">Any Length</option>
                  <option value="SHORT">Short (1–13 eps)</option>
                  <option value="STANDARD">Standard (14–26 eps)</option>
                  <option value="LONG">Long (27+ eps)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="filter-sort"
                  className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1"
                >
                  Sort By
                </label>
                <select
                  id="filter-sort"
                  value={filters.sort || 'POPULARITY_DESC'}
                  onChange={(e) =>
                    updateFilterParam('sort', e.target.value as AnimeFilterParams['sort'])
                  }
                  className="w-full px-2 py-1.5 text-xs bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
                >
                  <option value="POPULARITY_DESC">Most Popular</option>
                  <option value="SCORE_DESC">Highest Rated</option>
                  <option value="TRENDING_DESC">Trending</option>
                  <option value="START_DATE_DESC">Newest First</option>
                  <option value="FAVOURITES_DESC">Most Favorited</option>
                </select>
              </div>
            </div>
          </div>

          {/* Random Pick Spotlight */}
          {randomEmpty && (
            <div className="border-t border-[#C5D5E5] dark:border-[#2A425C] bg-[#FEF2F2] dark:bg-rose-950/30 px-4 py-3 flex items-center justify-between gap-3">
              <p className="text-xs text-[#991B1B] dark:text-rose-300 font-bold">
                No anime matched all of those parameters. Try loosening a genre, theme, or score filter.
              </p>
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-xs font-bold text-[#991B1B] dark:text-rose-300 underline whitespace-nowrap"
              >
                Reset Filters
              </button>
            </div>
          )}

          {randomPick && (
            <div className="border-t-2 border-[#D99B26] dark:border-amber-500/60 bg-[#FFFDF2] dark:bg-[#171A12]">
              <div className="bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#92400E_0%,#78350F_100%)] px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#D99B26] dark:border-amber-700">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#2F1D00] dark:text-[#FEF3C7]">
                  <Shuffle className="w-3.5 h-3.5" />
                  Random Match for Your Parameters
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleFindRandom()}
                    disabled={randomLoading}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-bold bg-white/90 dark:bg-[#1C1917] border border-[#B5720C] text-[#2F1D00] dark:text-[#FDE68A] rounded-xs hover:brightness-105"
                  >
                    <Shuffle className={`w-3 h-3 ${randomLoading ? 'animate-spin' : ''}`} />
                    Roll Another
                  </button>
                  <button
                    type="button"
                    onClick={() => setRandomPick(null)}
                    aria-label="Close random pick"
                    className="text-[11px] font-bold text-[#2F1D00] dark:text-[#FDE68A] underline"
                  >
                    Dismiss
                  </button>
                </div>
              </div>

              <div className="p-3.5 flex flex-col sm:flex-row items-start gap-4">
                <button
                  type="button"
                  onClick={() =>
                    onWatchMedia(
                      randomPick,
                      resolveTargetEpisode(randomPick, entryMap.get(randomPick.id))
                    )
                  }
                  className="p-0.5 bg-white dark:bg-[#090E14] border border-[#B5720C]/60 shrink-0"
                >
                  <AnimePoster
                    src={randomPick.coverImage.extraLarge || randomPick.coverImage.large || ''}
                    alt={getDisplayTitle(randomPick)}
                    className="w-24 h-36"
                  />
                </button>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <h3 className="text-base font-bold text-[#004C99] dark:text-[#7CC4FA]">
                    {getDisplayTitle(randomPick)}
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#4C5F73] dark:text-[#93ADC7]">
                    <span>{randomPick.format || 'TV'}</span>
                    {randomPick.seasonYear && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{randomPick.seasonYear}</span>
                      </>
                    )}
                    {randomPick.episodes && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{randomPick.episodes} eps</span>
                      </>
                    )}
                    {randomPick.averageScore && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums font-bold text-[#B45309] dark:text-amber-400">
                          {randomPick.averageScore}% score
                        </span>
                      </>
                    )}
                  </div>
                  {randomPick.genres.length > 0 && (
                    <p className="text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7]">
                      {randomPick.genres.slice(0, 6).join(' · ')}
                    </p>
                  )}
                  {randomPick.description && (
                    <p className="text-xs text-[#24374A] dark:text-[#C7DAEE] line-clamp-2 leading-relaxed">
                      {stripHtmlTags(randomPick.description)}
                    </p>
                  )}

                  <div className="pt-1 flex flex-wrap items-center gap-2">
                    {(() => {
                      const tracked = entryMap.get(randomPick.id);
                      const nextEp = resolveTargetEpisode(randomPick, tracked);
                      return (
                        <>
                          <button
                            type="button"
                            onClick={() => onWatchMedia(randomPick, nextEp)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] border border-[#B5720C] text-[#2F1D00] rounded-xs hover:brightness-105"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            Watch Ep {nextEp}
                          </button>
                          {tracked ? (
                            <button
                              type="button"
                              onClick={() => onEditEntry(tracked)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-[#EEF7F0] dark:bg-[#11241B] text-[#14532D] dark:text-emerald-300 border border-[#6EB884] dark:border-[#2F754B] rounded-xs tabular-nums"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Tracked (Ep {tracked.currentEpisode})
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleTrack(randomPick)}
                              disabled={trackingId === randomPick.id}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs hover:brightness-105"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add to Watchlist
                            </button>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Active Search Back Bar */}
      {activeQuery && (
        <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9EB6CE] dark:border-[#2E4866] px-3 py-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={handleClearSearch}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#E6EEF6] rounded-xs hover:brightness-105 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to {mode === 'airing' ? 'Airing Schedule' : 'Discover'}
            </button>
            <span className="text-xs text-[#355A82] dark:text-[#93ADC7] truncate">
              Results for <strong className="text-[#111111] dark:text-white">&ldquo;{activeQuery}&rdquo;</strong>
            </span>
          </div>
        </div>
      )}

      {/* Airing Day-of-Release Folder Tabs */}
      {mode === 'airing' && !activeQuery && !loading && (
        <div className="border-b border-[#B7C8DA] dark:border-[#2E4866] bg-[#F7FAFD] dark:bg-[#131E2C] px-2 pt-2 flex flex-wrap items-end gap-1">
          <button
            type="button"
            onClick={() => setSelectedDay('all')}
            className={`px-3 py-1.5 text-xs font-bold border-t border-x rounded-t-xs transition-colors whitespace-nowrap ${
              selectedDay === 'all'
                ? 'bg-white dark:bg-[#0F1722] border-[#8EA8C3] dark:border-[#3A5A7D] text-[#111111] dark:text-white -mb-[1px] pb-[7px]'
                : 'bg-[linear-gradient(180deg,#FFFFFF_0%,#E6EEF6_100%)] dark:bg-[linear-gradient(180deg,#223247_0%,#182433_100%)] border-[#B8C9DA] dark:border-[#2B435F] text-[#355A82] dark:text-[#93ADC7]'
            }`}
          >
            All Days ({items.length})
          </button>
          {airingSchedule.map((group) => {
            const active = selectedDay === group.dayIdx;
            return (
              <button
                key={group.dayIdx}
                type="button"
                onClick={() => setSelectedDay(group.dayIdx)}
                className={`px-3 py-1.5 text-xs font-bold border-t border-x rounded-t-xs transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-[#0F1722] border-[#8EA8C3] dark:border-[#3A5A7D] text-[#111111] dark:text-white -mb-[1px] pb-[7px]'
                    : 'bg-[linear-gradient(180deg,#FFFFFF_0%,#E6EEF6_100%)] dark:bg-[linear-gradient(180deg,#223247_0%,#182433_100%)] border-[#B8C9DA] dark:border-[#2B435F] text-[#355A82] dark:text-[#93ADC7]'
                }`}
              >
                {group.tabLabel} ({group.items.length})
              </button>
            );
          })}
        </div>
      )}

      {/* Spotlight Hero Banner */}
      {spotlight && !loading && (
        <section className="relative overflow-hidden border border-[#8FA8C2] dark:border-[#34506E] bg-[#132235] min-h-[240px] flex items-end">
          <img
            src={spotlight.bannerImage || FALLBACK_HERO_BACKDROP}
            alt={getDisplayTitle(spotlight)}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-60"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#09121E] via-[#09121E]/75 to-black/25" />

          <div className="relative z-10 w-full p-5 sm:p-6 flex flex-col md:flex-row md:items-end justify-between gap-5">
            <div className="max-w-2xl space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#FFE27D] font-bold">
                <span>
                  {'latestEpisode' in spotlight
                    ? `New Episode ${spotlight.latestEpisode}`
                    : mode === 'airing'
                    ? 'Top Airing'
                    : 'Featured Pick'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-slate-200">{spotlight.format || 'TV'}</span>
                {spotlight.seasonYear && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-200 tabular-nums">{spotlight.seasonYear}</span>
                  </>
                )}
                {spotlight.averageScore && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-200 tabular-nums">
                      {spotlight.averageScore}% score
                    </span>
                  </>
                )}
                {spotlight.nextAiringEpisode && spotlight.nextAiringEpisode.airingAt > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-300 tabular-nums">
                      Ep {spotlight.nextAiringEpisode.episode} in{' '}
                      {formatAiringCountdown(spotlight.nextAiringEpisode.airingAt)}
                    </span>
                  </>
                )}
              </div>

              <h2 className="text-2xl font-bold text-white drop-shadow-xs">
                {getDisplayTitle(spotlight)}
              </h2>

              <p className="text-xs text-slate-200 line-clamp-2 leading-relaxed">
                {stripHtmlTags(spotlight.description) ||
                  'Stream episodes directly through AniEmbed and keep your personal log up to date.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(() => {
                const tracked = entryMap.get(spotlight.id);
                const targetEp = resolveTargetEpisode(spotlight, tracked);
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => onWatchMedia(spotlight, targetEp)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] border border-[#B5720C] text-[#2F1D00] rounded-xs hover:brightness-105 whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Watch Ep {targetEp}
                    </button>
                    {tracked ? (
                      <button
                        type="button"
                        onClick={() => onEditEntry(tracked)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] border border-[#8CA2B8] text-[#1E3A56] rounded-xs hover:brightness-105 whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        Tracked (Ep {tracked.currentEpisode})
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleTrack(spotlight)}
                        disabled={trackingId === spotlight.id}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] border border-[#8CA2B8] text-[#1E3A56] rounded-xs hover:brightness-105 whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add to Watchlist
                      </button>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </section>
      )}

      {/* Error State */}
      {error && (
        <div className="bg-[#FEF2F2] dark:bg-rose-950/40 border border-[#FCA5A5] dark:border-rose-700/60 p-4 text-xs text-[#991B1B] dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Loading Skeleton Grid */}
      {loading ? (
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
          <h3 className="text-base font-bold text-[#1E4770] dark:text-[#E6EEF6]">No anime found</h3>
          <p className="text-xs text-[#4C5F73] dark:text-[#93ADC7]">
            Try a different title, Romaji spelling, or paste an AniList or MyAnimeList URL.
          </p>
          {activeQuery && (
            <button
              type="button"
              onClick={handleClearSearch}
              className="px-4 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs"
            >
              Reset search
            </button>
          )}
        </div>
      ) : mode === 'airing' && !activeQuery ? (
        /* Compact Day-by-Day Airing Schedule Grid */
        <div className="space-y-3.5">
          {visibleAiringGroups.map((group) => (
            <section
              key={group.dayIdx}
              className="border border-[#9AB0C6] dark:border-[#2E4866]"
            >
              <div className="bg-[linear-gradient(180deg,#89A1B8_0%,#6A8299_100%)] dark:bg-[linear-gradient(180deg,#263950_0%,#1B293B_100%)] px-3.5 py-1.5 flex items-center justify-between text-white border-b border-[#7B94AD] dark:border-[#2E4866]">
                <h2 className="text-xs sm:text-sm font-bold">{group.label}</h2>
                <span className="text-[11px] text-[#DCE7F2] dark:text-[#93ADC7] tabular-nums">
                  {group.items.length} {group.items.length === 1 ? 'release' : 'releases'}
                </span>
              </div>

              {group.items.length === 0 ? (
                <div className="p-4 text-xs text-[#4C5F73] dark:text-[#93ADC7] bg-white dark:bg-[#0F1722]">
                  No scheduled releases found for this day.
                </div>
              ) : (
                <div className="p-2.5 bg-white dark:bg-[#0F1722] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {group.items.map((media) => {
                    const title = getDisplayTitle(media);
                    const tracked = entryMap.get(media.id);
                    const nextEp = resolveTargetEpisode(media, tracked);
                    const airingAt = media.nextAiringEpisode?.airingAt || 0;
                    const timeText = airingAt
                      ? new Intl.DateTimeFormat('en-US', {
                          hour: 'numeric',
                          minute: '2-digit',
                        }).format(new Date(airingAt * 1000))
                      : '';

                    return (
                      <div
                        key={media.id}
                        className="bg-[#F6FAFE] dark:bg-[#131E2C] border border-[#B8C9DA] dark:border-[#2B435F] p-2 flex items-center gap-2.5 hover:border-[#4982B8] dark:hover:border-[#5D9AD4] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => onWatchMedia(media, nextEp)}
                          className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0"
                        >
                          <AnimePoster
                            src={media.coverImage.large || media.coverImage.extraLarge || ''}
                            alt={title}
                            className="w-10 h-14"
                          />
                        </button>

                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => onWatchMedia(media, nextEp)}
                            className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline truncate block w-full text-left"
                          >
                            {title}
                          </button>

                          <div className="mt-0.5 text-[11px] text-[#4C5F73] dark:text-[#93ADC7] flex flex-wrap items-center gap-x-1.5">
                            {media.nextAiringEpisode && (
                              <span className="font-bold text-[#1F6B2E] dark:text-emerald-400 tabular-nums">
                                Ep {media.nextAiringEpisode.episode}
                              </span>
                            )}
                            {timeText && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">{timeText}</span>
                              </>
                            )}
                            {airingAt > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums text-[#B45309] dark:text-amber-400 font-bold">
                                  in {formatAiringCountdown(airingAt)}
                                </span>
                              </>
                            )}
                          </div>

                          <div className="mt-1.5 flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onWatchMedia(media, nextEp)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] text-[#2F1D00] dark:text-[#1C0F00] rounded-xs hover:brightness-105 whitespace-nowrap"
                            >
                              <Play className="w-2.5 h-2.5 fill-current" />
                              Watch Ep {nextEp}
                            </button>
                            {tracked ? (
                              <button
                                type="button"
                                onClick={() => onEditEntry(tracked)}
                                className="px-2 py-0.5 text-[11px] font-bold bg-[#EEF7F0] dark:bg-[#11241B] text-[#14532D] dark:text-emerald-300 border border-[#6EB884] dark:border-[#2F754B] rounded-xs whitespace-nowrap tabular-nums"
                              >
                                Ep {tracked.currentEpisode}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleTrack(media)}
                                disabled={trackingId === media.id}
                                className="px-2 py-0.5 text-[11px] font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] text-[#1E3A56] dark:text-[#D8E6F5] border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs whitespace-nowrap"
                              >
                                {trackingId === media.id ? '...' : '+ Track'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </div>
      ) : (
        /* Portal Catalog Grid */
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
          {gridItems.map((media) => {
            const title = getDisplayTitle(media);
            const tracked = entryMap.get(media.id);
            const nextEp = resolveTargetEpisode(media, tracked);

            return (
              <article
                key={media.id}
                className="bg-white dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] flex flex-col hover:border-[#4982B8] dark:hover:border-[#5D9AD4] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onWatchMedia(media, nextEp)}
                  className="group relative aspect-[3/4] w-full overflow-hidden text-left border-b border-[#D7E1EC] dark:border-[#213347]"
                >
                  <AnimePoster
                    src={media.coverImage.extraLarge || media.coverImage.large || ''}
                    alt={title}
                    className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-2.5">
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[#FFE27D]">
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Stream Ep {nextEp}
                    </span>
                  </div>
                </button>

                <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                  <div>
                    <h3 className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] line-clamp-2 leading-snug">
                      {title}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#4C5F73] dark:text-[#93ADC7]">
                      <span>{media.format || 'TV'}</span>
                      {'latestEpisode' in media ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-bold tabular-nums text-[#1F6B2E] dark:text-emerald-400">
                            Ep {media.latestEpisode} live
                          </span>
                        </>
                      ) : media.episodes ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{media.episodes} eps</span>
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
                    {media.nextAiringEpisode && media.nextAiringEpisode.airingAt > 0 && (
                      <p className="mt-1 text-[11px] font-bold tabular-nums text-[#1F6B2E] dark:text-emerald-400">
                        Ep {media.nextAiringEpisode.episode} in{' '}
                        {formatAiringCountdown(media.nextAiringEpisode.airingAt)}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => onWatchMedia(media, nextEp)}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] text-[#2F1D00] dark:text-[#1C0F00] rounded-xs hover:brightness-105 whitespace-nowrap"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      Watch{nextEp > 1 ? ` ${nextEp}` : ''}
                    </button>
                    {tracked ? (
                      <button
                        type="button"
                        onClick={() => onEditEntry(tracked)}
                        title="Edit watchlist entry"
                        className="px-2 py-1 text-[11px] font-bold bg-[#EEF7F0] dark:bg-[#11241B] text-[#14532D] dark:text-emerald-300 border border-[#6EB884] dark:border-[#2F754B] rounded-xs whitespace-nowrap shrink-0 tabular-nums"
                      >
                        Ep {tracked.currentEpisode}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleTrack(media)}
                        disabled={trackingId === media.id}
                        title="Add to watchlist"
                        className="px-2 py-1 text-[11px] font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] text-[#1E3A56] dark:text-[#D8E6F5] border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs whitespace-nowrap shrink-0"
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

      {/* Filter Pagination */}
      {mode === 'discover' &&
        !activeQuery &&
        sort === 'FILTER_RANDOM' &&
        !loading &&
        (filterPage > 1 || filterHasNext) && (
          <div className="flex items-center justify-between border border-[#B8C9DA] dark:border-[#2E4866] bg-[#F4F8FC] dark:bg-[#131E2C] px-4 py-2 text-xs">
            <button
              type="button"
              onClick={() => setFilterPage((p) => Math.max(1, p - 1))}
              disabled={filterPage <= 1}
              className="inline-flex items-center gap-1 px-3 py-1 font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev Page
            </button>
            <span className="font-bold text-[#355A82] dark:text-[#93ADC7] tabular-nums">
              Page {filterPage}
            </span>
            <button
              type="button"
              onClick={() => setFilterPage((p) => p + 1)}
              disabled={!filterHasNext}
              className="inline-flex items-center gap-1 px-3 py-1 font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs disabled:opacity-40"
            >
              Next Page
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
    </div>
  );
}
