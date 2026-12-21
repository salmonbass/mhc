import { BookOpen, Check, Plus } from 'lucide-react';
import type { AniListTag } from '../lib/anilist';
import { getMangaDisplayTitle, getMangaFormatLabel, type MangaFilterParams, POPULAR_MANGA_THEMES } from '../lib/mangaApi';
import { BTN_GOLD, BTN_SILVER, BTN_TRACKED, TAP_BTN } from '../lib/ui';
import type { AniListMangaMedia, MangaEntry } from '../types/manga';
import { type FilterSelectConfig, MediaFilterShell } from './shared/MediaFilterShell';

interface MangaFilterRandomPanelProps {
  filters: MangaFilterParams;
  allTags: AniListTag[];
  activeFilterCount: number;
  randomPick: AniListMangaMedia | null;
  randomLoading: boolean;
  randomEmpty: boolean;
  mangaByAnilistMap: Map<number, MangaEntry>;
  trackingId: number | null;
  onToggleItem: (key: 'genres' | 'tags', value: string) => void;
  onUpdateParam: <K extends keyof MangaFilterParams>(key: K, value: MangaFilterParams[K]) => void;
  onReset: () => void;
  onFindRandom: () => void;
  onDismissRandom: () => void;
  onOpenManga: (media: AniListMangaMedia) => void;
  onTrackManga: (media: AniListMangaMedia) => Promise<void>;
  onEditEntry: (entry: MangaEntry) => void;
}

export function MangaFilterRandomPanel({
  filters,
  allTags,
  activeFilterCount,
  randomPick,
  randomLoading,
  randomEmpty,
  mangaByAnilistMap,
  trackingId,
  onToggleItem,
  onUpdateParam,
  onReset,
  onFindRandom,
  onDismissRandom,
  onOpenManga,
  onTrackManga,
  onEditEntry,
}: MangaFilterRandomPanelProps) {
  const selectConfigs: FilterSelectConfig[] = [
    {
      id: 'manga-filter-origin',
      label: 'Origin / Format',
      value: filters.originFormat || 'ALL',
      onChange: (v) => onUpdateParam('originFormat', v as MangaFilterParams['originFormat']),
      options: [['ALL', 'All Formats'], ['JP', 'Manga (JP)'], ['KR', 'Manhwa (KR)'], ['CN', 'Manhua (CN)'], ['ONE_SHOT', 'One-Shot'], ['NOVEL', 'Light Novel']],
    },
    {
      id: 'manga-filter-status',
      label: 'Status',
      value: filters.status || 'RELEASED',
      onChange: (v) => onUpdateParam('status', v as MangaFilterParams['status']),
      options: [['RELEASED', 'Released Only'], ['FINISHED', 'Finished Publishing'], ['RELEASING', 'Currently Publishing'], ['ALL', 'All (incl. Upcoming)']],
    },
    {
      id: 'manga-filter-score',
      label: 'Min Score',
      value: String(filters.minScore || 0),
      onChange: (v) => onUpdateParam('minScore', Number(v)),
      options: [['0', 'Any Score'], ['60', '60%+'], ['70', '70%+'], ['75', '75%+'], ['80', '80%+'], ['85', '85%+']],
    },
    {
      id: 'manga-filter-era',
      label: 'Era',
      value: filters.era || 'ALL',
      onChange: (v) => onUpdateParam('era', v as MangaFilterParams['era']),
      options: [['ALL', 'Any Era'], ['2020s', '2020s'], ['2010s', '2010s'], ['2000s', '2000s'], ['CLASSIC', '90s & Earlier']],
    },
    {
      id: 'manga-filter-length',
      label: 'Chapter Length',
      value: filters.chapterLength || 'ALL',
      onChange: (v) => onUpdateParam('chapterLength', v as MangaFilterParams['chapterLength']),
      options: [['ALL', 'Any Length'], ['SHORT', 'Short (1–30 ch)'], ['MEDIUM', 'Medium (31–100 ch)'], ['LONG', 'Long (101+ ch)']],
    },
    {
      id: 'manga-filter-sort',
      label: 'Sort By',
      value: filters.sort || 'POPULARITY_DESC',
      onChange: (v) => onUpdateParam('sort', v as MangaFilterParams['sort']),
      options: [['POPULARITY_DESC', 'Most Popular'], ['SCORE_DESC', 'Highest Rated'], ['TRENDING_DESC', 'Trending'], ['START_DATE_DESC', 'Newest First'], ['FAVOURITES_DESC', 'Most Favorited']],
    },
  ];

  return (
    <MediaFilterShell
      compact
      genres={filters.genres || []}
      tags={filters.tags || []}
      popularThemes={POPULAR_MANGA_THEMES}
      allTags={allTags}
      activeFilterCount={activeFilterCount}
      selectConfigs={selectConfigs}
      themePlaceholder="Add any theme (e.g. Regression)..."
      themeAriaLabel="Search all AniList manga themes and tags"
      findButtonLabel="Find Random Manga"
      emptyMessage="No manga matched all of those parameters. Try loosening a genre, theme, or score filter."
      randomLoading={randomLoading}
      randomEmpty={randomEmpty}
      randomPick={
        randomPick
          ? {
              id: randomPick.id,
              title: getMangaDisplayTitle(randomPick),
              coverImage: randomPick.coverImage.extraLarge || randomPick.coverImage.large || '',
              formatLabel: getMangaFormatLabel(randomPick),
              year: randomPick.startDate?.year,
              countLabel: randomPick.chapters ? `${randomPick.chapters} ch` : null,
              averageScore: randomPick.averageScore,
              genres: randomPick.genres,
              description: randomPick.description,
            }
          : null
      }
      onToggleItem={onToggleItem}
      onClearGenres={() => onUpdateParam('genres', [])}
      onClearThemes={() => onUpdateParam('tags', [])}
      onReset={onReset}
      onFindRandom={onFindRandom}
      onDismissRandom={onDismissRandom}
      onOpenRandom={() => randomPick && onOpenManga(randomPick)}
      renderRandomActions={() => {
        if (!randomPick) return null;
        const tracked = mangaByAnilistMap.get(randomPick.id);
        return (
          <>
            <button
              type="button"
              onClick={() => onOpenManga(randomPick)}
              className={`inline-flex items-center gap-1 px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD} whitespace-nowrap`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              Read Manga
            </button>
            {tracked ? (
              <button
                type="button"
                onClick={() => onEditEntry(tracked)}
                className={`inline-flex items-center gap-1 px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_TRACKED} whitespace-nowrap tabular-nums`}
              >
                <Check className="w-3.5 h-3.5" />
                Tracked (Ch {tracked.currentChapter})
              </button>
            ) : (
              <button
                type="button"
                disabled={trackingId === randomPick.id}
                onClick={() => void onTrackManga(randomPick)}
                className={`inline-flex items-center gap-1 px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER} whitespace-nowrap`}
              >
                <Plus className="w-3.5 h-3.5" />
                {trackingId === randomPick.id ? '...' : 'Add to Library'}
              </button>
            )}
          </>
        );
      }}
    />
  );
}
