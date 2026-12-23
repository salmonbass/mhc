import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, HardDrive, LayoutGrid, LayoutList, Plus, RefreshCw, Rows3, SlidersHorizontal, X } from 'lucide-react';
import { getCatalogGridClass, useAppearanceSettings } from '../lib/appearance';
import { clampChapterNum, MANGA_STATUS_LABELS } from '../lib/mangaStorage';
import { useOfflineMangaLibrary } from '../lib/offlineManga';
import { BTN_GOLD, BTN_SILVER, INPUT_CLS, PANEL_HEADER, TAP_BTN, TAP_ICON_BTN } from '../lib/ui';
import type { MangaEntry, MangaReadStatus } from '../types/manga';
import { AnimePoster } from './AnimePoster';
import { LibraryStatsGrid, LibraryStatusTabs } from './shared/LibraryShared';
import { MediaDisplayStage } from './shared/MediaDisplayStage';

interface MangaLibraryViewProps {
  entries: MangaEntry[];
  loading: boolean;
  userName?: string;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  onReadEntry: (entry: MangaEntry) => void;
  onStepChapter: (mangaKey: string, nextChapter: number) => Promise<void>;
  onEdit: (entry: MangaEntry) => void;
  onRefreshChapterTotals?: () => Promise<void>;
  syncingTotals?: boolean;
  onGoBrowse: () => void;
  onGoRepos: () => void;
}

type FilterTab = 'all' | MangaReadStatus;
type SortOption = 'updated' | 'title' | 'rating' | 'progress';
type ListLayout = 'standard' | 'condensed' | 'boxes';

const FILTER_TABS: Array<{ id: FilterTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'reading', label: 'Reading' },
  { id: 'plan_to_read', label: 'Plan to Read' },
  { id: 'completed', label: 'Completed' },
  { id: 'on_hold', label: 'On Hold' },
  { id: 'dropped', label: 'Dropped' },
];

const TODAY_FORMATTER = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

const MangaLibraryRow = memo(function MangaLibraryRow({
  item,
  idx,
  condensed,
  offlineCount = 0,
  showAltTitles,
  showProgressBars,
  showNotesAndShelves,
  onRead,
  onStepChapter,
  onEdit,
  onSelectCollection,
}: {
  item: MangaEntry;
  idx: number;
  condensed: boolean;
  offlineCount?: number;
  showAltTitles: boolean;
  showProgressBars: boolean;
  showNotesAndShelves: boolean;
  onRead: (entry: MangaEntry) => void;
  onStepChapter: (mangaKey: string, nextChapter: number) => Promise<void>;
  onEdit: (entry: MangaEntry) => void;
  onSelectCollection: (tag: string) => void;
}) {
  const rowBg =
    idx % 2 === 0
      ? 'bg-white dark:bg-[#0F1722] mhc-stage-row'
      : 'bg-[#F6FAFE] dark:bg-[#121C2A] mhc-stage-row mhc-stage-row-alt';
  const progressPct =
    item.totalChapters > 0
      ? Math.min(100, Math.round((item.currentChapter / item.totalChapters) * 100))
      : item.currentChapter > 0
        ? 50
        : 0;
  const stepBtnCls =
    'py-0.5 text-center font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#DCE5EF_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] disabled:opacity-35';
  const resumeLabel =
    item.readStatus !== 'completed' && item.resumeChapterId && (item.resumeChapterNum ?? 0) > 0
      ? `Ch ${item.resumeChapterNum}${item.resumePage && item.resumeTotalPages ? ` · p.${item.resumePage + 1}/${item.resumeTotalPages}` : ''}`
      : '';

  return (
    <div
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
              onClick={() => onRead(item)}
              className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline truncate text-left min-w-0"
            >
              {item.title}
            </button>
            <div className="hidden lg:flex items-center gap-1.5 text-[11px] text-[#5D738A] dark:text-[#8FA8C2] shrink-0 whitespace-nowrap">
              <span>{MANGA_STATUS_LABELS[item.readStatus]}</span>
              <span aria-hidden="true">·</span>
              <span>{item.format || 'MANGA'}</span>
              <span aria-hidden="true">·</span>
              <span>{item.sourceId}</span>
            </div>
          </>
        ) : (
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => onRead(item)}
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
              <span className="font-bold text-[#1E4770] dark:text-[#D5E6F7]">{MANGA_STATUS_LABELS[item.readStatus]}</span>
              <span aria-hidden="true">·</span>
              <span>{item.format || 'MANGA'}</span>
              <span aria-hidden="true">·</span>
              <span>{item.sourceId}</span>
              {item.anilistId > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <a
                    href={`https://anilist.co/manga/${item.anilistId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#004C99] dark:text-[#7CC4FA] underline"
                  >
                    AniList
                  </a>
                </>
              )}
              {resumeLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-bold tabular-nums text-[#B45309] dark:text-amber-400">{resumeLabel}</span>
                </>
              )}
              {offlineCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-0.5 font-bold tabular-nums text-[#1F6B2E] dark:text-emerald-400">
                    <HardDrive className="w-3 h-3" />
                    {offlineCount} offline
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
              className="h-full mhc-progress-fill"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}

        <div className="flex items-center border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs overflow-hidden bg-white dark:bg-[#090E14] text-xs shrink-0">
          <button
            type="button"
            onClick={() => void onStepChapter(item.mangaKey, Math.max(0, clampChapterNum(item.currentChapter - 1)))}
            disabled={item.currentChapter <= 0}
            aria-label={`Decrease chapter for ${item.title}`}
            className={`min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 ${condensed ? 'sm:px-1.5' : 'sm:px-2'} ${stepBtnCls} border-r border-[#B8C9DA] dark:border-[#34506E]`}
          >
            -
          </button>
          <span className={`${condensed ? 'px-2 text-[11px]' : 'px-2.5 text-xs'} py-0.5 font-bold tabular-nums whitespace-nowrap`}>
            Ch {item.currentChapter}
            {item.totalChapters > 0 ? `/${item.totalChapters}` : ''}
          </span>
          <button
            type="button"
            onClick={() => void onStepChapter(item.mangaKey, clampChapterNum(item.currentChapter + 1))}
            disabled={item.totalChapters > 0 && item.currentChapter >= item.totalChapters}
            aria-label={`Increase chapter for ${item.title}`}
            className={`min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 ${condensed ? 'sm:px-1.5' : 'sm:px-2'} ${stepBtnCls} border-l border-[#B8C9DA] dark:border-[#34506E]`}
          >
            +
          </button>
        </div>

        <button
          type="button"
          onClick={() => onRead(item)}
          className={`inline-flex items-center justify-center gap-1 ${TAP_BTN} ${condensed ? 'px-3 sm:px-2 py-1 sm:py-0.5 text-[11px]' : 'flex-1 sm:flex-none px-3 sm:px-2.5 py-1.5 sm:py-1 text-xs'} font-bold whitespace-nowrap shrink-0 ${BTN_GOLD}`}
        >
          <BookOpen className="w-3 h-3" />
          Read
        </button>

        <button
          type="button"
          onClick={() => onEdit(item)}
          className={`${TAP_BTN} ${condensed ? 'px-3 sm:px-2 py-1 sm:py-0.5 text-[11px]' : 'px-3 sm:px-2.5 py-1.5 sm:py-1 text-xs'} font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
        >
          Edit
        </button>
      </div>
    </div>
  );
});

export function MangaLibraryView({
  entries,
  loading,
  userName,
  searchQuery,
  onSearchQueryChange,
  onReadEntry,
  onStepChapter,
  onEdit,
  onRefreshChapterTotals,
  syncingTotals = false,
  onGoBrowse,
  onGoRepos,
}: MangaLibraryViewProps) {
  const { settings: appearance, updateSettings } = useAppearanceSettings();
  const { chapters: offlineChapters } = useOfflineMangaLibrary();
  const offlineCountBySeries = useMemo(() => {
    const map = new Map<string, number>();
    for (const ch of offlineChapters) {
      map.set(ch.mangaKey, (map.get(ch.mangaKey) || 0) + 1);
    }
    return map;
  }, [offlineChapters]);
  const [statusFilter, setStatusFilter] = useState<FilterTab>('all');
  const [genreFilter, setGenreFilter] = useState('ALL');
  const [collectionFilter, setCollectionFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<SortOption>(() => appearance.defaultListSort);
  const [layout, setLayout] = useState<ListLayout>(() => appearance.defaultMangaLayout);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [renderLimit, setRenderLimit] = useState(120);

  useEffect(() => {
    setLayout(appearance.defaultMangaLayout);
  }, [appearance.defaultMangaLayout]);

  useEffect(() => {
    setRenderLimit(120);
  }, [collectionFilter, genreFilter, layout, searchQuery, sortBy, statusFilter]);

  const handleSelectLayout = (next: ListLayout) => {
    setLayout(next);
    updateSettings({ defaultMangaLayout: next });
  };

  const handleSelectCollection = useCallback((col: string) => setCollectionFilter(col), []);

  const todayStr = useMemo(() => TODAY_FORMATTER.format(new Date()), []);
  const greeting = useMemo(() => {
    const hr = new Date().getHours();
    return hr < 12 ? 'Good Morning' : hr < 17 ? 'Good Afternoon' : 'Good Evening';
  }, []);

  const { counts, stats } = useMemo(() => {
    const c: Record<FilterTab, number> = {
      all: entries.length,
      reading: 0,
      plan_to_read: 0,
      completed: 0,
      on_hold: 0,
      dropped: 0,
    };
    let totalChaptersRead = 0;
    let ratedSum = 0;
    let ratedCount = 0;
    for (const item of entries) {
      if (item.readStatus in c) c[item.readStatus] += 1;
      totalChaptersRead += Math.max(0, item.currentChapter || 0);
      if (item.rating > 0) {
        ratedSum += item.rating;
        ratedCount += 1;
      }
    }
    return {
      counts: c,
      stats: {
        reading: c.reading,
        completed: c.completed,
        totalChaptersRead: Math.round(totalChaptersRead * 10) / 10,
        meanScore: ratedCount > 0 ? (ratedSum / ratedCount).toFixed(1) : '—',
      },
    };
  }, [entries]);

  const allCollections = useMemo(() => {
    const set = new Set<string>();
    for (const e of entries) {
      for (const col of e.collections || []) set.add(col);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [entries]);

  const allGenres = useMemo(() => {
    const set = new Set<string>();
    for (const e of entries) {
      for (const g of e.genres || []) set.add(g);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = entries.filter((e) => {
      if (statusFilter !== 'all' && e.readStatus !== statusFilter) return false;
      if (collectionFilter !== 'ALL' && !(e.collections || []).includes(collectionFilter)) return false;
      if (genreFilter !== 'ALL' && !e.genres.includes(genreFilter)) return false;
      if (q && !e.title.toLowerCase().includes(q) && !e.titleRomaji.toLowerCase().includes(q)) return false;
      return true;
    });
    list.sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'rating') return b.rating - a.rating || b.updatedAtMs - a.updatedAtMs;
      if (sortBy === 'progress') return b.currentChapter - a.currentChapter || b.updatedAtMs - a.updatedAtMs;
      return b.updatedAtMs - a.updatedAtMs;
    });
    return list;
  }, [collectionFilter, entries, genreFilter, searchQuery, sortBy, statusFilter]);

  const visibleEntries = useMemo(
    () => (filteredEntries.length > renderLimit ? filteredEntries.slice(0, renderLimit) : filteredEntries),
    [filteredEntries, renderLimit]
  );

  const firstName = userName?.trim().split(/\s+/)[0] || '';
  const hasFilters = statusFilter !== 'all' || collectionFilter !== 'ALL' || genreFilter !== 'ALL' || Boolean(searchQuery);

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-start gap-4">
        {appearance.showLibrarySidebar && (
        <aside className="hidden lg:block w-56 shrink-0 border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFC] dark:bg-[#121C2A] sticky top-4">
          <div className={`${PANEL_HEADER} px-3 py-2 flex items-center justify-between gap-2`}>
            <h2 className="text-xs font-bold">Manga Shelves</h2>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setCollectionFilter('ALL');
                  setGenreFilter('ALL');
                  onSearchQueryChange('');
                }}
                className="text-[11px] font-bold text-[#FFE27D] hover:underline"
              >
                Reset
              </button>
            )}
          </div>

          <div className="p-2 space-y-3">
            {allCollections.length > 0 && (
              <div>
                <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#5D738A] dark:text-[#829BB5]">
                  Categories
                </p>
                <div className="space-y-0.5 max-h-40 overflow-y-auto">
                  <button
                    type="button"
                    onClick={() => setCollectionFilter('ALL')}
                    className={`w-full px-2.5 py-1 text-left text-xs rounded-xs ${
                      collectionFilter === 'ALL'
                        ? 'font-bold bg-[#E6F0FA] dark:bg-[#1C2D42] text-[#004C99] dark:text-[#7CC4FA]'
                        : 'text-[#42586E] dark:text-[#9FB6CE] hover:bg-[#EAF3FC] dark:hover:bg-[#19283B]'
                    }`}
                  >
                    All Categories
                  </button>
                  {allCollections.map((col) => (
                    <button
                      key={col}
                      type="button"
                      onClick={() => setCollectionFilter(col)}
                      className={`w-full px-2.5 py-1 text-left text-xs rounded-xs truncate ${
                        collectionFilter === col
                          ? 'font-bold bg-[#E6F0FA] dark:bg-[#1C2D42] text-[#004C99] dark:text-[#7CC4FA]'
                          : 'text-[#42586E] dark:text-[#9FB6CE] hover:bg-[#EAF3FC] dark:hover:bg-[#19283B]'
                      }`}
                    >
                      {col}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {allGenres.length > 0 && (
              <div className={allCollections.length > 0 ? 'pt-2 border-t border-[#D7E1EC] dark:border-[#213347]' : ''}>
                <label
                  htmlFor="manga-genre-select"
                  className="block px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#5D738A] dark:text-[#829BB5]"
                >
                  Genre
                </label>
                <select
                  id="manga-genre-select"
                  value={genreFilter}
                  onChange={(e) => setGenreFilter(e.target.value)}
                  className={`w-full px-2 py-1 text-xs ${INPUT_CLS}`}
                >
                  <option value="ALL">All Genres</option>
                  {allGenres.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className={allCollections.length > 0 || allGenres.length > 0 ? 'pt-2 border-t border-[#D7E1EC] dark:border-[#213347] space-y-1.5' : 'space-y-1.5'}>
              <button type="button" onClick={onGoBrowse} className={`w-full px-2.5 py-1.5 text-xs font-bold ${BTN_GOLD}`}>
                Browse &amp; Search Manga
              </button>
              <button type="button" onClick={onGoRepos} className={`w-full px-2.5 py-1.5 text-xs font-bold ${BTN_SILVER}`}>
                Extensions &amp; Repos
              </button>
            </div>
          </div>
        </aside>
        )}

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
                { label: 'Currently reading', val: stats.reading },
                { label: 'Chapters read', val: stats.totalChaptersRead },
                { label: 'Completed series', val: stats.completed },
                { label: 'Mean personal score', val: stats.meanScore, accent: true },
              ]}
            />
          )}

          <div>
            <div>
              <LibraryStatusTabs tabs={FILTER_TABS} counts={counts} activeTab={statusFilter} onSelect={setStatusFilter} />
            </div>

            <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
              <div className={`${PANEL_HEADER} px-4 py-2 flex flex-wrap items-center justify-between gap-2`}>
              <div className="flex items-baseline gap-2.5">
                <h2 className="text-sm sm:text-base font-bold">
                  {firstName ? `${firstName}'s Manga Library` : 'Manga Library'}
                </h2>
              <span className="text-xs text-[#DCE7F2] dark:text-[#93ADC7] tabular-nums">
                ({filteredEntries.length}
                {filteredEntries.length !== entries.length ? ` of ${entries.length}` : ''} series)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onRefreshChapterTotals && entries.length > 0 && (
                <button
                  type="button"
                  onClick={() => void onRefreshChapterTotals()}
                  disabled={syncingTotals}
                  title="Check WeebCentral, MangaPill, MangaDex, and MAL for missing or updated chapter counts"
                  className={`inline-flex items-center gap-1 px-2.5 py-1 ${TAP_BTN} text-xs font-bold disabled:opacity-50 whitespace-nowrap ${BTN_SILVER}`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingTotals ? 'animate-spin' : ''}`} />
                  {syncingTotals ? 'Syncing Ch...' : 'Sync Ch. Totals'}
                </button>
              )}

              <button
                type="button"
                onClick={() => setMobileFiltersOpen((v) => !v)}
                className={`lg:hidden inline-flex items-center gap-1 px-2.5 py-1 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Filters
              </button>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="Sort manga library"
                className={`px-2 py-1 ${TAP_BTN} text-xs font-bold ${INPUT_CLS}`}
              >
                <option value="updated">Sort: Recently Read</option>
                <option value="title">Sort: Title (A-Z)</option>
                <option value="rating">Sort: Rating</option>
                <option value="progress">Sort: Chapter Progress</option>
              </select>

              <div className="flex items-center border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs overflow-hidden bg-white dark:bg-[#090E14]">
                {(
                  [
                    { id: 'standard', label: 'Standard', Icon: LayoutList },
                    { id: 'condensed', label: 'Compact', Icon: Rows3 },
                    { id: 'boxes', label: 'Grid', Icon: LayoutGrid },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSelectLayout(id)}
                    aria-label={`${label} view`}
                    title={`${label} view`}
                    className={`p-2 sm:p-1.5 ${TAP_ICON_BTN} transition-colors ${
                      layout === id
                        ? 'mhc-seg-active'
                        : 'text-[#355A82] dark:text-[#93ADC7] hover:bg-[#EAF3FC] dark:hover:bg-[#19283B]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                ))}
              </div>
            </div>
          </div>

          {mobileFiltersOpen && (
            <div className="lg:hidden px-3 py-2.5 border-b border-[#D7E1EC] dark:border-[#213347] bg-[#F7FAFC] dark:bg-[#131E2C] flex flex-wrap items-center gap-2">
              {allGenres.length > 0 && (
                <select
                  value={genreFilter}
                  onChange={(e) => setGenreFilter(e.target.value)}
                  className={`px-2 py-1 ${TAP_BTN} text-xs ${INPUT_CLS}`}
                >
                  <option value="ALL">All Genres</option>
                  {allGenres.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              )}
              <button type="button" onClick={onGoRepos} className={`px-2.5 py-1 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}>
                Extensions &amp; Repos
              </button>
              {hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('all');
                    setCollectionFilter('ALL');
                    setGenreFilter('ALL');
                    onSearchQueryChange('');
                  }}
                  className={`inline-flex items-center gap-1 px-2 ${TAP_BTN} text-xs font-bold text-[#991B1B] dark:text-rose-400`}
                >
                  <X className="w-3 h-3" />
                  Reset
                </button>
              )}
            </div>
          )}

          {loading && entries.length === 0 ? (
            <MediaDisplayStage className="p-8">
              <div className="mhc-stage-card bg-white/90 dark:bg-[#0F1722]/90 border border-[#C5D5E5] dark:border-[#2A425C] p-6 text-center text-xs text-[#5D738A] dark:text-[#93ADC7]">
                Loading your manga library...
              </div>
            </MediaDisplayStage>
          ) : filteredEntries.length === 0 ? (
            <MediaDisplayStage className="p-6 sm:p-10">
              <div className="mhc-stage-card bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#9AB0C6] dark:border-[#2E4866] p-8 text-center space-y-3">
                <p className="text-sm font-bold text-[#1E4770] dark:text-[#E6EEF6]">
                  {entries.length === 0 ? 'Your Manga Library is empty' : 'No manga match these filters'}
                </p>
                <p className="text-xs text-[#5D738A] dark:text-[#93ADC7] max-w-md mx-auto">
                  {entries.length === 0
                    ? 'Add manga from Browse or install Tachimanga/Keiyoushi repositories in Extensions & Repos to start reading.'
                    : 'Try clearing your search or switching to All shelves.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button type="button" onClick={onGoBrowse} className={`inline-flex items-center gap-1.5 px-4 py-2 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}>
                    <Plus className="w-3.5 h-3.5" />
                    Browse Manga
                  </button>
                  <button type="button" onClick={onGoRepos} className={`px-4 py-2 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}>
                    Manage Repositories
                  </button>
                </div>
              </div>
            </MediaDisplayStage>
          ) : layout === 'boxes' ? (
            <MediaDisplayStage className="p-4">
              <div className={getCatalogGridClass(appearance.gridDensity, 'boxes')}>
                {visibleEntries.map((item) => {
                  const offlineCount = offlineCountBySeries.get(item.mangaKey) || 0;
                  return (
                  <article
                    key={item.mangaKey}
                    className="bg-[#F6FAFE] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] flex flex-col justify-between overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => onReadEntry(item)}
                      className="relative aspect-[3/4] w-full bg-[#0B111A] overflow-hidden group text-left"
                    >
                      <AnimePoster
                        src={item.coverImage}
                        alt={item.title}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                      />
                      {offlineCount > 0 && (
                        <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-black/80 text-[#D9F99D] border border-[#5D8C22] rounded-xs tabular-nums">
                          <HardDrive className="w-2.5 h-2.5" />
                          {offlineCount}
                        </span>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent flex flex-col justify-end p-2.5">
                        <p className="text-xs font-bold text-white line-clamp-2 leading-snug">{item.title}</p>
                        <p className="mt-0.5 text-[11px] font-bold text-[#FFE27D] tabular-nums">
                          Ch {item.currentChapter}
                          {item.totalChapters > 0 ? ` / ${item.totalChapters}` : ''}
                        </p>
                      </div>
                    </button>
                    <div className="p-2 flex items-center justify-between gap-1.5 border-t border-[#D7E1EC] dark:border-[#213347]">
                      <span className="text-[11px] text-[#4C5F73] dark:text-[#93ADC7] truncate">{item.sourceId}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {appearance.showScoreBadges && item.rating > 0 && (
                          <span className="text-[11px] font-bold text-[#B45309] dark:text-amber-400 tabular-nums">
                            {item.rating}/10
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => onEdit(item)}
                          className={`px-3 py-1 sm:px-2 sm:py-0.5 ${TAP_BTN} text-[11px] font-bold shrink-0 ${BTN_SILVER}`}
                        >
                          Edit
                        </button>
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
                  <MangaLibraryRow
                    key={item.mangaKey}
                    item={item}
                    idx={idx}
                    condensed={layout === 'condensed'}
                    offlineCount={offlineCountBySeries.get(item.mangaKey) || 0}
                    showAltTitles={appearance.showAltTitles}
                    showProgressBars={appearance.showProgressBars}
                    showNotesAndShelves={appearance.showNotesAndShelves}
                    onRead={onReadEntry}
                    onStepChapter={onStepChapter}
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
          </div>
        </div>
      </div>
    </div>
  );
}
