import { useMemo, useState, type ReactNode } from 'react';
import { RotateCcw, Shuffle, SlidersHorizontal } from 'lucide-react';
import { ANILIST_GENRES, type AniListTag, stripHtmlTags } from '../../lib/anilist';
import { BTN_GOLD, BTN_SILVER, INPUT_CLS, PANEL_HEADER, TAP_BTN } from '../../lib/ui';
import { AnimePoster } from '../AnimePoster';

export interface FilterSelectConfig {
  id: string;
  label: string;
  value: string;
  onChange: (val: string) => void;
  options: Array<[string, string]>;
}

interface RandomPickDisplay {
  id: number;
  title: string;
  coverImage: string;
  formatLabel: string;
  year?: number | null;
  countLabel?: string | null;
  averageScore?: number | null;
  genres: string[];
  description?: string | null;
}

interface MediaFilterShellProps {
  genres: string[];
  tags: string[];
  popularThemes: readonly string[];
  allTags: AniListTag[];
  activeFilterCount: number;
  selectConfigs: FilterSelectConfig[];
  themePlaceholder: string;
  themeAriaLabel: string;
  findButtonLabel: string;
  emptyMessage: string;
  compact?: boolean;
  randomLoading: boolean;
  randomEmpty: boolean;
  randomPick: RandomPickDisplay | null;
  onToggleItem: (key: 'genres' | 'tags', value: string) => void;
  onClearGenres: () => void;
  onClearThemes: () => void;
  onReset: () => void;
  onFindRandom: () => void;
  onDismissRandom: () => void;
  onOpenRandom: () => void;
  renderRandomActions: () => ReactNode;
}

const CHIP_INACTIVE =
  'bg-[#F4F8FC] dark:bg-[#131E2C] border-[#B8C9DA] dark:border-[#2E4866] text-[#1E3A56] dark:text-[#C7DAEE] hover:border-[#4982B8]';

export function MediaFilterShell({
  genres,
  tags,
  popularThemes,
  allTags,
  activeFilterCount,
  selectConfigs,
  themePlaceholder,
  themeAriaLabel,
  findButtonLabel,
  emptyMessage,
  compact = false,
  randomLoading,
  randomEmpty,
  randomPick,
  onToggleItem,
  onClearGenres,
  onClearThemes,
  onReset,
  onFindRandom,
  onDismissRandom,
  onOpenRandom,
  renderRandomActions,
}: MediaFilterShellProps) {
  const [themeSearch, setThemeSearch] = useState('');

  const matchingThemeSuggestions = useMemo(() => {
    const q = themeSearch.trim().toLowerCase();
    if (!q) return [];
    const selected = new Set(tags);
    const source = allTags.length > 0 ? allTags.map((t) => t.name) : [...popularThemes];
    return source.filter((name) => !selected.has(name) && name.toLowerCase().includes(q)).slice(0, 12);
  }, [allTags, popularThemes, tags, themeSearch]);

  const displayedThemeChips = useMemo(() => {
    const customSelected = tags.filter((tag) => !popularThemes.includes(tag));
    return [...customSelected, ...popularThemes];
  }, [popularThemes, tags]);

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

        <div className="flex flex-wrap items-center gap-2">
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setThemeSearch('');
                onReset();
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 ${TAP_BTN} text-[11px] font-bold ${BTN_SILVER} whitespace-nowrap`}
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={onFindRandom}
            disabled={randomLoading}
            className={`inline-flex items-center gap-1.5 px-3 py-1 ${TAP_BTN} text-xs font-bold ${BTN_GOLD} disabled:opacity-60 whitespace-nowrap shadow-xs`}
          >
            <Shuffle className={`w-3.5 h-3.5 ${randomLoading ? 'animate-spin' : ''}`} />
            {randomLoading ? 'Rolling...' : findButtonLabel}
          </button>
        </div>
      </div>

      <div className={compact ? 'p-3 space-y-2.5' : 'p-3.5 space-y-3.5'}>
        <div>
          <div className={`flex items-center justify-between ${compact ? 'mb-1' : 'mb-1.5'}`}>
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#355A82] dark:text-[#93ADC7]">Genres</span>
            {genres.length > 0 && (
              <button type="button" onClick={onClearGenres} className="text-[11px] font-bold text-[#004C99] dark:text-[#7CC4FA] underline py-1 sm:py-0">
                Clear genres
              </button>
            )}
          </div>
          <div className={`flex flex-wrap ${compact ? 'gap-1.5 sm:gap-1' : 'gap-1.5'}`}>
            {ANILIST_GENRES.map((genre) => {
              const selected = genres.includes(genre);
              return (
                <button
                  key={genre}
                  type="button"
                  onClick={() => onToggleItem('genres', genre)}
                  className={`px-2.5 sm:px-2 ${compact ? 'py-1.5 sm:py-0.5' : 'py-1.5 sm:py-1'} text-[11px] font-bold border rounded-xs transition-colors whitespace-nowrap ${
                    selected ? BTN_GOLD : CHIP_INACTIVE
                  }`}
                >
                  {genre}
                </button>
              );
            })}
          </div>
        </div>

        <div className={`${compact ? 'pt-2' : 'pt-2.5'} border-t border-[#DCE5EE] dark:border-[#213347]`}>
          <div className={`flex flex-wrap items-center justify-between gap-2 ${compact ? 'mb-1.5 sm:mb-1' : 'mb-1.5'}`}>
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#355A82] dark:text-[#93ADC7]">
              Themes &amp; Tags
            </span>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:flex-initial">
                <input
                  type="text"
                  value={themeSearch}
                  onChange={(e) => setThemeSearch(e.target.value)}
                  placeholder={themePlaceholder}
                  aria-label={themeAriaLabel}
                  className={`w-full ${compact ? 'sm:w-48 px-2.5 sm:px-2 py-1 sm:py-0.5' : 'sm:w-52 px-2.5 sm:px-2 py-1'} ${TAP_BTN} text-[11px] ${INPUT_CLS}`}
                />
                {matchingThemeSuggestions.length > 0 && (
                  <div className="absolute left-0 sm:left-auto sm:right-0 mt-1 w-full sm:w-56 max-h-52 overflow-y-auto bg-white dark:bg-[#0F1722] border border-[#6D9BC7] dark:border-[#345982] shadow-lg z-30">
                    {matchingThemeSuggestions.map((tagName) => (
                      <button
                        key={tagName}
                        type="button"
                        onClick={() => {
                          onToggleItem('tags', tagName);
                          setThemeSearch('');
                        }}
                        className="w-full text-left px-2.5 py-2.5 sm:py-1.5 text-[11px] font-bold text-[#004C99] dark:text-[#7CC4FA] hover:bg-[#EDF4FB] dark:hover:bg-[#19283B] border-b border-[#E6EEF6] dark:border-[#1E3147] last:border-b-0"
                      >
                        + {tagName}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {tags.length > 0 && (
                <button type="button" onClick={onClearThemes} className="text-[11px] font-bold text-[#004C99] dark:text-[#7CC4FA] underline whitespace-nowrap py-1 sm:py-0">
                  Clear themes
                </button>
              )}
            </div>
          </div>
          <div className={`flex flex-wrap ${compact ? 'gap-1.5 sm:gap-1' : 'gap-1.5'}`}>
            {displayedThemeChips.map((theme) => {
              const selected = tags.includes(theme);
              return (
                <button
                  key={theme}
                  type="button"
                  onClick={() => onToggleItem('tags', theme)}
                  className={`px-2.5 sm:px-2 ${compact ? 'py-1.5 sm:py-0.5' : 'py-1.5 sm:py-1'} text-[11px] font-bold border rounded-xs transition-colors whitespace-nowrap ${
                    selected
                      ? 'bg-[#D6EBAD] dark:bg-[#1E2E14] border-[#6E9E2A] dark:border-[#6FA32F] text-[#1D3B06] dark:text-[#ECFCCB]'
                      : CHIP_INACTIVE
                  }`}
                >
                  {theme}
                </button>
              );
            })}
          </div>
        </div>

        <div
          className={`${
            compact ? 'pt-2 gap-2' : 'pt-2.5 gap-2.5'
          } border-t border-[#DCE5EE] dark:border-[#213347] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6`}
        >
          {selectConfigs.map((cfg) => (
            <div key={cfg.id}>
              <label
                htmlFor={cfg.id}
                className={`block ${compact ? 'text-[10px] mb-0.5' : 'text-[11px] mb-1'} font-bold text-[#355A82] dark:text-[#93ADC7]`}
              >
                {cfg.label}
              </label>
              <select
                id={cfg.id}
                value={cfg.value}
                onChange={(e) => cfg.onChange(e.target.value)}
                className={`w-full px-2 ${compact ? 'py-1' : 'py-1.5'} ${TAP_BTN} text-xs ${INPUT_CLS}`}
              >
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
        <div className="border-t border-[#C5D5E5] dark:border-[#2A425C] bg-[#FEF2F2] dark:bg-rose-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[#991B1B] dark:text-rose-300 font-bold">{emptyMessage}</p>
          <button type="button" onClick={onReset} className={`text-xs font-bold text-[#991B1B] dark:text-rose-300 underline whitespace-nowrap ${TAP_BTN}`}>
            Reset Filters
          </button>
        </div>
      )}

      {randomPick && (
        <div className="border-t-2 border-[var(--mhc-btn-primary-border)] bg-[#FFFDF8] dark:bg-[#131E2C]">
          <div className="mhc-btn-primary border-x-0 border-t-0 px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
              <Shuffle className="w-3.5 h-3.5" />
              Random Match for Your Parameters
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onFindRandom}
                disabled={randomLoading}
                className={`inline-flex items-center gap-1 px-2.5 py-1 sm:py-0.5 ${TAP_BTN} text-[11px] font-bold mhc-btn-secondary rounded-xs hover:brightness-105`}
              >
                <Shuffle className={`w-3 h-3 ${randomLoading ? 'animate-spin' : ''}`} />
                Roll Another
              </button>
              <button
                type="button"
                onClick={onDismissRandom}
                aria-label="Close random pick"
                className={`text-[11px] font-bold underline px-1.5 ${TAP_BTN}`}
              >
                Dismiss
              </button>
            </div>
          </div>

          <div className={compact ? 'p-3 flex flex-col sm:flex-row items-start gap-3' : 'p-3.5 flex flex-col sm:flex-row items-start gap-4'}>
            <button
              type="button"
              onClick={onOpenRandom}
              className="p-0.5 bg-white dark:bg-[#090E14] border border-[#B5720C]/60 shrink-0"
            >
              <AnimePoster src={randomPick.coverImage} alt={randomPick.title} className={compact ? 'w-20 h-28' : 'w-24 h-36'} />
            </button>
            <div className="min-w-0 flex-1 space-y-1.5">
              <h3 className="text-base font-bold text-[#004C99] dark:text-[#7CC4FA]">{randomPick.title}</h3>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#4C5F73] dark:text-[#93ADC7]">
                <span>{randomPick.formatLabel}</span>
                {randomPick.year && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{randomPick.year}</span>
                  </>
                )}
                {randomPick.countLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{randomPick.countLabel}</span>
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
                <p className="text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7]">{randomPick.genres.slice(0, 6).join(' · ')}</p>
              )}
              {randomPick.description && (
                <p className="text-xs text-[#24374A] dark:text-[#C7DAEE] line-clamp-2 leading-relaxed">
                  {stripHtmlTags(randomPick.description)}
                </p>
              )}
              <div className="pt-1 flex flex-wrap items-center gap-2">{renderRandomActions()}</div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
