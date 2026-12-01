import { useMemo, useState } from 'react';
import {
  LayoutGrid,
  LayoutList,
  Link2,
  Play,
  Plus,
  RefreshCw,
  Rows3,
  SlidersHorizontal,
  Tv,
} from 'lucide-react';
import { formatAiringCountdown, parseAnimeReference } from '../lib/anilist';
import {
  formatTimestamp,
  getSavedEpisodeSeconds,
  WATCH_STATUS_LABELS,
} from '../lib/storage';
import type { WatchStatus, WatchlistEntry } from '../types/anime';
import { AnimePoster } from './AnimePoster';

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
  const [filter, setFilter] = useState<FilterTab>('all');
  const [sortBy, setSortBy] = useState<SortOption>('updated');
  const [genreFilter, setGenreFilter] = useState('');
  const [quickInput, setQuickInput] = useState('');
  const [quickAdding, setQuickAdding] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [layout, setLayout] = useState<ListLayout>(() => {
    try {
      const saved = localStorage.getItem('mhc_watchlist_layout');
      if (saved === 'standard' || saved === 'condensed' || saved === 'boxes') {
        return saved;
      }
      if (localStorage.getItem('mhc_watchlist_condensed') === '1') {
        return 'condensed';
      }
    } catch {
      // ignore storage errors
    }
    return 'standard';
  });

  const handleSelectLayout = (next: ListLayout) => {
    setLayout(next);
    try {
      localStorage.setItem('mhc_watchlist_layout', next);
    } catch {
      // ignore storage errors
    }
  };

  const todayStr = useMemo(
    () =>
      new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date()),
    []
  );

  const timeStr = useMemo(
    () =>
      new Intl.DateTimeFormat('en-US', {
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date()),
    []
  );

  const greeting = useMemo(() => {
    const hr = new Date().getHours();
    if (hr < 12) return 'Good Morning';
    if (hr < 17) return 'Good Afternoon';
    return 'Good Evening';
  }, []);

  const stats = useMemo(() => {
    let watching = 0;
    let completed = 0;
    let totalEpisodesWatched = 0;
    let ratedSum = 0;
    let ratedCount = 0;

    for (const item of entries) {
      if (item.watchStatus === 'watching') watching += 1;
      if (item.watchStatus === 'completed') completed += 1;
      totalEpisodesWatched += item.currentEpisode;
      if (item.rating > 0) {
        ratedSum += item.rating;
        ratedCount += 1;
      }
    }

    const meanScore = ratedCount > 0 ? (ratedSum / ratedCount).toFixed(1) : '—';
    return { watching, completed, totalEpisodesWatched, meanScore };
  }, [entries]);

  const countsByStatus = useMemo(() => {
    const counts: Record<FilterTab, number> = {
      all: entries.length,
      watching: 0,
      plan_to_watch: 0,
      completed: 0,
      on_hold: 0,
      dropped: 0,
    };
    for (const item of entries) {
      counts[item.watchStatus] += 1;
    }
    return counts;
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = entries.filter((item) => {
      if (filter !== 'all' && item.watchStatus !== filter) return false;
      if (genreFilter && !item.genres.includes(genreFilter)) return false;
      if (q) {
        const hay = `${item.title} ${item.titleRomaji} ${item.genres.join(' ')} ${item.anilistId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'rating') return b.rating - a.rating || b.updatedAtMs - a.updatedAtMs;
      if (sortBy === 'progress') return b.currentEpisode - a.currentEpisode;
      return b.updatedAtMs - a.updatedAtMs;
    });

    return list;
  }, [entries, filter, genreFilter, searchQuery, sortBy]);

  const topGenres = useMemo(() => {
    const freq = new Map<string, number>();
    for (const item of entries) {
      for (const g of item.genres) {
        freq.set(g, (freq.get(g) || 0) + 1);
      }
    }
    return Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([g]) => g);
  }, [entries]);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuickError(null);
    const parsed = parseAnimeReference(quickInput);
    if (!parsed) {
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

  return (
    <div className="space-y-5">
      {/* Greeting & Date Row */}
      <div className="flex items-center justify-between border-b border-[#C5D5E5] dark:border-[#2A425C] pb-2">
        <h1 className="text-[20px] font-bold tracking-tight text-[#527EA8] dark:text-[#7CC4FA]">
          {greeting}
          {userName ? `, ${userName}` : ''}
        </h1>
        <span className="text-xs font-medium text-[#4D6C8C] dark:text-[#93ADC7]">{todayStr}</span>
      </div>

      {/* Full-Width 4-Column Y2K Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9EB6CE] dark:border-[#2E4866] divide-y lg:divide-y-0 lg:divide-x divide-[#BBD0E4] dark:divide-[#2A425C]">
        <div className="px-4 py-3">
          <p className="text-[11px] font-bold text-[#4D6C8C] dark:text-[#93ADC7]">Currently watching</p>
          <p className="mt-0.5 text-2xl font-bold tabular-nums text-[#1E4770] dark:text-[#E6EEF6]">
            {stats.watching}
          </p>
        </div>
        <div className="px-4 py-3">
          <p className="text-[11px] font-bold text-[#4D6C8C] dark:text-[#93ADC7]">Episodes watched</p>
          <p className="mt-0.5 text-2xl font-bold tabular-nums text-[#1E4770] dark:text-[#E6EEF6]">
            {stats.totalEpisodesWatched}
          </p>
        </div>
        <div className="px-4 py-3">
          <p className="text-[11px] font-bold text-[#4D6C8C] dark:text-[#93ADC7]">Completed series</p>
          <p className="mt-0.5 text-2xl font-bold tabular-nums text-[#1E4770] dark:text-[#E6EEF6]">
            {stats.completed}
          </p>
        </div>
        <div className="px-4 py-3">
          <p className="text-[11px] font-bold text-[#4D6C8C] dark:text-[#93ADC7]">Mean personal score</p>
          <p className="mt-0.5 text-2xl font-bold tabular-nums text-[#B45309] dark:text-amber-400">
            {stats.meanScore}
          </p>
        </div>
      </section>

      {/* Folder Tabs + Quick Actions */}
      <section className="space-y-2.5">
        <div className="border-b border-[#B7C8DA] dark:border-[#2E4866] bg-[#F7FAFD] dark:bg-[#131E2C] px-2 pt-2 flex flex-col lg:flex-row lg:items-end justify-between gap-2">
          <div className="flex flex-wrap items-end gap-1">
            {FILTER_TABS.map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-bold border-t border-x rounded-t-xs transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#0F1722] border-[#8EA8C3] dark:border-[#3A5A7D] text-[#111111] dark:text-white -mb-[1px] pb-[7px]'
                      : 'bg-[linear-gradient(180deg,#FFFFFF_0%,#E6EEF6_100%)] dark:bg-[linear-gradient(180deg,#223247_0%,#182433_100%)] border-[#B8C9DA] dark:border-[#2B435F] text-[#355A82] dark:text-[#93ADC7] hover:text-[#004C99] dark:hover:text-[#7CC4FA]'
                  }`}
                >
                  {tab.label}
                  <span className="ml-1.5 font-mono tabular-nums text-[#5E768E] dark:text-[#7A96B3]">
                    {countsByStatus[tab.id]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 pb-1.5 shrink-0">
            <button
              type="button"
              onClick={onGoTheater}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#F9FCFF_0%,#D8E7F5_55%,#C7DDF0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8FB0CE] dark:border-[#3E5571] rounded-xs text-[#134678] dark:text-[#D8E6F5] hover:brightness-105 whitespace-nowrap"
            >
              <Tv className="w-3.5 h-3.5 text-[#2B70B3] dark:text-[#7CC4FA]" />
              Open Theater
            </button>

            {malConnected && onSyncMalNow && (
              <button
                type="button"
                onClick={() => void onSyncMalNow()}
                disabled={malSyncing}
                title="Sync both ways with MyAnimeList"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#F5FBE8_0%,#CCE39E_100%)] dark:bg-[linear-gradient(180deg,#3E6B14_0%,#2A4A0D_100%)] border border-[#72A22D] dark:border-[#6FA32F] rounded-xs text-[#1D3B06] dark:text-[#ECFCCB] hover:brightness-105 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${malSyncing ? 'animate-spin' : ''}`} />
                {malSyncing ? 'Syncing...' : 'Sync MAL'}
              </button>
            )}

            <button
              type="button"
              onClick={onOpenMalSync}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] dark:border-[#92400E] rounded-xs text-[#2F1D00] dark:text-[#1C0F00] hover:brightness-105 whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5" />
              {malConnected
                ? `MAL: @${linkedMalUsername || 'Synced'}`
                : linkedMalUsername
                ? `MAL: ${linkedMalUsername}`
                : 'Link MyAnimeList'}
            </button>
          </div>
        </div>

        {/* Sort & Quick Add Strip */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-[#F4F8FC] dark:bg-[#131E2C] border border-[#C6D7E8] dark:border-[#2E4866] px-3 py-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label htmlFor="watchlist-sort" className="font-bold text-[#355A82] dark:text-[#93ADC7]">
              Sort by:
            </label>
            <select
              id="watchlist-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] px-2.5 py-1 text-xs text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
            >
              <option value="updated">Recently updated</option>
              <option value="title">Title A–Z</option>
              <option value="rating">Highest rated</option>
              <option value="progress">Most episodes</option>
            </select>

            <div className="flex items-center gap-1" role="group" aria-label="List layout">
              <span className="font-bold text-[#355A82] dark:text-[#93ADC7] ml-1">Layout:</span>
              <div className="inline-flex border border-[#8CA2B8] dark:border-[#3E5571] bg-white dark:bg-[#090E14]">
                {(
                  [
                    { id: 'standard', label: 'Standard', icon: Rows3 },
                    { id: 'condensed', label: 'Condensed', icon: LayoutList },
                    { id: 'boxes', label: 'Boxes', icon: LayoutGrid },
                  ] as const
                ).map((opt, idx) => {
                  const Icon = opt.icon;
                  const active = layout === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectLayout(opt.id)}
                      aria-pressed={active}
                      className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-bold whitespace-nowrap transition-colors ${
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

            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchQueryChange('')}
                className="px-2 py-1 text-[11px] font-bold bg-white dark:bg-[#090E14] border border-[#8EA8C3] dark:border-[#3A5778] text-[#004C99] dark:text-[#7CC4FA]"
              >
                Filter: &ldquo;{searchQuery}&rdquo; ×
              </button>
            )}
            {genreFilter && (
              <button
                type="button"
                onClick={() => setGenreFilter('')}
                className="px-2 py-1 text-[11px] font-bold bg-[#E8F3D4] dark:bg-[#1E2E14] border border-[#79AC30] dark:border-[#5D8C22] text-[#1D3B06] dark:text-[#D9F99D]"
              >
                Genre: {genreFilter} ×
              </button>
            )}
          </div>

          <form onSubmit={handleQuickAdd} className="flex items-center gap-1.5">
            <label
              htmlFor="watchlist-quick-add"
              className="text-xs font-bold text-[#355A82] dark:text-[#93ADC7] whitespace-nowrap"
            >
              Quick Add:
            </label>
            <input
              id="watchlist-quick-add"
              type="text"
              value={quickInput}
              onChange={(e) => setQuickInput(e.target.value)}
              placeholder="AniList or MAL URL..."
              aria-label="Add by AniList ID, AniList URL, or MyAnimeList URL"
              className="w-44 sm:w-52 bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] px-2.5 py-1 text-xs text-[#111111] dark:text-[#F0F6FC] placeholder:text-[#6E849C] focus:outline-none"
            />
            <button
              type="submit"
              disabled={quickAdding || !quickInput.trim()}
              className="inline-flex items-center gap-1 px-3 py-1 text-xs font-bold text-[#1D3B06] dark:text-[#ECFCCB] bg-[linear-gradient(180deg,#F5FBE8_0%,#CCE39E_100%)] dark:bg-[linear-gradient(180deg,#4D7C1C_0%,#345811_100%)] border border-[#72A22D] dark:border-[#6FA32F] rounded-xs disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {quickAdding ? 'Adding...' : 'Add ID'}
            </button>
          </form>
        </div>

        {quickError && (
          <p className="text-xs text-[#B91C1C] dark:text-rose-400 font-medium" role="alert">
            {quickError}
          </p>
        )}
      </section>

      {/* Main Watchlist Feed */}
      {loading && entries.length === 0 ? (
        <div className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722] divide-y divide-[#D7E1EC] dark:divide-[#213347]">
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
      ) : entries.length === 0 ? (
        <div className="border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFC] dark:bg-[#131E2C] p-10 text-center space-y-4">
          <h3 className="text-xl font-bold text-[#1E4770] dark:text-[#E6EEF6]">
            Your watchlist is empty
          </h3>
          <p className="text-sm text-[#4C5F73] dark:text-[#93ADC7] max-w-md mx-auto leading-relaxed">
            Search the AniList catalog in Discover, link your MyAnimeList account, or enter an
            AniList ID above to track episodes and stream on AniEmbed.
          </p>
          <div className="pt-1 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenMalSync}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] text-[#2F1D00] dark:text-[#1C0F00] rounded-xs"
            >
              <Link2 className="w-4 h-4" />
              Link MyAnimeList
            </button>
            <button
              type="button"
              onClick={onGoDiscover}
              className="px-4 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs"
            >
              Browse Anime Catalog
            </button>
          </div>
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFC] dark:bg-[#131E2C] p-8 text-center space-y-2">
          <p className="text-sm font-bold text-[#1E4770] dark:text-[#E6EEF6]">
            No matches in this view
          </p>
          <p className="text-xs text-[#4C5F73] dark:text-[#93ADC7]">
            Clear your search filter or switch to All to view your {entries.length} tracked series.
          </p>
        </div>
      ) : (
        <section className="border border-[#9AB0C6] dark:border-[#2E4866]">
          <div className="bg-[linear-gradient(180deg,#89A1B8_0%,#6A8299_100%)] dark:bg-[linear-gradient(180deg,#263950_0%,#1B293B_100%)] px-4 py-2 flex items-center justify-between text-white border-b border-[#7B94AD] dark:border-[#2E4866]">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-sm font-bold">Watchlist ({filteredEntries.length})</h2>
              <span className="text-[11px] text-[#DCE7F2] dark:text-[#93ADC7]">
                as of {timeStr}
              </span>
            </div>
            <span className="text-[11px] text-[#DCE7F2] dark:text-[#93ADC7] hidden sm:inline">
              Stream directly via AniEmbed or click title to edit
            </span>
          </div>

          {layout === 'boxes' ? (
            <div className="p-3 bg-white dark:bg-[#0F1722] grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
              {filteredEntries.map((item) => {
                const maxAired =
                  item.nextAiringEpisode > 1
                    ? item.nextAiringEpisode - 1
                    : item.totalEpisodes;
                const rawNext = Math.max(1, item.currentEpisode + 1);
                const nextEpisode = maxAired > 0 ? Math.min(maxAired, rawNext) : rawNext;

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
                      <AnimePoster
                        src={item.coverImage}
                        alt={item.title}
                        className="w-full h-full transition-transform duration-200 group-hover:scale-[1.03]"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-2">
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#FFE27D] tabular-nums">
                          <Play className="w-3 h-3 fill-current" />
                          Watch Ep {nextEpisode}
                        </span>
                      </div>
                    </button>

                    <div className="p-2.5 flex-1 flex flex-col justify-between gap-1.5">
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
                        {item.rating > 0 ? (
                          <span className="font-bold text-[#B45309] dark:text-amber-400">
                            {item.rating}/10
                          </span>
                        ) : (
                          <span className="truncate text-[#5D738A] dark:text-[#7A96B3]">
                            {WATCH_STATUS_LABELS[item.watchStatus]}
                          </span>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="divide-y divide-[#D7E1EC] dark:divide-[#213347]">
              {filteredEntries.map((item, idx) => {
                const maxAired =
                  item.nextAiringEpisode > 1
                    ? item.nextAiringEpisode - 1
                    : item.totalEpisodes;
                const rawNext = Math.max(1, item.currentEpisode + 1);
                const nextEpisode = maxAired > 0 ? Math.min(maxAired, rawNext) : rawNext;
                const progressPct =
                  item.totalEpisodes > 0
                    ? Math.min(100, Math.round((item.currentEpisode / item.totalEpisodes) * 100))
                    : item.currentEpisode > 0
                    ? 50
                    : 0;
                const airingLabel =
                  item.nextAiringEpisode > 0 && item.nextAiringAt > 0
                    ? `Ep ${item.nextAiringEpisode} in ${formatAiringCountdown(item.nextAiringAt)}`
                    : null;
                const savedSec = getSavedEpisodeSeconds(item.anilistId, nextEpisode, item);

                return layout === 'condensed' ? (
                  <div
                    key={item.anilistId}
                    title={item.notes || undefined}
                    className={`px-3 py-1.5 flex flex-wrap md:flex-nowrap items-center justify-between gap-2.5 hover:bg-[#EAF3FC] dark:hover:bg-[#19283B] transition-colors ${
                      idx % 2 === 0
                        ? 'bg-white dark:bg-[#0F1722]'
                        : 'bg-[#F6FAFE] dark:bg-[#121C2A]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="border border-[#8FA8C2] dark:border-[#34506E] bg-white dark:bg-[#090E14] shrink-0">
                        <AnimePoster
                          src={item.coverImage}
                          alt={item.title}
                          className="w-6 h-8"
                        />
                      </div>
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
                            <span className="font-bold text-[#1F6B2E] dark:text-emerald-400">
                              {airingLabel}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap sm:flex-nowrap items-center justify-end gap-2 shrink-0 ml-auto">
                      <div className="flex items-center bg-white dark:bg-[#090E14] border border-[#8CA2B8] dark:border-[#3A5778] shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void onStepEpisode(item.anilistId, Math.max(0, item.currentEpisode - 1))
                          }
                          disabled={item.currentEpisode <= 0}
                          aria-label={`Decrease episode for ${item.title}`}
                          className="w-6 py-0.5 text-center text-[11px] font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#DCE5EF_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border-r border-[#B2C3D4] dark:border-[#3A5778] text-[#24374A] dark:text-[#E6EEF6] disabled:opacity-35"
                        >
                          -
                        </button>
                        <span className="w-[88px] px-1 text-center text-[11px] font-bold tabular-nums text-[#1A2430] dark:text-[#E6EEF6] whitespace-nowrap">
                          Ep {item.currentEpisode}
                          {item.totalEpisodes > 0 ? `/${item.totalEpisodes}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => void onStepEpisode(item.anilistId, item.currentEpisode + 1)}
                          disabled={
                            item.totalEpisodes > 0 && item.currentEpisode >= item.totalEpisodes
                          }
                          aria-label={`Increment episode for ${item.title}`}
                          className="w-7 py-0.5 text-center text-[11px] font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#DCE5EF_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border-l border-[#B2C3D4] dark:border-[#3A5778] text-[#004C99] dark:text-[#7CC4FA] disabled:opacity-35"
                        >
                          +1
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => onEdit(item)}
                        title={
                          item.rating > 0 ? `Score ${item.rating}/10 — click to edit` : 'Click to set score'
                        }
                        aria-label={
                          item.rating > 0
                            ? `Score ${item.rating} out of 10 for ${item.title}`
                            : `No score set for ${item.title}, click to edit`
                        }
                        className="w-[88px] inline-flex items-baseline justify-between px-2 py-0.5 bg-[#F4F8FC] dark:bg-[#090E14] border border-[#9FB4C9] dark:border-[#34506E] hover:border-[#4A89DC] dark:hover:border-[#7CC4FA] transition-colors whitespace-nowrap shrink-0"
                      >
                        <span className="text-[11px] font-bold text-[#4D6C8C] dark:text-[#8FA8C2]">
                          Score
                        </span>
                        {item.rating > 0 ? (
                          <span className="text-[13px] font-extrabold tabular-nums leading-none text-[#B45309] dark:text-amber-400">
                            {item.rating}
                            <span className="text-[11px] font-bold text-[#7A6448] dark:text-amber-500/80">
                              /10
                            </span>
                          </span>
                        ) : (
                          <span className="text-[13px] font-bold tabular-nums leading-none text-[#7E92A6] dark:text-[#637C96]">
                            —
                            <span className="text-[11px] font-semibold opacity-80">/10</span>
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onWatch(item, nextEpisode)}
                        className="w-[96px] text-center px-1.5 py-0.5 text-[11px] font-bold tabular-nums bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] dark:border-[#92400E] rounded-xs text-[#2F1D00] dark:text-[#1C0F00] hover:brightness-105 whitespace-nowrap shrink-0"
                      >
                        Watch Ep {nextEpisode}
                      </button>
                      <button
                        type="button"
                        onClick={() => onEdit(item)}
                        aria-label={`Edit ${item.title}`}
                        className="w-[58px] inline-flex items-center justify-center gap-1 px-1.5 py-0.5 text-[11px] font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs text-[#1E3A56] dark:text-[#D8E6F5] hover:brightness-105 whitespace-nowrap shrink-0"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        Edit
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    key={item.anilistId}
                    className={`px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-[#EAF3FC] dark:hover:bg-[#19283B] transition-colors ${
                      idx % 2 === 0
                        ? 'bg-white dark:bg-[#0F1722]'
                        : 'bg-[#F6FAFE] dark:bg-[#121C2A]'
                    }`}
                  >
                    <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
                      <div className="p-0.5 border border-[#8FA8C2] dark:border-[#34506E] bg-white dark:bg-[#090E14] shrink-0">
                        <AnimePoster
                          src={item.coverImage}
                          alt={item.title}
                          className="w-11 h-15"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => onEdit(item)}
                            className="text-sm font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline truncate max-w-md text-left"
                          >
                            {item.title}
                          </button>
                          {item.titleRomaji && item.titleRomaji !== item.title && (
                            <span className="text-[11px] text-[#5D738A] dark:text-[#829BB5] truncate max-w-xs hidden sm:inline">
                              {item.titleRomaji}
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#42586E] dark:text-[#9FB6CE]">
                          <span className="font-bold text-[#1E4770] dark:text-[#D5E6F7]">
                            {WATCH_STATUS_LABELS[item.watchStatus]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{item.format || 'TV'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="uppercase">{item.preferredLang}</span>
                          {item.malId ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <a
                                href={`https://myanimelist.net/anime/${item.malId}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#004C99] dark:text-[#7CC4FA] underline"
                              >
                                MAL
                              </a>
                            </>
                          ) : null}
                          {airingLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-bold text-[#1F6B2E] dark:text-emerald-400">
                                {airingLabel}
                              </span>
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

                        {item.notes && (
                          <p className="mt-1 text-[11px] text-[#556B82] dark:text-[#8FA8C2] line-clamp-1">
                            {item.notes}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Progress Meter + Fixed-Width Aligned Stepper + Score + Action Buttons */}
                    <div className="flex flex-wrap sm:flex-nowrap items-center justify-end gap-2.5 shrink-0">
                      <div className="w-20 hidden xl:block bg-white dark:bg-[#090E14] border border-[#9FB4C9] dark:border-[#34506E] h-2.5 p-[1px] shrink-0">
                        <div
                          className="h-full bg-[linear-gradient(180deg,#8EC5FC_0%,#4A89DC_100%)] dark:bg-[linear-gradient(180deg,#60A5FA_0%,#2563EB_100%)]"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>

                      <div className="flex items-center bg-white dark:bg-[#090E14] border border-[#8CA2B8] dark:border-[#3A5778] shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void onStepEpisode(item.anilistId, Math.max(0, item.currentEpisode - 1))
                          }
                          disabled={item.currentEpisode <= 0}
                          aria-label={`Decrease episode for ${item.title}`}
                          className="w-6 py-1 text-center text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#DCE5EF_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border-r border-[#B2C3D4] dark:border-[#3A5778] text-[#24374A] dark:text-[#E6EEF6] disabled:opacity-35"
                        >
                          -
                        </button>
                        <span className="w-[98px] px-1 text-center text-xs font-bold tabular-nums text-[#1A2430] dark:text-[#E6EEF6] whitespace-nowrap">
                          Ep {item.currentEpisode}
                          {item.totalEpisodes > 0 ? ` / ${item.totalEpisodes}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => void onStepEpisode(item.anilistId, item.currentEpisode + 1)}
                          disabled={
                            item.totalEpisodes > 0 && item.currentEpisode >= item.totalEpisodes
                          }
                          aria-label={`Increment episode for ${item.title}`}
                          className="w-7 py-1 text-center text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#DCE5EF_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border-l border-[#B2C3D4] dark:border-[#3A5778] text-[#004C99] dark:text-[#7CC4FA] disabled:opacity-35"
                        >
                          +1
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => onEdit(item)}
                        title={
                          item.rating > 0 ? `Score ${item.rating}/10 — click to edit` : 'Click to set score'
                        }
                        aria-label={
                          item.rating > 0
                            ? `Score ${item.rating} out of 10 for ${item.title}`
                            : `No score set for ${item.title}, click to edit`
                        }
                        className="w-[102px] inline-flex items-baseline justify-between px-2.5 py-1 bg-[#F4F8FC] dark:bg-[#090E14] border border-[#9FB4C9] dark:border-[#34506E] hover:border-[#4A89DC] dark:hover:border-[#7CC4FA] transition-colors whitespace-nowrap shrink-0"
                      >
                        <span className="text-[13px] font-bold text-[#4D6C8C] dark:text-[#8FA8C2]">
                          Score
                        </span>
                        {item.rating > 0 ? (
                          <span className="text-[15px] font-extrabold tabular-nums leading-none text-[#B45309] dark:text-amber-400">
                            {item.rating}
                            <span className="text-[13px] font-bold text-[#7A6448] dark:text-amber-500/80">
                              /10
                            </span>
                          </span>
                        ) : (
                          <span className="text-[15px] font-bold tabular-nums leading-none text-[#7E92A6] dark:text-[#637C96]">
                            —
                            <span className="text-[13px] font-semibold opacity-80">/10</span>
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => onWatch(item, nextEpisode)}
                        className="w-[106px] text-center px-2 py-1.5 text-xs font-bold tabular-nums bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] dark:border-[#92400E] rounded-xs text-[#2F1D00] dark:text-[#1C0F00] hover:brightness-105 whitespace-nowrap shadow-xs shrink-0"
                      >
                        Watch Ep {nextEpisode}
                      </button>
                      <button
                        type="button"
                        onClick={() => onEdit(item)}
                        aria-label={`Edit ${item.title}`}
                        className="w-[64px] inline-flex items-center justify-center gap-1 px-2 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs text-[#1E3A56] dark:text-[#D8E6F5] hover:brightness-105 whitespace-nowrap shrink-0"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                        Edit
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Bottom Classic Portal Genre Directory */}
      {topGenres.length > 0 && (
        <section className="border border-[#B0C2D4] dark:border-[#2E4866]">
          <div className="bg-[linear-gradient(180deg,#D6DFE8_0%,#BCC9D6_100%)] dark:bg-[linear-gradient(180deg,#263950_0%,#1B293B_100%)] px-4 py-1.5 flex items-center justify-between border-b border-[#A5B7C9] dark:border-[#2E4866]">
            <span className="text-xs font-bold text-[#293B4D] dark:text-[#E2EDF8]">
              Masturbation Help Channel Genre Directory
            </span>
            <button
              type="button"
              onClick={() => {
                setFilter('all');
                setGenreFilter('');
                onSearchQueryChange('');
              }}
              className="text-[11px] font-bold text-[#004C99] dark:text-[#7CC4FA] underline"
            >
              Show All {entries.length} Titles
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 bg-white dark:bg-[#0F1722]">
            {topGenres.map((genre) => (
              <button
                key={genre}
                type="button"
                onClick={() => setGenreFilter((cur) => (cur === genre ? '' : genre))}
                className={`px-3 py-1.5 text-left text-xs border-r border-b border-[#DCE5EE] dark:border-[#213347] hover:bg-[#EDF4FB] dark:hover:bg-[#19283B] ${
                  genreFilter === genre
                    ? 'font-bold text-[#1D3B06] dark:text-[#D9F99D] bg-[#E8F3D4] dark:bg-[#1E2E14]'
                    : 'text-[#004C99] dark:text-[#7CC4FA] underline'
                }`}
              >
                {genre}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
