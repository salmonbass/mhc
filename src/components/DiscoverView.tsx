import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Play, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  type AniEmbedReleaseItem,
  type AniListTag,
  type AnimeFilterParams,
  type DiscoverSort,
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
import { BTN_GREEN, BTN_SILVER, folderTabCls, INPUT_CLS, PANEL_HEADER, TAB_BAR_CLS } from '../lib/ui';
import type { AniListMedia, WatchlistEntry } from '../types/anime';
import { AnimePoster } from './AnimePoster';
import { FilterRandomPanel } from './FilterRandomPanel';
import { MediaActions } from './MediaActions';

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

export function DiscoverView({ mode, entryMap, onWatchMedia, onTrackMedia, onEditEntry }: DiscoverViewProps) {
  const [sort, setSort] = useState<DiscoverTabId>('TRENDING_DESC');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [items, setItems] = useState<Array<AniListMedia | AniEmbedReleaseItem>>([]);
  const [selectedDay, setSelectedDay] = useState<number | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [trackingId, setTrackingId] = useState<number | null>(null);

  const [filters, setFilters] = useState<AnimeFilterParams>(DEFAULT_FILTERS);
  const [filterPage, setFilterPage] = useState(1);
  const [filterHasNext, setFilterHasNext] = useState(false);
  const [allTags, setAllTags] = useState<AniListTag[]>([]);
  const [randomPick, setRandomPick] = useState<AniListMedia | null>(null);
  const [randomLoading, setRandomLoading] = useState(false);
  const [randomEmpty, setRandomEmpty] = useState(false);

  useEffect(() => {
    if (mode !== 'discover' || sort !== 'FILTER_RANDOM' || allTags.length > 0) return;
    let cancelled = false;
    fetchAniListTags()
      .then((tags) => !cancelled && setAllTags(tags))
      .catch(() => {});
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
          if (parseAnimeReference(activeQuery)) {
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
          if (!cancelled) setFilterHasNext(res.hasNextPage);
        } else {
          results = await fetchDiscoverAnime(sort, 1, 24);
          setFilterHasNext(false);
        }
        if (!cancelled) setItems(results);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to reach catalog.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeQuery, filterPage, filters, mode, sort]);

  const handleTrack = async (media: AniListMedia) => {
    setTrackingId(media.id);
    try {
      await onTrackMedia(media);
    } finally {
      setTrackingId(null);
    }
  };

  const resolveTargetEpisode = useCallback((media: AniListMedia | AniEmbedReleaseItem, tracked?: WatchlistEntry): number => {
    if (tracked) {
      const maxAired = getMaxAiredEpisode(media);
      const next = Math.max(1, tracked.currentEpisode + 1);
      return maxAired > 0 ? Math.min(maxAired, next) : next;
    }
    return 'latestEpisode' in media && media.latestEpisode > 0 ? media.latestEpisode : 1;
  }, []);

  const airingSchedule = useMemo(() => {
    if (mode !== 'airing' || activeQuery) return [];
    const todayIdx = new Date().getDay();
    const buckets = new Map<number, AniListMedia[]>(Array.from({ length: 7 }, (_, i) => [(todayIdx + i) % 7, []]));
    for (const item of items) {
      const airingAt = item.nextAiringEpisode?.airingAt || 0;
      if (airingAt) buckets.get(new Date(airingAt * 1000).getDay())?.push(item);
    }
    const full = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const short = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return Array.from(buckets.entries()).map(([dayIdx, list], offset) => ({
      dayIdx,
      label: offset === 0 ? `Today (${full[dayIdx]})` : offset === 1 ? `Tomorrow (${full[dayIdx]})` : full[dayIdx],
      tabLabel: offset === 0 ? 'Today' : short[dayIdx],
      items: [...list].sort((a, b) => (a.nextAiringEpisode?.airingAt || 0) - (b.nextAiringEpisode?.airingAt || 0)),
    }));
  }, [activeQuery, items, mode]);

  const visibleAiringGroups = useMemo(
    () => (selectedDay === 'all' ? airingSchedule.filter((g) => g.items.length > 0) : airingSchedule.filter((g) => g.dayIdx === selectedDay)),
    [airingSchedule, selectedDay]
  );

  const toggleFilterItem = (key: 'genres' | 'tags', value: string) => {
    setFilterPage(1);
    setRandomEmpty(false);
    setFilters((prev) => {
      const cur = prev[key] || [];
      return { ...prev, [key]: cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value] };
    });
  };

  const updateFilterParam = <K extends keyof AnimeFilterParams>(key: K, value: AnimeFilterParams[K]) => {
    setFilterPage(1);
    setRandomEmpty(false);
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const activeFilterCount =
    (filters.genres?.length || 0) +
    (filters.tags?.length || 0) +
    (filters.formats?.length || 0) +
    (filters.status && filters.status !== 'RELEASED' ? 1 : 0) +
    (filters.minScore && filters.minScore > 0 ? 1 : 0) +
    (filters.era && filters.era !== 'ALL' ? 1 : 0) +
    (filters.episodeLength && filters.episodeLength !== 'ALL' ? 1 : 0);

  const spotlight = mode === 'discover' && !activeQuery && sort !== 'FILTER_RANDOM' && items.length > 0 ? items[0] : null;
  const gridItems = spotlight ? items.slice(1) : items;

  return (
    <div className="space-y-5">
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
          onSubmit={(e) => {
            e.preventDefault();
            setActiveQuery(searchInput.trim());
          }}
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
              className={`w-full pl-8 pr-7 py-1.5 text-xs ${INPUT_CLS}`}
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setActiveQuery('');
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

      {mode === 'discover' && !activeQuery && (
        <div className={TAB_BAR_CLS}>
          {SORT_OPTIONS.map((opt) => (
            <button key={opt.id} type="button" onClick={() => setSort(opt.id)} className={`inline-flex items-center gap-1.5 ${folderTabCls(sort === opt.id)}`}>
              {opt.id === 'FILTER_RANDOM' && <SlidersHorizontal className="w-3 h-3" />}
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {mode === 'discover' && !activeQuery && sort === 'FILTER_RANDOM' && (
        <FilterRandomPanel
          filters={filters}
          allTags={allTags}
          activeFilterCount={activeFilterCount}
          randomPick={randomPick}
          randomLoading={randomLoading}
          randomEmpty={randomEmpty}
          entryMap={entryMap}
          trackingId={trackingId}
          resolveTargetEpisode={resolveTargetEpisode}
          onToggleItem={toggleFilterItem}
          onUpdateParam={updateFilterParam}
          onReset={() => {
            setFilters(DEFAULT_FILTERS);
            setFilterPage(1);
            setRandomPick(null);
            setRandomEmpty(false);
          }}
          onFindRandom={async () => {
            setRandomLoading(true);
            setRandomEmpty(false);
            setError(null);
            try {
              const pick = await fetchRandomFilteredAnime(filters, randomPick?.id);
              setRandomPick(pick);
              setRandomEmpty(!pick);
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Could not fetch a random anime.');
            } finally {
              setRandomLoading(false);
            }
          }}
          onDismissRandom={() => setRandomPick(null)}
          onWatchMedia={onWatchMedia}
          onTrackMedia={handleTrack}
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
              Back to {mode === 'airing' ? 'Airing Schedule' : 'Discover'}
            </button>
            <span className="text-xs text-[#355A82] dark:text-[#93ADC7] truncate">
              Results for <strong className="text-[#111111] dark:text-white">&ldquo;{activeQuery}&rdquo;</strong>
            </span>
          </div>
        </div>
      )}

      {mode === 'airing' && !activeQuery && !loading && (
        <div className={TAB_BAR_CLS}>
          <button type="button" onClick={() => setSelectedDay('all')} className={folderTabCls(selectedDay === 'all')}>
            All Days ({items.length})
          </button>
          {airingSchedule.map((g) => (
            <button key={g.dayIdx} type="button" onClick={() => setSelectedDay(g.dayIdx)} className={folderTabCls(selectedDay === g.dayIdx)}>
              {g.tabLabel} ({g.items.length})
            </button>
          ))}
        </div>
      )}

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
                <span>{'latestEpisode' in spotlight ? `New Episode ${spotlight.latestEpisode}` : 'Featured Pick'}</span>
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
                    <span className="text-slate-200 tabular-nums">{spotlight.averageScore}% score</span>
                  </>
                )}
                {spotlight.nextAiringEpisode && spotlight.nextAiringEpisode.airingAt > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-300 tabular-nums">
                      Ep {spotlight.nextAiringEpisode.episode} in {formatAiringCountdown(spotlight.nextAiringEpisode.airingAt)}
                    </span>
                  </>
                )}
              </div>
              <h2 className="text-2xl font-bold text-white drop-shadow-xs">{getDisplayTitle(spotlight)}</h2>
              <p className="text-xs text-slate-200 line-clamp-2 leading-relaxed">
                {stripHtmlTags(spotlight.description) || 'Stream episodes directly through AniEmbed and keep your personal log up to date.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(() => {
                const tracked = entryMap.get(spotlight.id);
                const targetEp = resolveTargetEpisode(spotlight, tracked);
                return (
                  <MediaActions
                    media={spotlight}
                    tracked={tracked}
                    nextEp={targetEp}
                    tracking={trackingId === spotlight.id}
                    size="md"
                    onWatch={() => onWatchMedia(spotlight, targetEp)}
                    onTrack={() => void handleTrack(spotlight)}
                    onEdit={onEditEntry}
                  />
                );
              })()}
            </div>
          </div>
        </section>
      )}

      {error && (
        <div className="bg-[#FEF2F2] dark:bg-rose-950/40 border border-[#FCA5A5] dark:border-rose-700/60 p-4 text-xs text-[#991B1B] dark:text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div key={idx} className="bg-white dark:bg-[#131E2C] border border-[#C2D2E2] dark:border-[#2E4866] animate-pulse">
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
          <p className="text-xs text-[#4C5F73] dark:text-[#93ADC7]">Try a different title, Romaji spelling, or paste an AniList or MyAnimeList URL.</p>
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
      ) : mode === 'airing' && !activeQuery ? (
        <div className="space-y-3.5">
          {visibleAiringGroups.map((group) => (
            <section key={group.dayIdx} className="border border-[#9AB0C6] dark:border-[#2E4866]">
              <div className={`${PANEL_HEADER} px-3.5 py-1.5 flex items-center justify-between`}>
                <h2 className="text-xs sm:text-sm font-bold">{group.label}</h2>
                <span className="text-[11px] text-[#DCE7F2] dark:text-[#93ADC7] tabular-nums">
                  {group.items.length} {group.items.length === 1 ? 'release' : 'releases'}
                </span>
              </div>
              {group.items.length === 0 ? (
                <div className="p-4 text-xs text-[#4C5F73] dark:text-[#93ADC7] bg-white dark:bg-[#0F1722]">No scheduled releases found for this day.</div>
              ) : (
                <div className="p-2.5 bg-white dark:bg-[#0F1722] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {group.items.map((media) => {
                    const title = getDisplayTitle(media);
                    const tracked = entryMap.get(media.id);
                    const nextEp = resolveTargetEpisode(media, tracked);
                    const airingAt = media.nextAiringEpisode?.airingAt || 0;
                    const timeText = airingAt
                      ? new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(airingAt * 1000))
                      : '';
                    return (
                      <div
                        key={media.id}
                        className="bg-[#F6FAFE] dark:bg-[#131E2C] border border-[#B8C9DA] dark:border-[#2B435F] p-2 flex items-center gap-2.5 hover:border-[#4982B8] dark:hover:border-[#5D9AD4] transition-colors"
                      >
                        <button type="button" onClick={() => onWatchMedia(media, nextEp)} className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
                          <AnimePoster src={media.coverImage.large || media.coverImage.extraLarge || ''} alt={title} className="w-10 h-14" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <button type="button" onClick={() => onWatchMedia(media, nextEp)} className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline truncate block w-full text-left">
                            {title}
                          </button>
                          <div className="mt-0.5 text-[11px] text-[#4C5F73] dark:text-[#93ADC7] flex flex-wrap items-center gap-x-1.5">
                            {media.nextAiringEpisode && (
                              <span className="font-bold text-[#1F6B2E] dark:text-emerald-400 tabular-nums">Ep {media.nextAiringEpisode.episode}</span>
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
                                <span className="tabular-nums text-[#B45309] dark:text-amber-400 font-bold">in {formatAiringCountdown(airingAt)}</span>
                              </>
                            )}
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <MediaActions
                              media={media}
                              tracked={tracked}
                              nextEp={nextEp}
                              tracking={trackingId === media.id}
                              size="xs"
                              onWatch={() => onWatchMedia(media, nextEp)}
                              onTrack={() => void handleTrack(media)}
                              onEdit={onEditEntry}
                            />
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
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
          {gridItems.map((media) => {
            const title = getDisplayTitle(media);
            const tracked = entryMap.get(media.id);
            const nextEp = resolveTargetEpisode(media, tracked);
            return (
              <article key={media.id} className="bg-white dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] flex flex-col hover:border-[#4982B8] dark:hover:border-[#5D9AD4] transition-colors">
                <button type="button" onClick={() => onWatchMedia(media, nextEp)} className="group relative aspect-[3/4] w-full overflow-hidden text-left border-b border-[#D7E1EC] dark:border-[#213347]">
                  <AnimePoster src={media.coverImage.extraLarge || media.coverImage.large || ''} alt={title} className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]" />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-2.5">
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[#FFE27D]">
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Stream Ep {nextEp}
                    </span>
                  </div>
                </button>
                <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                  <div>
                    <h3 className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] line-clamp-2 leading-snug">{title}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#4C5F73] dark:text-[#93ADC7]">
                      <span>{media.format || 'TV'}</span>
                      {'latestEpisode' in media ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-bold tabular-nums text-[#1F6B2E] dark:text-emerald-400">Ep {media.latestEpisode} live</span>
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
                          <span className="tabular-nums font-bold text-[#B45309] dark:text-amber-400">{media.averageScore}%</span>
                        </>
                      ) : null}
                    </div>
                    {media.nextAiringEpisode && media.nextAiringEpisode.airingAt > 0 && (
                      <p className="mt-1 text-[11px] font-bold tabular-nums text-[#1F6B2E] dark:text-emerald-400">
                        Ep {media.nextAiringEpisode.episode} in {formatAiringCountdown(media.nextAiringEpisode.airingAt)}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 pt-1">
                    <MediaActions
                      media={media}
                      tracked={tracked}
                      nextEp={nextEp}
                      tracking={trackingId === media.id}
                      size="xs"
                      fillWatch
                      watchLabel={`Watch${nextEp > 1 ? ` ${nextEp}` : ''}`}
                      onWatch={() => onWatchMedia(media, nextEp)}
                      onTrack={() => void handleTrack(media)}
                      onEdit={onEditEntry}
                    />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {mode === 'discover' && !activeQuery && sort === 'FILTER_RANDOM' && !loading && (filterPage > 1 || filterHasNext) && (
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
    </div>
  );
}
