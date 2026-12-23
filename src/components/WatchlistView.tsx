import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { LayoutGrid, LayoutList, Link2, Play, Plus, RefreshCw, Rows3, Shuffle, SlidersHorizontal, Tv, X } from 'lucide-react';
import { formatAiringCountdown, parseAnimeReference } from '../lib/anilist';
import {
  formatTimestamp,
  getNextEpisodeForEntry,
  getSavedEpisodeSeconds,
  WATCH_STATUS_LABELS,
} from '../lib/storage';
import { getCatalogGridClass, useAppearanceSettings } from '../lib/appearance';
import { BTN_GOLD, BTN_GREEN, BTN_SILVER, INPUT_CLS, PANEL_HEADER, TAP_BTN, TAP_ICON_BTN } from '../lib/ui';
import type { WatchStatus, WatchlistEntry } from '../types/anime';
import { AnimePoster } from './AnimePoster';
import { LibraryStatsGrid, LibraryStatusTabs } from './shared/LibraryShared';
import { MediaDisplayStage } from './shared/MediaDisplayStage';

interface WatchlistViewProps {
  entries: WatchlistEntry[];
  loading: boolean;
  userName?: string;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  linkedMalUsername?: string;
  malConnected?: boolean;
  malSyncing?: boolean;
  onWatch: (entry: WatchlistEntry, episode: number) => void;
  onStepEpisode: (anilistId: number, nextEpisode: number) => Promise<void>;
  onEdit: (entry: WatchlistEntry) => void;
  onGoDiscover: () => void;
  onGoTheater: () => void;
  onQuickAddByRef: (input: string) => Promise<void>;
  onOpenMalSync: () => void;
  onSyncMalNow?: () => Promise<void>;
}

type FilterTab = 'all' | WatchStatus;
type SortOption = 'updated' | 'title' | 'rating' | 'progress';
type ListLayout = 'standard' | 'condensed' | 'boxes';

const FILTER_TABS: Array<{ id: FilterTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'watching', label: 'Watching' },
  { id: 'plan_to_watch', label: 'Plan to Watch' },
  { id: 'completed', label: 'Completed' },
  { id: 'on_hold', label: 'On Hold' },
  { id: 'dropped', label: 'Dropped' },
];

const TODAY_FORMATTER = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const TIME_FORMATTER = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });

const WatchlistRow = memo(function WatchlistRow({
  item,
  idx,
  condensed,
  showAltTitles,
  showProgressBars,
  showScoreBadges,
  showNotesAndShelves,
  onWatch,
  onStepEpisode,
  onEdit,
  onSelectCollection,
}: {
  item: WatchlistEntry;
  idx: number;
  condensed: boolean;
  showAltTitles: boolean;
  showProgressBars: boolean;
  showScoreBadges: boolean;
  showNotesAndShelves: boolean;
  onWatch: (entry: WatchlistEntry, ep: number) => void;
  onStepEpisode: (anilistId: number, nextEpisode: number) => Promise<void>;
  onEdit: (entry: WatchlistEntry) => void;
  onSelectCollection: (tag: string) => void;
}) {
  const nextEpisode = getNextEpisodeForEntry(item);
  const progressPct =
    item.totalEpisodes > 0 ? Math.min(100, Math.round((item.currentEpisode / item.totalEpisodes) * 100)) : item.currentEpisode > 0 ? 50 : 0;
  const airingLabel =
    item.nextAiringEpisode > 0 && item.nextAiringAt > 0
      ? `Ep ${item.nextAiringEpisode} in ${formatAiringCountdown(item.nextAiringAt)}`
      : null;
  const savedSec = getSavedEpisodeSeconds(item.anilistId, nextEpisode, item);
  const rowBg =
    idx % 2 === 0
      ? 'bg-white dark:bg-[#0F1722] mhc-stage-row'
      : 'bg-[#F6FAFE] dark:bg-[#121C2A] mhc-stage-row mhc-stage-row-alt';
  const stepBtnCls =
    'py-0.5 text-center font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#DCE5EF_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] disabled:opacity-35';

  return (
    <div
      title={condensed ? item.notes || undefined : undefined}
      className={`${
        condensed
          ? 'px-3 py-2 sm:py-1.5 flex flex-wrap md:flex-nowrap items-center justify-between gap-2.5'
          : 'px-3 sm:px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 md:gap-4'
      } hover:bg-[#EAF3FC] dark:hover:bg-[#19283B] transition-colors ${rowBg}`}
    >
      <div className={`flex ${condensed ? 'items-center gap-2.5' : 'items-start sm:items-center gap-3.5'} min-w-0 flex-1`}>
        <div className={`${condensed ? '' : 'p-0.5 '}border border-[#8FA8C2] dark:border-[#34506E] bg-white dark:bg-[#090E14] shrink-0`}>
          <AnimePoster src={item.coverImage} alt={item.title} className={condensed ? 'w-6 h-8' : 'w-11 h-15'} />
        </div>

        {condensed ? (
          <>
            <button
              type="button"
              onClick={() => onEdit(item)}
              className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline truncate text-left min-w-0"
            >
              {item.title}
            </button>
            <div className="hidden lg:flex items-center gap-1.5 text-[11px] text-[#5D738A] dark:text-[#8FA8C2] shrink-0 whitespace-nowrap">
              <span>{WATCH_STATUS_LABELS[item.watchStatus]}</span>
              <span aria-hidden="true">·</span>
              <span>{item.format || 'TV'}</span>
              {airingLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-bold text-[#1F6B2E] dark:text-emerald-400">{airingLabel}</span>
                </>
              )}
            </div>
          </>
        ) : (
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => onEdit(item)}
                className="text-sm font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline truncate max-w-md text-left"
              >
                {item.title}
              </button>
              {showAltTitles && item.titleRomaji && item.titleRomaji !== item.title && (
                <span className="text-[11px] text-[#5D738A] dark:text-[#829BB5] truncate max-w-xs hidden sm:inline">
                  {item.titleRomaji}
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#42586E] dark:text-[#9FB6CE]">
              <span className="font-bold text-[#1E4770] dark:text-[#D5E6F7]">{WATCH_STATUS_LABELS[item.watchStatus]}</span>
              <span aria-hidden="true">·</span>
              <span>{item.format || 'TV'}</span>
              <span aria-hidden="true">·</span>
              <span className="uppercase">{item.preferredLang}</span>
              {item.malId ? (
                <>
                  <span aria-hidden="true">·</span>
                  <a href={`https://myanimelist.net/anime/${item.malId}`} target="_blank" rel="noopener noreferrer" className="text-[#004C99] dark:text-[#7CC4FA] underline">
                    MAL
                  </a>
                </>
              ) : null}
              {airingLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-bold text-[#1F6B2E] dark:text-emerald-400">{airingLabel}</span>
                </>
              )}
              {savedSec >= 5 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-bold tabular-nums text-[#B45309] dark:text-amber-400">
                    Ep {nextEpisode} at {formatTimestamp(savedSec)}
                  </span>
                </>
              )}
            </div>
            {showNotesAndShelves && (item.notes || (item.collections && item.collections.length > 0)) && (
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {item.collections?.map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() => onSelectCollection(col)}
                    className="px-1.5 py-0.5 text-[10px] font-bold bg-[#EEF4FA] dark:bg-[#19283B] border border-[#B8C9DA] dark:border-[#34506E] text-[#1E4770] dark:text-[#7CC4FA] rounded-xs hover:border-[#4982B8]"
                  >
                    {col}
                  </button>
                ))}
                {item.notes && <span className="text-[11px] text-[#556B82] dark:text-[#8FA8C2] line-clamp-1">{item.notes}</span>}
              </div>
            )}
          </div>
        )}
      </div>

      <div
        className={`flex flex-wrap sm:flex-nowrap items-center ${
          condensed
            ? 'justify-end gap-2 ml-auto'
            : 'justify-between sm:justify-end gap-2 sm:gap-2.5 w-full md:w-auto pt-2.5 md:pt-0 border-t md:border-t-0 border-[#E2ECF5] dark:border-[#1E3147]'
        } shrink-0`}
      >
        {!condensed && showProgressBars && (
          <div className="w-20 hidden xl:block bg-white dark:bg-[#090E14] border border-[#9FB4C9] dark:border-[#34506E] h-2.5 p-[1px] shrink-0">
            <div
              className="h-full bg-[linear-gradient(180deg,#8EC5FC_0%,#4A89DC_100%)] dark:bg-[linear-gradient(180deg,#60A5FA_0%,#2563EB_100%)]"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}

        <div className="flex items-center bg-white dark:bg-[#090E14] border border-[#8CA2B8] dark:border-[#3A5778] shrink-0">
          <button
            type="button"
            onClick={() => void onStepEpisode(item.anilistId, Math.max(0, item.currentEpisode - 1))}
            disabled={item.currentEpisode <= 0}
            aria-label={`Decrease episode for ${item.title}`}
            className={`min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:w-6 ${condensed ? 'text-xs sm:text-[11px]' : 'sm:py-1 text-xs'} ${stepBtnCls} border-r border-[#B2C3D4] dark:border-[#3A5778] text-[#24374A] dark:text-[#E6EEF6]`}
          >
            -
          </button>
          <span
            className={`${
              condensed ? 'px-2 sm:px-1 sm:w-[88px] text-[11px]' : 'px-2 sm:px-1 sm:w-[98px] text-xs'
            } text-center font-bold tabular-nums text-[#1A2430] dark:text-[#E6EEF6] whitespace-nowrap`}
          >
            Ep {item.currentEpisode}
            {item.totalEpisodes > 0 ? (condensed ? `/${item.totalEpisodes}` : ` / ${item.totalEpisodes}`) : ''}
          </span>
          <button
            type="button"
            onClick={() => void onStepEpisode(item.anilistId, item.currentEpisode + 1)}
            disabled={item.totalEpisodes > 0 && item.currentEpisode >= item.totalEpisodes}
            aria-label={`Increment episode for ${item.title}`}
            className={`min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:w-7 ${condensed ? 'text-xs sm:text-[11px]' : 'sm:py-1 text-xs'} ${stepBtnCls} border-l border-[#B2C3D4] dark:border-[#3A5778] text-[#004C99] dark:text-[#7CC4FA]`}
          >
            +1
          </button>
        </div>

        {showScoreBadges && (
          <button
            type="button"
            onClick={() => onEdit(item)}
            title={item.rating > 0 ? `Score ${item.rating}/10 — click to edit` : 'Click to set score'}
            aria-label={item.rating > 0 ? `Score ${item.rating} out of 10 for ${item.title}` : `No score set for ${item.title}, click to edit`}
            className={`${TAP_BTN} ${
              condensed ? 'px-2.5 sm:px-2 sm:w-[88px] py-1 sm:py-0.5' : 'px-2.5 sm:w-[102px] py-1'
            } inline-flex items-center sm:items-baseline justify-between gap-2 bg-[#F4F8FC] dark:bg-[#090E14] border border-[#9FB4C9] dark:border-[#34506E] hover:border-[#4A89DC] dark:hover:border-[#7CC4FA] transition-colors whitespace-nowrap shrink-0`}
          >
            <span className={`${condensed ? 'text-[11px]' : 'text-[13px]'} font-bold text-[#4D6C8C] dark:text-[#8FA8C2]`}>Score</span>
            {item.rating > 0 ? (
              <span className={`${condensed ? 'text-[13px]' : 'text-[15px]'} font-extrabold tabular-nums leading-none text-[#B45309] dark:text-amber-400`}>
                {item.rating}
                <span className={`${condensed ? 'text-[11px]' : 'text-[13px]'} font-bold text-[#7A6448] dark:text-amber-500/80`}>/10</span>
              </span>
            ) : (
              <span className={`${condensed ? 'text-[13px]' : 'text-[15px]'} font-bold tabular-nums leading-none text-[#7E92A6] dark:text-[#637C96]`}>
                —<span className={`${condensed ? 'text-[11px]' : 'text-[13px]'} font-semibold opacity-80`}>/10</span>
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => onWatch(item, nextEpisode)}
          className={`${TAP_BTN} ${
            condensed ? 'px-3 sm:px-1.5 sm:w-[96px] py-1 sm:py-0.5 text-[11px]' : 'flex-1 sm:flex-none sm:w-[106px] px-3 sm:px-2 py-1.5 text-xs shadow-xs'
          } text-center font-bold tabular-nums ${BTN_GOLD} whitespace-nowrap shrink-0`}
        >
          Watch Ep {nextEpisode}
        </button>
        <button
          type="button"
          onClick={() => onEdit(item)}
          aria-label={`Edit ${item.title}`}
          className={`${TAP_BTN} ${
            condensed ? 'px-3 sm:px-1.5 sm:w-[58px] py-1 sm:py-0.5 text-[11px]' : 'px-3 sm:px-2 sm:w-[64px] py-1.5 text-xs'
          } inline-flex items-center justify-center gap-1 font-bold ${BTN_SILVER} whitespace-nowrap shrink-0`}
        >
          <SlidersHorizontal className="w-3 h-3" />
          Edit
        </button>
      </div>
    </div>
  );
});

export function WatchlistView({
  entries,
  loading,
  userName,
  searchQuery,
  onSearchQueryChange,
  linkedMalUsername,
  malConnected,
  malSyncing,
  onWatch,
  onStepEpisode,
  onEdit,
  onGoDiscover,
  onGoTheater,
  onQuickAddByRef,
  onOpenMalSync,
  onSyncMalNow,
}: WatchlistViewProps) {
  const { settings: appearance, updateSettings } = useAppearanceSettings();
  const [filter, setFilter] = useState<FilterTab>('all');
  const [sortBy, setSortBy] = useState<SortOption>(() => appearance.defaultListSort);
  const [genreFilter, setGenreFilter] = useState('');
  const [collectionFilter, setCollectionFilter] = useState('');
  const [quickInput, setQuickInput] = useState('');
  const [quickAdding, setQuickAdding] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [rouletteOpen, setRouletteOpen] = useState(false);
  const [roulettePoolMode, setRoulettePoolMode] = useState<'plan_to_watch' | 'ptw_hold' | 'active'>('plan_to_watch');
  const [rouletteShelf, setRouletteShelf] = useState('');
  const [rouletteGenre, setRouletteGenre] = useState('');
  const [rouletteLength, setRouletteLength] = useState<'any' | 'short' | 'standard'>('any');
  const [pickedId, setPickedId] = useState<number | null>(null);
  const [layout, setLayout] = useState<ListLayout>(() => appearance.defaultWatchlistLayout);
  const [renderLimit, setRenderLimit] = useState(120);

  useEffect(() => {
    setLayout(appearance.defaultWatchlistLayout);
  }, [appearance.defaultWatchlistLayout]);

  useEffect(() => {
    setRenderLimit(120);
  }, [collectionFilter, filter, genreFilter, layout, searchQuery, sortBy]);

  const handleSelectLayout = (next: ListLayout) => {
    setLayout(next);
    updateSettings({ defaultWatchlistLayout: next });
  };

  const handleSelectCollection = useCallback((col: string) => {
    setCollectionFilter((cur) => (cur === col ? '' : col));
  }, []);

  const todayStr = useMemo(() => TODAY_FORMATTER.format(new Date()), []);
  const timeStr = useMemo(() => TIME_FORMATTER.format(new Date()), []);
  const greeting = useMemo(() => {
    const hr = new Date().getHours();
    return hr < 12 ? 'Good Morning' : hr < 17 ? 'Good Afternoon' : 'Good Evening';
  }, []);

  const { stats, countsByStatus, topGenres, collectionShelves } = useMemo(() => {
    let watching = 0;
    let completed = 0;
    let totalEpisodesWatched = 0;
    let ratedSum = 0;
    let ratedCount = 0;
    const counts: Record<FilterTab, number> = { all: entries.length, watching: 0, plan_to_watch: 0, completed: 0, on_hold: 0, dropped: 0 };
    const genreFreq = new Map<string, number>();
    const shelfFreq = new Map<string, number>();

    for (const item of entries) {
      counts[item.watchStatus] += 1;
      if (item.watchStatus === 'watching') watching += 1;
      if (item.watchStatus === 'completed') completed += 1;
      totalEpisodesWatched += item.currentEpisode;
      if (item.rating > 0) {
        ratedSum += item.rating;
        ratedCount += 1;
      }
      for (const g of item.genres) genreFreq.set(g, (genreFreq.get(g) || 0) + 1);
      for (const c of item.collections || []) shelfFreq.set(c, (shelfFreq.get(c) || 0) + 1);
    }

    return {
      stats: { watching, completed, totalEpisodesWatched, meanScore: ratedCount > 0 ? (ratedSum / ratedCount).toFixed(1) : '—' },
      countsByStatus: counts,
      topGenres: Array.from(genreFreq.entries()).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([g]) => g),
      collectionShelves: Array.from(shelfFreq.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = entries.filter((item) => {
      if (filter !== 'all' && item.watchStatus !== filter) return false;
      if (genreFilter && !item.genres.includes(genreFilter)) return false;
      if (collectionFilter && !(item.collections || []).includes(collectionFilter)) return false;
      if (
        q &&
        !`${item.title} ${item.titleRomaji} ${item.genres.join(' ')} ${(item.collections || []).join(' ')} ${item.anilistId}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
    return list.sort((a, b) =>
      sortBy === 'title'
        ? a.title.localeCompare(b.title)
        : sortBy === 'rating'
        ? b.rating - a.rating || b.updatedAtMs - a.updatedAtMs
        : sortBy === 'progress'
        ? b.currentEpisode - a.currentEpisode
        : b.updatedAtMs - a.updatedAtMs
    );
  }, [collectionFilter, entries, filter, genreFilter, searchQuery, sortBy]);

  const visibleEntries = useMemo(
    () => (filteredEntries.length > renderLimit ? filteredEntries.slice(0, renderLimit) : filteredEntries),
    [filteredEntries, renderLimit]
  );

  const rouletteCandidates = useMemo(() => {
    return entries.filter((item) => {
      if (roulettePoolMode === 'plan_to_watch' && item.watchStatus !== 'plan_to_watch') return false;
      if (roulettePoolMode === 'ptw_hold' && item.watchStatus !== 'plan_to_watch' && item.watchStatus !== 'on_hold') return false;
      if (roulettePoolMode === 'active' && item.watchStatus !== 'watching' && item.watchStatus !== 'plan_to_watch') return false;
      if (rouletteShelf && !(item.collections || []).includes(rouletteShelf)) return false;
      if (rouletteGenre && !item.genres.includes(rouletteGenre)) return false;
      if (rouletteLength === 'short' && !(item.totalEpisodes > 0 && item.totalEpisodes <= 13)) return false;
      if (rouletteLength === 'standard' && !(item.totalEpisodes >= 14 && item.totalEpisodes <= 26)) return false;
      return true;
    });
  }, [entries, rouletteGenre, rouletteLength, roulettePoolMode, rouletteShelf]);

  const spinRoulette = (pool = rouletteCandidates, avoidId = pickedId) => {
    if (pool.length === 0) {
      setPickedId(null);
      return;
    }
    const choices = avoidId !== null && pool.length > 1 ? pool.filter((item) => item.anilistId !== avoidId) : pool;
    const picked = choices[Math.floor(Math.random() * choices.length)] || pool[0];
    setPickedId(picked ? picked.anilistId : null);
  };

  useEffect(() => {
    if (!rouletteOpen) return;
    if (rouletteCandidates.length === 0) {
      if (pickedId !== null) setPickedId(null);
      return;
    }
    if (!rouletteCandidates.some((item) => item.anilistId === pickedId)) {
      spinRoulette(rouletteCandidates, null);
    }
  }, [pickedId, rouletteCandidates, rouletteOpen]);

  const pickedEntry = useMemo(
    () => (pickedId !== null ? rouletteCandidates.find((item) => item.anilistId === pickedId) || null : null),
    [pickedId, rouletteCandidates]
  );

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuickError(null);
    if (!parseAnimeReference(quickInput)) {
      setQuickError('Enter an AniList ID, AniList URL, or MyAnimeList anime URL.');
      return;
    }
    setQuickAdding(true);
    try {
      await onQuickAddByRef(quickInput);
      setQuickInput('');
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : 'Could not resolve anime title.');
    } finally {
      setQuickAdding(false);
    }
  };

  const hasActiveSidebarFilters = Boolean(filter !== 'all' || genreFilter || collectionFilter || searchQuery);

  const resetAllFilters = () => {
    setFilter('all');
    setGenreFilter('');
    setCollectionFilter('');
    onSearchQueryChange('');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-start gap-4">
        {/* Left Sidebar: Collections & Genres */}
        {appearance.showLibrarySidebar && (collectionShelves.length > 0 || topGenres.length > 0) && (
          <aside aria-label="Watchlist filters" className="hidden lg:block w-56 shrink-0 lg:sticky lg:top-4 border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFC] dark:bg-[#131E2C]">
            <div className={`${PANEL_HEADER} px-3 py-2 flex items-center justify-between gap-2`}>
              <span className="text-xs font-bold tracking-wide uppercase">Filters</span>
              {hasActiveSidebarFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="text-[11px] font-bold text-[#FFE27D] hover:underline whitespace-nowrap"
                >
                  Reset
                </button>
              )}
            </div>

            {collectionShelves.length > 0 && (
              <div>
                <div className="bg-[#EEF4FA] dark:bg-[#162231] px-3 py-1.5 border-b border-[#D7E1EC] dark:border-[#213347] flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#355A82] dark:text-[#93ADC7]">
                    Collections
                  </span>
                  {collectionFilter && (
                    <button
                      type="button"
                      onClick={() => setCollectionFilter('')}
                      className="text-[11px] font-bold text-[#004C99] dark:text-[#7CC4FA] underline"
                    >
                      All
                    </button>
                  )}
                </div>
                <div className="p-1.5 space-y-1 bg-white dark:bg-[#0F1722] max-h-48 overflow-y-auto">
                  {collectionShelves.map(([shelf, count]) => {
                    const active = collectionFilter === shelf;
                    return (
                      <button
                        key={shelf}
                        type="button"
                        onClick={() => handleSelectCollection(shelf)}
                        className={`w-full px-2.5 py-1 text-xs flex items-center justify-between gap-2 border rounded-xs text-left transition-colors ${
                          active
                            ? 'mhc-seg-active font-bold'
                            : 'bg-transparent border-transparent text-[#004C99] dark:text-[#7CC4FA] hover:bg-[#EAF3FC] dark:hover:bg-[#19283B] hover:border-[#B8C9DA] dark:hover:border-[#2E4866] font-medium'
                        }`}
                      >
                        <span className="truncate">{shelf}</span>
                        <span className="font-mono tabular-nums text-[11px] opacity-80">{count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {topGenres.length > 0 && (
              <div className={collectionShelves.length > 0 ? 'border-t border-[#C5D5E5] dark:border-[#2A425C]' : ''}>
                <div className="bg-[#EEF4FA] dark:bg-[#162231] px-3 py-1.5 border-b border-[#D7E1EC] dark:border-[#213347] flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#355A82] dark:text-[#93ADC7]">
                    Genres
                  </span>
                  {genreFilter && (
                    <button
                      type="button"
                      onClick={() => setGenreFilter('')}
                      className="text-[11px] font-bold text-[#004C99] dark:text-[#7CC4FA] underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="p-2 bg-white dark:bg-[#0F1722] flex flex-wrap gap-1.5">
                  {topGenres.map((genre) => {
                    const active = genreFilter === genre;
                    return (
                      <button
                        key={genre}
                        type="button"
                        onClick={() => setGenreFilter((cur) => (cur === genre ? '' : genre))}
                        className={`px-2 py-0.5 text-[11px] font-bold border rounded-xs transition-colors ${
                          active
                            ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30] dark:border-[#5D8C22]'
                            : 'bg-[#F4F8FC] dark:bg-[#131E2C] text-[#004C99] dark:text-[#7CC4FA] border-[#C6D7E8] dark:border-[#2E4866] hover:border-[#4982B8]'
                        }`}
                      >
                        {genre}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* Right Main Column */}
        <div className="flex-1 min-w-0 space-y-3">
          {appearance.showGreeting && (
            <div className="flex items-center justify-between border-b border-[#C5D5E5] dark:border-[#2A425C] pb-2">
              <h1 className="text-[20px] font-bold tracking-tight text-[#527EA8] dark:text-[#7CC4FA]">
                {greeting}
                {userName ? `, ${userName}` : ''}
              </h1>
              <span className="text-xs font-medium text-[#4D6C8C] dark:text-[#93ADC7]">{todayStr}</span>
            </div>
          )}

          {appearance.showStatsGrid && (
            <LibraryStatsGrid
              items={[
                { label: 'Currently watching', val: stats.watching },
                { label: 'Episodes watched', val: stats.totalEpisodesWatched },
                { label: 'Completed series', val: stats.completed },
                { label: 'Mean personal score', val: stats.meanScore, accent: true },
              ]}
            />
          )}

          {/* Toolbar Strip */}
          <div className="bg-[#F4F8FC] dark:bg-[#131E2C] border border-[#C6D7E8] dark:border-[#2E4866] px-3 py-2.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                {entries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!rouletteOpen) {
                        setRouletteOpen(true);
                        spinRoulette(rouletteCandidates, null);
                      } else {
                        setRouletteOpen(false);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${rouletteOpen ? BTN_GOLD : BTN_SILVER} whitespace-nowrap`}
                  >
                    <Shuffle className="w-3.5 h-3.5 text-[#1F6B2E] dark:text-emerald-400" />
                    Tonight&apos;s Watch
                  </button>
                )}
                <button type="button" onClick={onGoTheater} className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER} whitespace-nowrap`}>
                  <Tv className="w-3.5 h-3.5 text-[#2B70B3] dark:text-[#7CC4FA]" />
                  Open Theater
                </button>
                {malConnected && onSyncMalNow && (
                  <button
                    type="button"
                    onClick={() => void onSyncMalNow()}
                    disabled={malSyncing}
                    title="Sync both ways with MyAnimeList"
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GREEN} disabled:opacity-50 whitespace-nowrap`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${malSyncing ? 'animate-spin' : ''}`} />
                    {malSyncing ? 'Syncing...' : 'Sync MAL'}
                  </button>
                )}
                <button type="button" onClick={onOpenMalSync} className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD} whitespace-nowrap`}>
                  <Link2 className="w-3.5 h-3.5" />
                  {malConnected ? `MAL: @${linkedMalUsername || 'Synced'}` : linkedMalUsername ? `MAL: ${linkedMalUsername}` : 'Link MyAnimeList'}
                </button>
              </div>

              <form onSubmit={handleQuickAdd} className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 w-full sm:w-auto">
                <label htmlFor="watchlist-quick-add" className="text-xs font-bold text-[#355A82] dark:text-[#93ADC7] whitespace-nowrap">
                  Quick Add:
                </label>
                <input
                  id="watchlist-quick-add"
                  type="text"
                  value={quickInput}
                  onChange={(e) => setQuickInput(e.target.value)}
                  placeholder="AniList or MAL URL..."
                  aria-label="Add by AniList ID, AniList URL, or MyAnimeList URL"
                  className={`flex-1 sm:flex-none w-36 sm:w-48 px-2.5 py-1 ${TAP_BTN} text-xs ${INPUT_CLS}`}
                />
                <button type="submit" disabled={quickAdding || !quickInput.trim()} className={`inline-flex items-center gap-1 px-3 py-1 ${TAP_BTN} text-xs font-bold ${BTN_GREEN} disabled:opacity-45 whitespace-nowrap shrink-0`}>
                  <Plus className="w-3.5 h-3.5" />
                  {quickAdding ? 'Adding...' : 'Add ID'}
                </button>
              </form>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#DCE5EE] dark:border-[#213347] text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="watchlist-sort" className="font-bold text-[#355A82] dark:text-[#93ADC7]">
                  Sort by:
                </label>
                <select id="watchlist-sort" value={sortBy} onChange={(e) => setSortBy(e.target.value as SortOption)} className={`${INPUT_CLS} ${TAP_BTN} px-2.5 py-1 text-xs`}>
                  <option value="updated">Recently updated</option>
                  <option value="title">Title A–Z</option>
                  <option value="rating">Highest rated</option>
                  <option value="progress">Most episodes</option>
                </select>

                <div className="flex items-center gap-1" role="group" aria-label="List layout">
                  <span className="font-bold text-[#355A82] dark:text-[#93ADC7] ml-1">Layout:</span>
                  <div className="inline-flex border border-[#8CA2B8] dark:border-[#3E5571] bg-white dark:bg-[#090E14]">
                    {([
                      { id: 'standard', label: 'Standard', icon: Rows3 },
                      { id: 'condensed', label: 'Condensed', icon: LayoutList },
                      { id: 'boxes', label: 'Boxes', icon: LayoutGrid },
                    ] as const).map((opt, idx) => {
                      const Icon = opt.icon;
                      const active = layout === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleSelectLayout(opt.id)}
                          aria-pressed={active}
                          className={`inline-flex items-center gap-1 px-2.5 sm:px-2 py-1 ${TAP_BTN} text-xs font-bold whitespace-nowrap transition-colors ${
                            idx > 0 ? 'border-l border-[#8CA2B8] dark:border-[#3E5571]' : ''
                          } ${
                            active
                              ? 'bg-[linear-gradient(180deg,#E8F3D4_0%,#CCE39E_100%)] dark:bg-[linear-gradient(180deg,#3E6B14_0%,#2A4A0D_100%)] text-[#1D3B06] dark:text-[#ECFCCB]'
                              : 'bg-[linear-gradient(180deg,#FFFFFF_0%,#E6EEF6_100%)] dark:bg-[linear-gradient(180deg,#223247_0%,#182433_100%)] text-[#355A82] dark:text-[#93ADC7] hover:text-[#004C99] dark:hover:text-[#7CC4FA]'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {(searchQuery || genreFilter || collectionFilter) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => onSearchQueryChange('')}
                      className="px-2 py-0.5 text-[11px] font-bold bg-white dark:bg-[#090E14] border border-[#8EA8C3] dark:border-[#3A5778] text-[#004C99] dark:text-[#7CC4FA]"
                    >
                      Filter: &ldquo;{searchQuery}&rdquo; ×
                    </button>
                  )}
                  {genreFilter && (
                    <button
                      type="button"
                      onClick={() => setGenreFilter('')}
                      className="px-2 py-0.5 text-[11px] font-bold bg-[#E8F3D4] dark:bg-[#1E2E14] border border-[#79AC30] dark:border-[#5D8C22] text-[#1D3B06] dark:text-[#D9F99D]"
                    >
                      Genre: {genreFilter} ×
                    </button>
                  )}
                  {collectionFilter && (
                    <button
                      type="button"
                      onClick={() => setCollectionFilter('')}
                      className="px-2 py-0.5 text-[11px] font-bold bg-[#FFF7E0] dark:bg-[#2A2008] border border-[#D4911E] text-[#2F1D00] dark:text-[#FFE27D]"
                    >
                      Shelf: {collectionFilter} ×
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {quickError && (
            <p className="text-xs text-[#B91C1C] dark:text-rose-400 font-medium" role="alert">
              {quickError}
            </p>
          )}

          {rouletteOpen && (
            <section className="border border-[#79AC30] dark:border-[#5D8C22] bg-[#F7FAFC] dark:bg-[#131E2C]">
              <div className={`${PANEL_HEADER} px-4 py-2 flex items-center justify-between gap-2`}>
                <div className="flex items-center gap-2 min-w-0">
                  <Shuffle className="w-3.5 h-3.5 text-[#FFE27D] shrink-0" />
                  <h2 className="text-sm font-bold truncate">Pick Tonight&apos;s Watch</h2>
                  <span className="text-[11px] text-[#DCE7F2] dark:text-[#93ADC7] tabular-nums whitespace-nowrap">
                    ({rouletteCandidates.length} {rouletteCandidates.length === 1 ? 'match' : 'matches'})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setRouletteOpen(false)}
                  aria-label="Close Tonight's Watch picker"
                  className={`text-[#DCE7F2] hover:text-white p-1 ${TAP_ICON_BTN}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 space-y-3 bg-white dark:bg-[#0F1722]">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={roulettePoolMode}
                    onChange={(e) => setRoulettePoolMode(e.target.value as 'plan_to_watch' | 'ptw_hold' | 'active')}
                    aria-label="Watchlist status pool"
                    className={`${INPUT_CLS} ${TAP_BTN} px-2.5 py-1 text-xs font-bold`}
                  >
                    <option value="plan_to_watch">Plan to Watch ({countsByStatus.plan_to_watch})</option>
                    <option value="ptw_hold">
                      Plan to Watch + On Hold ({countsByStatus.plan_to_watch + countsByStatus.on_hold})
                    </option>
                    <option value="active">
                      Watching + Plan to Watch ({countsByStatus.watching + countsByStatus.plan_to_watch})
                    </option>
                  </select>

                  {collectionShelves.length > 0 && (
                    <select
                      value={rouletteShelf}
                      onChange={(e) => setRouletteShelf(e.target.value)}
                      aria-label="Filter pick by collection shelf"
                      className={`${INPUT_CLS} ${TAP_BTN} px-2.5 py-1 text-xs`}
                    >
                      <option value="">Any Shelf</option>
                      {collectionShelves.map(([shelf, count]) => (
                        <option key={shelf} value={shelf}>
                          {shelf} ({count})
                        </option>
                      ))}
                    </select>
                  )}

                  {topGenres.length > 0 && (
                    <select
                      value={rouletteGenre}
                      onChange={(e) => setRouletteGenre(e.target.value)}
                      aria-label="Filter pick by genre"
                      className={`${INPUT_CLS} ${TAP_BTN} px-2.5 py-1 text-xs`}
                    >
                      <option value="">Any Genre</option>
                      {topGenres.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    value={rouletteLength}
                    onChange={(e) => setRouletteLength(e.target.value as 'any' | 'short' | 'standard')}
                    aria-label="Filter pick by episode length"
                    className={`${INPUT_CLS} ${TAP_BTN} px-2.5 py-1 text-xs`}
                  >
                    <option value="any">Any Length</option>
                    <option value="short">Short (1–13 eps)</option>
                    <option value="standard">Standard (14–26 eps)</option>
                  </select>
                </div>

                {pickedEntry ? (
                  <div className="border border-[#B8C9DA] dark:border-[#2E4866] bg-[#F4F8FC] dark:bg-[#131E2C] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                      <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
                        <AnimePoster src={pickedEntry.coverImage} alt={pickedEntry.title} className="w-12 h-17" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onEdit(pickedEntry)}
                            className="text-sm font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline text-left truncate max-w-md"
                          >
                            {pickedEntry.title}
                          </button>
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-[#E8F3D4] dark:bg-[#1E2E14] border border-[#79AC30] dark:border-[#5D8C22] text-[#1D3B06] dark:text-[#D9F99D] rounded-xs">
                            {WATCH_STATUS_LABELS[pickedEntry.watchStatus]}
                          </span>
                        </div>
                        <p className="text-xs text-[#42586E] dark:text-[#9FB6CE] tabular-nums">
                          {pickedEntry.format || 'TV'}
                          {pickedEntry.totalEpisodes > 0 ? ` · ${pickedEntry.totalEpisodes} eps` : ''}
                          {pickedEntry.rating > 0 ? ` · Rated ${pickedEntry.rating}/10` : ''}
                          {pickedEntry.genres.length > 0 ? ` · ${pickedEntry.genres.slice(0, 3).join(', ')}` : ''}
                        </p>
                        {pickedEntry.collections && pickedEntry.collections.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            {pickedEntry.collections.map((col) => (
                              <span
                                key={col}
                                className="px-1.5 py-0.5 text-[10px] font-bold bg-white dark:bg-[#0F1722] border border-[#B8C9DA] dark:border-[#34506E] text-[#1E4770] dark:text-[#7CC4FA] rounded-xs"
                              >
                                {col}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onWatch(pickedEntry, getNextEpisodeForEntry(pickedEntry))}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold tabular-nums ${BTN_GOLD}`}
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Watch Ep {getNextEpisodeForEntry(pickedEntry)}
                      </button>
                      <button
                        type="button"
                        onClick={() => spinRoulette(rouletteCandidates, pickedEntry.anilistId)}
                        disabled={rouletteCandidates.length <= 1}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold disabled:opacity-45 ${BTN_GREEN}`}
                      >
                        <Shuffle className="w-3.5 h-3.5" />
                        Pick Another
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="border border-[#D7E1EC] dark:border-[#213347] bg-[#F4F8FC] dark:bg-[#131E2C] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <p className="text-[#4C5F73] dark:text-[#93ADC7]">
                      No saved entries match those filters right now. Try expanding the status pool or clearing shelf/genre filters.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setRoulettePoolMode('active');
                        setRouletteShelf('');
                        setRouletteGenre('');
                        setRouletteLength('any');
                      }}
                      className={`px-3 py-1 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
                    >
                      Reset Filters
                    </button>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Flush Status Tabs + Watchlist Section (all viewports) */}
          <div>
            <div>
              <LibraryStatusTabs tabs={FILTER_TABS} counts={countsByStatus} activeTab={filter} onSelect={setFilter} />
              {collectionShelves.length > 0 && (
                <div className="lg:hidden flex items-center gap-1.5 px-3 py-2 border border-b-0 border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFC] dark:bg-[#131E2C] overflow-x-auto no-scrollbar">
                  <span className="text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mr-0.5 shrink-0">Shelves:</span>
                  {collectionShelves.map(([shelf, count]) => (
                    <button
                      key={shelf}
                      type="button"
                      onClick={() => handleSelectCollection(shelf)}
                      className={`px-2.5 py-1 min-h-[38px] sm:min-h-0 text-[11px] font-bold border rounded-xs whitespace-nowrap shrink-0 ${
                        collectionFilter === shelf
                          ? 'mhc-seg-active'
                          : 'bg-white dark:bg-[#0F1722] text-[#004C99] dark:text-[#7CC4FA] border-[#9FB4C9] dark:border-[#2E4866]'
                      }`}
                    >
                      {shelf} ({count})
                    </button>
                  ))}
                </div>
              )}
            </div>

          {loading && entries.length === 0 ? (
            <MediaDisplayStage framedWhenActive>
              <div className="mhc-stage-card border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722] divide-y divide-[#D7E1EC] dark:divide-[#213347]">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="p-4 flex items-center gap-4 animate-pulse">
                    <div className="w-11 h-15 bg-[#E2EAF2] dark:bg-[#1B2A3D] shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-48 bg-[#E2EAF2] dark:bg-[#1B2A3D]" />
                      <div className="h-3 w-32 bg-[#EEF4FA] dark:bg-[#152233]" />
                    </div>
                    <div className="h-8 w-28 bg-[#E2EAF2] dark:bg-[#1B2A3D]" />
                  </div>
                ))}
              </div>
            </MediaDisplayStage>
          ) : entries.length === 0 ? (
            <MediaDisplayStage framedWhenActive>
              <div className="mhc-stage-card border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFC] dark:bg-[#131E2C] p-10 text-center space-y-4">
                <h3 className="text-xl font-bold text-[#1E4770] dark:text-[#E6EEF6]">Your watchlist is empty</h3>
                <p className="text-sm text-[#4C5F73] dark:text-[#93ADC7] max-w-md mx-auto leading-relaxed">
                  Search the AniList catalog in Discover, link your MyAnimeList account, or enter an AniList ID above to track episodes and stream on AniEmbed.
                </p>
                <div className="pt-1 flex flex-wrap items-center justify-center gap-3">
                  <button type="button" onClick={onOpenMalSync} className={`inline-flex items-center gap-1.5 px-4 py-2 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}>
                    <Link2 className="w-4 h-4" />
                    Link MyAnimeList
                  </button>
                  <button type="button" onClick={onGoDiscover} className={`px-4 py-2 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}>
                    Browse Anime Catalog
                  </button>
                </div>
              </div>
            </MediaDisplayStage>
          ) : filteredEntries.length === 0 ? (
            <MediaDisplayStage framedWhenActive>
              <div className="mhc-stage-card border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFC] dark:bg-[#131E2C] p-8 text-center space-y-3">
                <p className="text-sm font-bold text-[#1E4770] dark:text-[#E6EEF6]">No matches in this view</p>
                <p className="text-xs text-[#4C5F73] dark:text-[#93ADC7]">Clear your active filters or switch to All to view your {entries.length} tracked series.</p>
                {hasActiveSidebarFilters && (
                  <button type="button" onClick={resetAllFilters} className={`px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}>
                    Show All {entries.length} Titles
                  </button>
                )}
              </div>
            </MediaDisplayStage>
          ) : (
            <section className="border border-[#9AB0C6] dark:border-[#2E4866]">
              <div className={`${PANEL_HEADER} px-4 py-2 flex items-center justify-between`}>
                <div className="flex items-baseline gap-2.5">
                  <h2 className="text-sm font-bold">
                    {FILTER_TABS.find((t) => t.id === filter)?.label || 'Watchlist'} ({filteredEntries.length})
                  </h2>
                  <span className="text-[11px] text-[#DCE7F2] dark:text-[#93ADC7]">as of {timeStr}</span>
                </div>
                <span className="text-[11px] text-[#DCE7F2] dark:text-[#93ADC7] hidden sm:inline">Stream directly via AniEmbed or click title to edit</span>
              </div>

              {layout === 'boxes' ? (
                <MediaDisplayStage
                  className={`p-3 ${appearance.bgThemePreset === 'default' ? 'bg-white dark:bg-[#0F1722]' : ''}`}
                >
                  <div className={getCatalogGridClass(appearance.gridDensity, 'boxes')}>
                    {visibleEntries.map((item) => {
                      const nextEpisode = getNextEpisodeForEntry(item);
                      return (
                        <article
                          key={item.anilistId}
                          className="bg-[#F6FAFE] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] flex flex-col hover:border-[#4982B8] dark:hover:border-[#5D9AD4] transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => onWatch(item, nextEpisode)}
                            title={`Watch Ep ${nextEpisode} of ${item.title}`}
                            className="group relative aspect-[3/4] w-full overflow-hidden border-b border-[#D7E1EC] dark:border-[#213347] text-left"
                          >
                            <AnimePoster src={item.coverImage} alt={item.title} className="w-full h-full transition-transform duration-200 group-hover:scale-[1.03]" />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-end p-2">
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#FFE27D] tabular-nums">
                                <Play className="w-3 h-3 fill-current" />
                                Watch Ep {nextEpisode}
                              </span>
                            </div>
                          </button>
                          <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onEdit(item)}
                              className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline line-clamp-2 leading-snug text-left"
                            >
                              {item.title}
                            </button>
                            <div className="flex items-center justify-between gap-1.5 text-[11px] tabular-nums text-[#4C5F73] dark:text-[#93ADC7]">
                              <span>
                                Ep {item.currentEpisode}
                                {item.totalEpisodes > 0 ? `/${item.totalEpisodes}` : ''}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {appearance.showScoreBadges && item.rating > 0 && (
                                  <span className="font-bold text-[#B45309] dark:text-amber-400">{item.rating}/10</span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onEdit(item)}
                                  aria-label={`Edit ${item.title}`}
                                  className={`px-2.5 py-1 sm:px-1.5 sm:py-0.5 ${TAP_BTN} text-[11px] sm:text-[10px] font-bold bg-white dark:bg-[#0F1722] border border-[#9FB4C9] dark:border-[#34506E] text-[#1E4770] dark:text-[#C7DAEE] hover:border-[#4982B8]`}
                                >
                                  Edit
                                </button>
                              </div>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </MediaDisplayStage>
              ) : (
                <MediaDisplayStage className={appearance.bgThemePreset !== 'default' ? 'p-2.5 sm:p-3' : ''}>
                  <div
                    className={`divide-y divide-[#D7E1EC] dark:divide-[#213347] ${
                      appearance.bgThemePreset !== 'default'
                        ? 'border border-[#9AB0C6] dark:border-[#2E4866]'
                        : ''
                    }`}
                  >
                    {visibleEntries.map((item, idx) => (
                      <WatchlistRow
                        key={item.anilistId}
                        item={item}
                        idx={idx}
                        condensed={layout === 'condensed'}
                        showAltTitles={appearance.showAltTitles}
                        showProgressBars={appearance.showProgressBars}
                        showScoreBadges={appearance.showScoreBadges}
                        showNotesAndShelves={appearance.showNotesAndShelves}
                        onWatch={onWatch}
                        onStepEpisode={onStepEpisode}
                        onEdit={onEdit}
                        onSelectCollection={handleSelectCollection}
                      />
                    ))}
                  </div>
                </MediaDisplayStage>
              )}
              {filteredEntries.length > renderLimit && (
                <div className="px-4 py-3 bg-[#F4F8FC] dark:bg-[#131E2C] border-t border-[#C6D7E8] dark:border-[#2E4866] flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRenderLimit((n) => n + 120)}
                    className={`px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
                  >
                    Show {Math.min(120, filteredEntries.length - renderLimit)} More ({filteredEntries.length - renderLimit} remaining)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenderLimit(filteredEntries.length)}
                    className={`px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
                  >
                    Show All {filteredEntries.length}
                  </button>
                </div>
              )}
            </section>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
