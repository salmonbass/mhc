import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Play, SlidersHorizontal, Sparkles } from 'lucide-react';
import {
  type AniEmbedReleaseItem,
  type AniListTag,
  type AnimeFilterParams,
  type AnimeSuggestionsResult,
  type DiscoverSort,
  type SuggestedAnimeItem,
  fetchAiringAnime,
  fetchAiringAnimeByIds,
  fetchAniListTags,
  fetchDiscoverAnime,
  fetchFilteredAnime,
  fetchMalAnimeSuggestions,
  fetchRandomFilteredAnime,
  formatAiringCountdown,
  getDisplayTitle,
  getMaxAiredEpisode,
  parseAnimeReference,
  resolveAnimeFromReference,
  searchAnime,
} from '../lib/anilist';
import { getCatalogGridClass, useAppearanceSettings } from '../lib/appearance';
import { BTN_GOLD, BTN_SILVER, folderTabCls, PANEL_HEADER, TAB_BAR_CLS, TAP_BTN } from '../lib/ui';
import type { AniListMedia, WatchlistEntry } from '../types/anime';
import { AnimePoster } from './AnimePoster';
import { FilterRandomPanel } from './FilterRandomPanel';
import { MediaActions } from './MediaActions';
import {
  ActiveSearchBanner,
  CatalogSkeletonGrid,
  DiscoverSearchBar,
  FilterPaginationBar,
  HideTrackedToggle,
  MalSuggestedBanner,
} from './shared/DiscoverShared';
import { MediaDisplayStage } from './shared/MediaDisplayStage';

const HIDE_WATCHLIST_STORAGE_KEY = 'mhc_discover_hide_watchlist';

function readHideWatchlistPref(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(HIDE_WATCHLIST_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

const AIRING_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });

interface DiscoverViewProps {
  mode: 'discover' | 'airing';
  entries?: WatchlistEntry[];
  entryMap: Map<number, WatchlistEntry>;
  malConnected?: boolean;
  malUsername?: string;
  onOpenMalSync?: () => void;
  onWatchMedia: (media: AniListMedia, episode?: number) => void;
  onTrackMedia: (media: AniListMedia) => Promise<void>;
  onEditEntry: (entry: WatchlistEntry) => void;
}

type DiscoverTabId = Exclude<DiscoverSort, 'ANIEMBED_RELEASES'> | 'SUGGESTED' | 'FILTER_RANDOM';

const SORT_OPTIONS: Array<{ id: DiscoverTabId; label: string }> = [
  { id: 'TRENDING_DESC', label: 'Trending' },
  { id: 'POPULARITY_DESC', label: 'Most Popular' },
  { id: 'SCORE_DESC', label: 'Top Rated' },
  { id: 'SUGGESTED', label: 'Suggested' },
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
  entries = [],
  entryMap,
  malConnected = false,
  malUsername = '',
  onOpenMalSync,
  onWatchMedia,
  onTrackMedia,
  onEditEntry,
}: DiscoverViewProps) {
  const { settings: appearance } = useAppearanceSettings();
  const [sort, setSort] = useState<DiscoverTabId>('TRENDING_DESC');
  const [searchInput, setSearchInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [items, setItems] = useState<Array<SuggestedAnimeItem | AniEmbedReleaseItem>>([]);
  const [suggestionMeta, setSuggestionMeta] = useState<Omit<AnimeSuggestionsResult, 'items'> | null>(null);
  const [suggestRefreshNonce, setSuggestRefreshNonce] = useState(0);
  const latestEntriesRef = useRef(entries);
  latestEntriesRef.current = entries;
  const hasEntries = entries.length > 0;
  const [trackedAiringExtras, setTrackedAiringExtras] = useState<AniListMedia[]>([]);
  const [myAiringOnly, setMyAiringOnly] = useState(false);
  const [hideInWatchlist, setHideInWatchlist] = useState<boolean>(readHideWatchlistPref);
  const [selectedDay, setSelectedDay] = useState<number | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [trackingId, setTrackingId] = useState<number | null>(null);

  const toggleHideInWatchlist = useCallback(() => {
    setHideInWatchlist((prev) => {
      const next = !prev;
      if (next) setMyAiringOnly(false);
      try {
        window.localStorage.setItem(HIDE_WATCHLIST_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const [filters, setFilters] = useState<AnimeFilterParams>(DEFAULT_FILTERS);
  const [filterPage, setFilterPage] = useState(1);
  const [filterHasNext, setFilterHasNext] = useState(false);
  const [allTags, setAllTags] = useState<AniListTag[]>([]);
  const [randomPick, setRandomPick] = useState<AniListMedia | null>(null);
  const [randomLoading, setRandomLoading] = useState(false);
  const [randomEmpty, setRandomEmpty] = useState(false);

  const activeWatchlistIdsKey = useMemo(
    () =>
      entries
        .filter((e) => e.watchStatus === 'watching' || e.watchStatus === 'plan_to_watch')
        .map((e) => e.anilistId)
        .slice(0, 50)
        .sort((a, b) => a - b)
        .join(','),
    [entries]
  );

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
    if (mode !== 'airing' || !activeWatchlistIdsKey) {
      setTrackedAiringExtras([]);
      return;
    }
    let cancelled = false;
    const ids = activeWatchlistIdsKey.split(',').map(Number).filter(Boolean);
    fetchAiringAnimeByIds(ids)
      .then((list) => {
        if (!cancelled) setTrackedAiringExtras(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeWatchlistIdsKey, mode]);

  const suggestedEntriesGate = sort === 'SUGGESTED' ? hasEntries : false;

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        let results: Array<SuggestedAnimeItem | AniEmbedReleaseItem> = [];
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
        } else if (sort === 'SUGGESTED') {
          if (!malConnected && !malUsername.trim() && latestEntriesRef.current.length === 0) {
            results = [];
            if (!cancelled) {
              setSuggestionMeta({
                topGenres: [],
                basedOnTitles: [],
                usedMalSuggestions: false,
                profileCount: 0,
                malUsernameUsed: '',
              });
              setFilterHasNext(false);
            }
          } else {
            const res = await fetchMalAnimeSuggestions({
              entries: latestEntriesRef.current,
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
                usedMalSuggestions: res.usedMalSuggestions,
                profileCount: res.profileCount,
                malUsernameUsed: res.malUsernameUsed,
              });
              setFilterHasNext(false);
            }
          }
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
  }, [activeQuery, filterPage, filters, malConnected, malUsername, mode, sort, suggestRefreshNonce, suggestedEntriesGate]);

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

  const mergedAiringItems = useMemo(() => {
    if (mode !== 'airing' || activeQuery) return items;
    const byId = new Map<number, AniListMedia>();
    for (const m of items) byId.set(m.id, m);
    for (const extra of trackedAiringExtras) {
      if (!byId.has(extra.id)) byId.set(extra.id, extra);
    }
    return Array.from(byId.values());
  }, [activeQuery, items, mode, trackedAiringExtras]);

  const trackedAiringItems = useMemo(
    () => mergedAiringItems.filter((m) => entryMap.has(m.id)),
    [entryMap, mergedAiringItems]
  );

  const watchlistAlerts = useMemo(() => {
    if (mode !== 'airing' || activeQuery) return [];
    const nowSec = Math.floor(Date.now() / 1000);
    const alerts: Array<{
      media: AniListMedia;
      tracked: WatchlistEntry;
      kind: 'ready' | 'soon';
      targetEp: number;
      airingAt: number;
    }> = [];

    for (const media of trackedAiringItems) {
      const tracked = entryMap.get(media.id);
      if (!tracked || (tracked.watchStatus !== 'watching' && tracked.watchStatus !== 'plan_to_watch')) continue;
      const maxAired = getMaxAiredEpisode(media);
      const airingAt = media.nextAiringEpisode?.airingAt || 0;
      const hoursLeft = airingAt > nowSec ? (airingAt - nowSec) / 3600 : Infinity;

      if (maxAired > tracked.currentEpisode) {
        alerts.push({
          media,
          tracked,
          kind: 'ready',
          targetEp: tracked.currentEpisode + 1,
          airingAt,
        });
      } else if (hoursLeft > 0 && hoursLeft <= 24) {
        alerts.push({
          media,
          tracked,
          kind: 'soon',
          targetEp: media.nextAiringEpisode?.episode || Math.max(1, tracked.currentEpisode + 1),
          airingAt,
        });
      }
    }

    return alerts.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'ready' ? -1 : 1;
      return (a.airingAt || 0) - (b.airingAt || 0);
    });
  }, [activeQuery, entryMap, mode, trackedAiringItems]);

  const displayedAiringItems = useMemo(() => {
    if (myAiringOnly) return trackedAiringItems;
    if (hideInWatchlist) return mergedAiringItems.filter((m) => !entryMap.has(m.id));
    return mergedAiringItems;
  }, [entryMap, hideInWatchlist, mergedAiringItems, myAiringOnly, trackedAiringItems]);

  const airingSchedule = useMemo(() => {
    if (mode !== 'airing' || activeQuery) return [];
    const todayIdx = new Date().getDay();
    const buckets = new Map<number, AniListMedia[]>(Array.from({ length: 7 }, (_, i) => [(todayIdx + i) % 7, []]));
    for (const item of displayedAiringItems) {
      const airingAt = item.nextAiringEpisode?.airingAt || 0;
      if (airingAt) buckets.get(new Date(airingAt * 1000).getDay())?.push(item);
    }
    const full = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const short = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return Array.from(buckets.entries()).map(([dayIdx, list], offset) => ({
      dayIdx,
      label: offset === 0 ? `Today (${full[dayIdx]})` : offset === 1 ? `Tomorrow (${full[dayIdx]})` : full[dayIdx],
      tabLabel: offset === 0 ? 'Today' : short[dayIdx],
      items: [...list].sort((a, b) => {
        const aTracked = entryMap.has(a.id) ? 0 : 1;
        const bTracked = entryMap.has(b.id) ? 0 : 1;
        if (aTracked !== bTracked) return aTracked - bTracked;
        return (a.nextAiringEpisode?.airingAt || 0) - (b.nextAiringEpisode?.airingAt || 0);
      }),
    }));
  }, [activeQuery, displayedAiringItems, entryMap, mode]);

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

  const gridItems = useMemo(
    () => (hideInWatchlist && (mode === 'discover' || activeQuery) ? items.filter((m) => !entryMap.has(m.id)) : items),
    [activeQuery, entryMap, hideInWatchlist, items, mode]
  );

  const hiddenGridCount = useMemo(
    () => (hideInWatchlist && (mode === 'discover' || activeQuery) ? Math.max(0, items.length - gridItems.length) : 0),
    [activeQuery, gridItems.length, hideInWatchlist, items.length, mode]
  );

  const hiddenAiringCount = useMemo(
    () => (hideInWatchlist ? trackedAiringItems.length : 0),
    [hideInWatchlist, trackedAiringItems.length]
  );

  const allHiddenByFilter =
    hideInWatchlist && !loading && items.length > 0 && gridItems.length === 0 && (mode === 'discover' || Boolean(activeQuery));

  const airingAllHiddenByFilter =
    hideInWatchlist && !loading && mode === 'airing' && !activeQuery && mergedAiringItems.length > 0 && displayedAiringItems.length === 0;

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

        <DiscoverSearchBar
          value={searchInput}
          onChange={setSearchInput}
          onSubmit={() => setActiveQuery(searchInput.trim())}
          onClear={() => {
            setSearchInput('');
            setActiveQuery('');
          }}
          placeholder="Search title, AniList or MAL URL..."
          ariaLabel="Search AniList catalog"
        />
      </section>

      {mode === 'discover' && !activeQuery && (
        <div className={`${TAB_BAR_CLS} justify-between gap-2`}>
          <div className="flex flex-nowrap sm:flex-wrap items-end gap-1 overflow-x-auto no-scrollbar max-w-full">
            {SORT_OPTIONS.map((opt) => (
              <button key={opt.id} type="button" onClick={() => setSort(opt.id)} className={`inline-flex items-center gap-1.5 shrink-0 ${folderTabCls(sort === opt.id)}`}>
                {opt.id === 'SUGGESTED' && <Sparkles className="w-3 h-3" />}
                {opt.id === 'FILTER_RANDOM' && <SlidersHorizontal className="w-3 h-3" />}
                {opt.label}
              </button>
            ))}
          </div>
          {entryMap.size > 0 && (
            <HideTrackedToggle
              active={hideInWatchlist}
              label="Hide In Watchlist"
              hiddenCount={hiddenGridCount}
              onToggle={toggleHideInWatchlist}
              className="mb-1"
            />
          )}
        </div>
      )}

      {mode === 'discover' && !activeQuery && sort === 'SUGGESTED' && (
        <MalSuggestedBanner
          malConnected={malConnected}
          malUsername={malUsername}
          malUsernameUsed={suggestionMeta?.malUsernameUsed}
          topGenres={suggestionMeta?.topGenres || []}
          basedOnTitles={suggestionMeta?.basedOnTitles || []}
          defaultListTitle="Suggested From Your List"
          emptyFallbackText={
            suggestionMeta?.usedMalSuggestions
              ? 'Personalized directly from your MyAnimeList profile.'
              : 'Personalized from your rated and completed MyAnimeList anime.'
          }
          loading={loading}
          onOpenMalSync={onOpenMalSync}
          onRefresh={() => setSuggestRefreshNonce((n) => n + 1)}
        />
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
              const excludeIds = hideInWatchlist && entryMap.size > 0 ? new Set(entryMap.keys()) : undefined;
              const pick = await fetchRandomFilteredAnime(filters, randomPick?.id, excludeIds);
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
        <ActiveSearchBanner
          query={activeQuery}
          backLabel={`Back to ${mode === 'airing' ? 'Airing Schedule' : 'Discover'}`}
          onClear={() => {
            setSearchInput('');
            setActiveQuery('');
          }}
          rightSlot={
            entryMap.size > 0 ? (
              <HideTrackedToggle
                active={hideInWatchlist}
                label="Hide In Watchlist"
                hiddenCount={hiddenGridCount}
                onToggle={toggleHideInWatchlist}
              />
            ) : undefined
          }
        />
      )}

      {mode === 'airing' && !activeQuery && !loading && watchlistAlerts.length > 0 && (
        <section className="border border-[#79AC30] dark:border-[#5D8C22] bg-[#F3FAE6] dark:bg-[#172510]">
          <div className="bg-[linear-gradient(180deg,#E8F3D4_0%,#D0E6A8_100%)] dark:bg-[linear-gradient(180deg,#2C4716_0%,#1F3310_100%)] px-3.5 py-1.5 border-b border-[#8DBA47] dark:border-[#496F1C] flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D3B06] dark:text-[#ECFCCB]">
              <Bell className="w-3.5 h-3.5" />
              Watchlist Airing Alerts ({watchlistAlerts.length})
            </span>
          </div>
          <div className="p-2.5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {watchlistAlerts.slice(0, 9).map(({ media, tracked, kind, targetEp, airingAt }) => {
              const title = getDisplayTitle(media);
              return (
                <div
                  key={media.id}
                  className="bg-white dark:bg-[#0F1722] border border-[#B2D18A] dark:border-[#3A5A20] p-2 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] truncate">{title}</p>
                    <p className="text-[11px] tabular-nums mt-0.5">
                      {kind === 'ready' ? (
                        <span className="font-bold text-[#1F6B2E] dark:text-emerald-400">
                          Ep {targetEp} aired · unwatched
                        </span>
                      ) : (
                        <span className="font-bold text-[#B45309] dark:text-amber-400">
                          Ep {targetEp} airs in {formatAiringCountdown(airingAt)}
                        </span>
                      )}
                      <span className="text-[#5D738A] dark:text-[#93ADC7]"> · Logged {tracked.currentEpisode}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onWatchMedia(media, kind === 'ready' ? targetEp : Math.max(1, tracked.currentEpisode || 1))}
                    className={`px-2.5 py-1 ${TAP_BTN} text-[11px] font-bold shrink-0 ${kind === 'ready' ? BTN_GOLD : BTN_SILVER}`}
                  >
                    {kind === 'ready' ? `Watch Ep ${targetEp}` : 'Open'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {mode === 'airing' && !activeQuery && !loading && (
        <div className={`${TAB_BAR_CLS} justify-between gap-2`}>
          <div className="flex flex-nowrap sm:flex-wrap items-end gap-1 overflow-x-auto no-scrollbar max-w-full">
            <button type="button" onClick={() => setSelectedDay('all')} className={`shrink-0 ${folderTabCls(selectedDay === 'all')}`}>
              All Days ({displayedAiringItems.length})
            </button>
            {airingSchedule.map((g) => (
              <button key={g.dayIdx} type="button" onClick={() => setSelectedDay(g.dayIdx)} className={`shrink-0 ${folderTabCls(selectedDay === g.dayIdx)}`}>
                {g.tabLabel} ({g.items.length})
              </button>
            ))}
          </div>
          {entryMap.size > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 mb-1">
              {trackedAiringItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMyAiringOnly((v) => {
                      const next = !v;
                      if (next) {
                        setHideInWatchlist(false);
                        try {
                          window.localStorage.setItem(HIDE_WATCHLIST_STORAGE_KEY, 'false');
                        } catch {
                          // Ignore storage errors
                        }
                      }
                      return next;
                    });
                  }}
                  className={`px-2.5 py-1 ${TAP_BTN} text-xs font-bold border rounded-xs whitespace-nowrap ${
                    myAiringOnly
                      ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] border-[#79AC30] dark:border-[#5D8C22] text-[#1D3B06] dark:text-[#D9F99D]'
                      : BTN_SILVER
                  }`}
                >
                  My Airing Only ({trackedAiringItems.length})
                </button>
              )}
              <HideTrackedToggle
                active={hideInWatchlist}
                label="Hide In Watchlist"
                hiddenCount={hiddenAiringCount}
                onToggle={toggleHideInWatchlist}
              />
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="bg-[#FEF2F2] dark:bg-rose-950/40 border border-[#FCA5A5] dark:border-rose-700/60 p-4 text-xs text-[#991B1B] dark:text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <MediaDisplayStage framedWhenActive>
          <CatalogSkeletonGrid count={10} />
        </MediaDisplayStage>
      ) : gridItems.length === 0 || airingAllHiddenByFilter ? (
        <MediaDisplayStage framedWhenActive>
          <div className="mhc-stage-card bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#9AB0C6] dark:border-[#2E4866] p-6 sm:p-10 text-center space-y-3">
            <h3 className="text-base font-bold text-[#1E4770] dark:text-[#E6EEF6]">
              {allHiddenByFilter || airingAllHiddenByFilter
                ? 'All results are already in your watchlist'
                : mode === 'discover' && sort === 'SUGGESTED' && !activeQuery
                  ? 'No MAL suggestions ready yet'
                  : 'No anime found'}
            </h3>
            <p className="text-xs text-[#4C5F73] dark:text-[#93ADC7] max-w-md mx-auto">
              {allHiddenByFilter || airingAllHiddenByFilter
                ? `${hiddenGridCount || hiddenAiringCount} title${(hiddenGridCount || hiddenAiringCount) === 1 ? ' is' : 's are'} hidden by the Hide In Watchlist filter.${filterHasNext && sort === 'FILTER_RANDOM' && !activeQuery ? ' Try the next page or show tracked anime.' : ''}`
                : mode === 'discover' && sort === 'SUGGESTED' && !activeQuery
                  ? malConnected || malUsername
                    ? 'Your MyAnimeList profile does not have enough rated or completed anime yet. Track a few series or refresh picks.'
                    : 'Connect your MyAnimeList profile to get anime recommendations tailored to your ratings and favorite genres.'
                  : 'Try a different title, Romaji spelling, or paste an AniList or MyAnimeList URL.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {(allHiddenByFilter || airingAllHiddenByFilter) && (
                <button
                  type="button"
                  onClick={toggleHideInWatchlist}
                  className={`px-4 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
                >
                  Show In Watchlist
                </button>
              )}
              {mode === 'discover' && sort === 'SUGGESTED' && !activeQuery && !malConnected && onOpenMalSync && (
                <button
                  type="button"
                  onClick={onOpenMalSync}
                  className={`px-4 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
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
                  className={`px-4 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
                >
                  Reset search
                </button>
              )}
            </div>
          </div>
        </MediaDisplayStage>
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
                <MediaDisplayStage
                  className={`p-2.5 ${appearance.bgThemePreset === 'default' ? 'bg-white dark:bg-[#0F1722]' : ''}`}
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {group.items.map((media) => {
                      const title = getDisplayTitle(media);
                      const tracked = entryMap.get(media.id);
                      const nextEp = resolveTargetEpisode(media, tracked);
                      const airingAt = media.nextAiringEpisode?.airingAt || 0;
                      const timeText = airingAt ? AIRING_TIME_FORMATTER.format(new Date(airingAt * 1000)) : '';
                      return (
                        <div
                          key={media.id}
                          className={`p-2 flex items-center gap-2.5 transition-colors ${
                            tracked
                              ? 'bg-[#F3FAE6] dark:bg-[#172510] border border-[#79AC30] dark:border-[#5D8C22]'
                              : 'mhc-stage-card bg-[#F6FAFE] dark:bg-[#131E2C] border border-[#B8C9DA] dark:border-[#2B435F] hover:border-[#4982B8] dark:hover:border-[#5D9AD4]'
                          }`}
                        >
                          <button type="button" onClick={() => onWatchMedia(media, nextEp)} className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
                            <AnimePoster src={media.coverImage.large || media.coverImage.extraLarge || ''} alt={title} className="w-10 h-14" />
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <button type="button" onClick={() => onWatchMedia(media, nextEp)} className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline truncate text-left flex-1">
                                {title}
                              </button>
                              {tracked && (
                                <span className="px-1 py-0.5 text-[9px] font-bold bg-[#E8F3D4] dark:bg-[#1E2E14] border border-[#79AC30] dark:border-[#5D8C22] text-[#1D3B06] dark:text-[#D9F99D] rounded-xs shrink-0">
                                  In List
                                </span>
                              )}
                            </div>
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
                </MediaDisplayStage>
              )}
            </section>
          ))}
        </div>
      ) : (
        <MediaDisplayStage framedWhenActive>
          <div className={getCatalogGridClass(appearance.gridDensity, 'anime')}>
          {gridItems.map((media) => {
            const title = getDisplayTitle(media);
            const tracked = entryMap.get(media.id);
            const nextEp = resolveTargetEpisode(media, tracked);
            return (
              <article key={media.id} className="bg-white dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] flex flex-col hover:border-[#4982B8] dark:hover:border-[#5D9AD4] transition-colors">
                <button type="button" onClick={() => onWatchMedia(media, nextEp)} className="group relative aspect-[3/4] w-full overflow-hidden text-left border-b border-[#D7E1EC] dark:border-[#213347]">
                  <AnimePoster src={media.coverImage.extraLarge || media.coverImage.large || ''} alt={title} className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]" />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 sm:via-transparent to-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-end p-2.5">
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[#FFE27D] drop-shadow-xs">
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
                      {appearance.showScoreBadges && media.averageScore ? (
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
                    {sort === 'SUGGESTED' && !activeQuery && 'suggestionReason' in media && media.suggestionReason && (
                      <p
                        title={media.suggestionReason}
                        className="mt-1 text-[10px] font-medium text-[#2A6298] dark:text-[#7CC4FA] truncate"
                      >
                        {media.suggestionReason}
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
      </MediaDisplayStage>
      )}

      {mode === 'discover' && !activeQuery && sort === 'FILTER_RANDOM' && !loading && (filterPage > 1 || filterHasNext) && (
        <FilterPaginationBar
          page={filterPage}
          hasNext={filterHasNext}
          onPrev={() => setFilterPage((p) => Math.max(1, p - 1))}
          onNext={() => setFilterPage((p) => p + 1)}
        />
      )}
    </div>
  );
}
