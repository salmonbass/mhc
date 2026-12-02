import { useMemo, useState } from 'react';
import { RotateCcw, Shuffle, SlidersHorizontal } from 'lucide-react';
import {
  ANILIST_GENRES,
  type AniListTag,
  type AnimeFilterParams,
  POPULAR_ANIME_THEMES,
  getDisplayTitle,
  stripHtmlTags,
} from '../lib/anilist';
import { BTN_GOLD, BTN_SILVER, INPUT_CLS, PANEL_HEADER } from '../lib/ui';
import type { AniListMedia, WatchlistEntry } from '../types/anime';
import { AnimePoster } from './AnimePoster';
import { MediaActions } from './MediaActions';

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
  const [themeSearch, setThemeSearch] = useState('');

  const matchingThemeSuggestions = useMemo(() => {
    const q = themeSearch.trim().toLowerCase();
    if (!q) return [];
    const selected = new Set(filters.tags || []);
    const source = allTags.length > 0 ? allTags.map((t) => t.name) : [...POPULAR_ANIME_THEMES];
    return source.filter((name) => !selected.has(name) && name.toLowerCase().includes(q)).slice(0, 12);
  }, [allTags, filters.tags, themeSearch]);

  const displayedThemeChips = useMemo(() => {
    const customSelected = (filters.tags || []).filter((tag) => !(POPULAR_ANIME_THEMES as readonly string[]).includes(tag));
    return [...customSelected, ...POPULAR_ANIME_THEMES];
  }, [filters.tags]);

  const selectConfigs: Array<{
    id: string;
    label: string;
    value: string;
    onChange: (val: string) => void;
    options: Array<[string, string]>;
  }> = [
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

  const chipInactive =
    'bg-[#F4F8FC] dark:bg-[#131E2C] border-[#B8C9DA] dark:border-[#2E4866] text-[#1E3A56] dark:text-[#C7DAEE] hover:border-[#4982B8]';

  return (
    <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
      <div className={`${PANEL_HEADER} px-3.5 py-2 flex flex-wrap items-center justify-between gap-2`}>
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-[#FFE27D]" />
          <h2 className="text-xs sm:text-sm font-bold">Filter by Genre, Theme &amp; Parameters</h2>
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
              onClick={() => {
                setThemeSearch('');
                onReset();
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold ${BTN_SILVER} whitespace-nowrap`}
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={onFindRandom}
            disabled={randomLoading}
            className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold ${BTN_GOLD} disabled:opacity-60 whitespace-nowrap shadow-xs`}
          >
            <Shuffle className={`w-3.5 h-3.5 ${randomLoading ? 'animate-spin' : ''}`} />
            {randomLoading ? 'Rolling...' : 'Find Random Anime'}
          </button>
        </div>
      </div>

      <div className="p-3.5 space-y-3.5">
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#355A82] dark:text-[#93ADC7]">Genres</span>
            {(filters.genres?.length || 0) > 0 && (
              <button type="button" onClick={() => onUpdateParam('genres', [])} className="text-[11px] font-bold text-[#004C99] dark:text-[#7CC4FA] underline">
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
                  onClick={() => onToggleItem('genres', genre)}
                  className={`px-2 py-1 text-[11px] font-bold border rounded-xs transition-colors whitespace-nowrap ${selected ? BTN_GOLD : chipInactive}`}
                >
                  {genre}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-2.5 border-t border-[#DCE5EE] dark:border-[#213347]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#355A82] dark:text-[#93ADC7]">Themes &amp; Tags</span>
            <div className="flex items-center gap-2">
              <div className="relative">
                <input
                  type="text"
                  value={themeSearch}
                  onChange={(e) => setThemeSearch(e.target.value)}
                  placeholder="Add any theme (e.g. Time Loop)..."
                  aria-label="Search all AniList themes and tags"
                  className={`w-52 px-2 py-1 text-[11px] ${INPUT_CLS}`}
                />
                {matchingThemeSuggestions.length > 0 && (
                  <div className="absolute right-0 mt-1 w-56 max-h-48 overflow-y-auto bg-white dark:bg-[#0F1722] border border-[#6D9BC7] dark:border-[#345982] shadow-lg z-30">
                    {matchingThemeSuggestions.map((tagName) => (
                      <button
                        key={tagName}
                        type="button"
                        onClick={() => {
                          onToggleItem('tags', tagName);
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
                <button type="button" onClick={() => onUpdateParam('tags', [])} className="text-[11px] font-bold text-[#004C99] dark:text-[#7CC4FA] underline">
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
                  onClick={() => onToggleItem('tags', theme)}
                  className={`px-2 py-1 text-[11px] font-bold border rounded-xs transition-colors whitespace-nowrap ${
                    selected ? 'bg-[#D6EBAD] dark:bg-[#1E2E14] border-[#6E9E2A] dark:border-[#6FA32F] text-[#1D3B06] dark:text-[#ECFCCB]' : chipInactive
                  }`}
                >
                  {theme}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-2.5 border-t border-[#DCE5EE] dark:border-[#213347] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {selectConfigs.map((cfg) => (
            <div key={cfg.id}>
              <label htmlFor={cfg.id} className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1">
                {cfg.label}
              </label>
              <select id={cfg.id} value={cfg.value} onChange={(e) => cfg.onChange(e.target.value)} className={`w-full px-2 py-1.5 text-xs ${INPUT_CLS}`}>
                {cfg.options.map(([val, text]) => (
                  <option key={val} value={val}>
                    {text}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </div>

      {randomEmpty && (
        <div className="border-t border-[#C5D5E5] dark:border-[#2A425C] bg-[#FEF2F2] dark:bg-rose-950/30 px-4 py-3 flex items-center justify-between gap-3">
          <p className="text-xs text-[#991B1B] dark:text-rose-300 font-bold">
            No anime matched all of those parameters. Try loosening a genre, theme, or score filter.
          </p>
          <button type="button" onClick={onReset} className="text-xs font-bold text-[#991B1B] dark:text-rose-300 underline whitespace-nowrap">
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
                onClick={onFindRandom}
                disabled={randomLoading}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-bold bg-white/90 dark:bg-[#1C1917] border border-[#B5720C] text-[#2F1D00] dark:text-[#FDE68A] rounded-xs hover:brightness-105"
              >
                <Shuffle className={`w-3 h-3 ${randomLoading ? 'animate-spin' : ''}`} />
                Roll Another
              </button>
              <button type="button" onClick={onDismissRandom} aria-label="Close random pick" className="text-[11px] font-bold text-[#2F1D00] dark:text-[#FDE68A] underline">
                Dismiss
              </button>
            </div>
          </div>

          <div className="p-3.5 flex flex-col sm:flex-row items-start gap-4">
            <button
              type="button"
              onClick={() => onWatchMedia(randomPick, resolveTargetEpisode(randomPick, entryMap.get(randomPick.id)))}
              className="p-0.5 bg-white dark:bg-[#090E14] border border-[#B5720C]/60 shrink-0"
            >
              <AnimePoster src={randomPick.coverImage.extraLarge || randomPick.coverImage.large || ''} alt={getDisplayTitle(randomPick)} className="w-24 h-36" />
            </button>
            <div className="min-w-0 flex-1 space-y-1.5">
              <h3 className="text-base font-bold text-[#004C99] dark:text-[#7CC4FA]">{getDisplayTitle(randomPick)}</h3>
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
                    <span className="tabular-nums font-bold text-[#B45309] dark:text-amber-400">{randomPick.averageScore}% score</span>
                  </>
                )}
              </div>
              {randomPick.genres.length > 0 && (
                <p className="text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7]">{randomPick.genres.slice(0, 6).join(' · ')}</p>
              )}
              {randomPick.description && (
                <p className="text-xs text-[#24374A] dark:text-[#C7DAEE] line-clamp-2 leading-relaxed">{stripHtmlTags(randomPick.description)}</p>
              )}
              <div className="pt-1 flex flex-wrap items-center gap-2">
                {(() => {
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
                })()}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
