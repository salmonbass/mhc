import { getDisplayTitle, POPULAR_ANIME_THEMES, type AniListTag, type AnimeFilterParams } from '../lib/anilist';
import type { AniListMedia, WatchlistEntry } from '../types/anime';
import { MediaActions } from './MediaActions';
import { type FilterSelectConfig, MediaFilterShell } from './shared/MediaFilterShell';

interface FilterRandomPanelProps {
  filters: AnimeFilterParams;
  allTags: AniListTag[];
  activeFilterCount: number;
  randomPick: AniListMedia | null;
  randomLoading: boolean;
  randomEmpty: boolean;
  entryMap: Map<number, WatchlistEntry>;
  trackingId: number | null;
  resolveTargetEpisode: (media: AniListMedia, tracked?: WatchlistEntry) => number;
  onToggleItem: (key: 'genres' | 'tags', value: string) => void;
  onUpdateParam: <K extends keyof AnimeFilterParams>(key: K, value: AnimeFilterParams[K]) => void;
  onReset: () => void;
  onFindRandom: () => void;
  onDismissRandom: () => void;
  onWatchMedia: (media: AniListMedia, episode?: number) => void;
  onTrackMedia: (media: AniListMedia) => Promise<void>;
  onEditEntry: (entry: WatchlistEntry) => void;
}

export function FilterRandomPanel({
  filters,
  allTags,
  activeFilterCount,
  randomPick,
  randomLoading,
  randomEmpty,
  entryMap,
  trackingId,
  resolveTargetEpisode,
  onToggleItem,
  onUpdateParam,
  onReset,
  onFindRandom,
  onDismissRandom,
  onWatchMedia,
  onTrackMedia,
  onEditEntry,
}: FilterRandomPanelProps) {
  const selectConfigs: FilterSelectConfig[] = [
    {
      id: 'filter-format',
      label: 'Format',
      value: filters.formats?.[0] || 'ALL',
      onChange: (v) => onUpdateParam('formats', v === 'ALL' ? [] : [v]),
      options: [['ALL', 'All Formats'], ['TV', 'TV Series'], ['MOVIE', 'Movie'], ['OVA', 'OVA'], ['ONA', 'ONA'], ['SPECIAL', 'Special']],
    },
    {
      id: 'filter-status',
      label: 'Status',
      value: filters.status || 'RELEASED',
      onChange: (v) => onUpdateParam('status', v as AnimeFilterParams['status']),
      options: [['RELEASED', 'Released Only'], ['FINISHED', 'Finished Airing'], ['RELEASING', 'Currently Airing'], ['ALL', 'All (incl. Upcoming)']],
    },
    {
      id: 'filter-score',
      label: 'Min Score',
      value: String(filters.minScore || 0),
      onChange: (v) => onUpdateParam('minScore', Number(v)),
      options: [['0', 'Any Score'], ['60', '60%+'], ['70', '70%+'], ['75', '75%+'], ['80', '80%+'], ['85', '85%+']],
    },
    {
      id: 'filter-era',
      label: 'Era',
      value: filters.era || 'ALL',
      onChange: (v) => onUpdateParam('era', v as AnimeFilterParams['era']),
      options: [['ALL', 'Any Era'], ['2020s', '2020s'], ['2010s', '2010s'], ['2000s', '2000s'], ['CLASSIC', '90s & Earlier']],
    },
    {
      id: 'filter-length',
      label: 'Episode Length',
      value: filters.episodeLength || 'ALL',
      onChange: (v) => onUpdateParam('episodeLength', v as AnimeFilterParams['episodeLength']),
      options: [['ALL', 'Any Length'], ['SHORT', 'Short (1–13 eps)'], ['STANDARD', 'Standard (14–26 eps)'], ['LONG', 'Long (27+ eps)']],
    },
    {
      id: 'filter-sort',
      label: 'Sort By',
      value: filters.sort || 'POPULARITY_DESC',
      onChange: (v) => onUpdateParam('sort', v as AnimeFilterParams['sort']),
      options: [['POPULARITY_DESC', 'Most Popular'], ['SCORE_DESC', 'Highest Rated'], ['TRENDING_DESC', 'Trending'], ['START_DATE_DESC', 'Newest First'], ['FAVOURITES_DESC', 'Most Favorited']],
    },
  ];

  return (
    <MediaFilterShell
      genres={filters.genres || []}
      tags={filters.tags || []}
      popularThemes={POPULAR_ANIME_THEMES}
      allTags={allTags}
      activeFilterCount={activeFilterCount}
      selectConfigs={selectConfigs}
      themePlaceholder="Add any theme (e.g. Time Loop)..."
      themeAriaLabel="Search all AniList themes and tags"
      findButtonLabel="Find Random Anime"
      emptyMessage="No anime matched all of those parameters. Try loosening a genre, theme, or score filter."
      randomLoading={randomLoading}
      randomEmpty={randomEmpty}
      randomPick={
        randomPick
          ? {
              id: randomPick.id,
              title: getDisplayTitle(randomPick),
              coverImage: randomPick.coverImage.extraLarge || randomPick.coverImage.large || '',
              formatLabel: randomPick.format || 'TV',
              year: randomPick.seasonYear,
              countLabel: randomPick.episodes ? `${randomPick.episodes} eps` : null,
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
      onOpenRandom={() => {
        if (randomPick) onWatchMedia(randomPick, resolveTargetEpisode(randomPick, entryMap.get(randomPick.id)));
      }}
      renderRandomActions={() => {
        if (!randomPick) return null;
        const tracked = entryMap.get(randomPick.id);
        const nextEp = resolveTargetEpisode(randomPick, tracked);
        return (
          <MediaActions
            media={randomPick}
            tracked={tracked}
            nextEp={nextEp}
            tracking={trackingId === randomPick.id}
            onWatch={() => onWatchMedia(randomPick, nextEp)}
            onTrack={() => void onTrackMedia(randomPick)}
            onEdit={onEditEntry}
          />
        );
      }}
    />
  );
}
