import { ArrowLeft, ChevronLeft, ChevronRight, RefreshCw, Search, Sparkles, X } from 'lucide-react';
import { BTN_GOLD, BTN_GREEN, BTN_SILVER, INPUT_CLS } from '../../lib/ui';

export function DiscoverSearchBar({
  value,
  onChange,
  onSubmit,
  onClear,
  placeholder,
  ariaLabel,
  compact = false,
}: {
  value: string;
  onChange: (next: string) => void;
  onSubmit: () => void;
  onClear: () => void;
  placeholder: string;
  ariaLabel: string;
  compact?: boolean;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="flex items-center gap-1.5 bg-[#D6EBAD] dark:bg-[#1E2E14] border border-[#79AC30] dark:border-[#5D8C22] p-1 rounded-xs"
    >
      <div className={`relative ${compact ? 'w-52 sm:w-60' : 'w-56 sm:w-64'}`}>
        <Search className={`w-3.5 h-3.5 text-[#5E768E] absolute ${compact ? 'left-2' : 'left-2.5'} top-1/2 -translate-y-1/2 pointer-events-none`} />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className={`w-full ${compact ? 'pl-7 pr-6 py-1' : 'pl-8 pr-7 py-1.5'} text-xs ${INPUT_CLS}`}
        />
        {value && (
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear search"
            className={`absolute ${compact ? 'right-1.5' : 'right-2'} top-1/2 -translate-y-1/2 text-[#5E768E] hover:text-[#111]`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <button type="submit" className={`${compact ? 'px-3 py-1' : 'px-3.5 py-1.5'} text-xs font-bold ${BTN_GREEN} whitespace-nowrap shrink-0`}>
        Search
      </button>
    </form>
  );
}

export function MalSuggestedBanner({
  malConnected,
  malUsername,
  malUsernameUsed,
  topGenres,
  basedOnTitles,
  emptyFallbackText,
  defaultListTitle,
  loading,
  onOpenMalSync,
  onRefresh,
}: {
  malConnected: boolean;
  malUsername: string;
  malUsernameUsed?: string;
  topGenres: string[];
  basedOnTitles: string[];
  emptyFallbackText: string;
  defaultListTitle: string;
  loading: boolean;
  onOpenMalSync?: () => void;
  onRefresh: () => void;
}) {
  const displayUser = malUsernameUsed || malUsername;
  return (
    <div className="bg-[#F4F8FC] dark:bg-[#131E2C] border border-[#9AB0C6] dark:border-[#2E4866] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#1E4770] dark:text-[#E6EEF6]">
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FFE27D]" />
            {displayUser ? `Suggested for @${displayUser}` : defaultListTitle}
          </span>
          {malConnected ? (
            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-[#E8F3D4] dark:bg-[#1E2E14] border border-[#79AC30] dark:border-[#5D8C22] text-[#1D3B06] dark:text-[#D9F99D] rounded-xs">
              MAL Connected
            </span>
          ) : malUsername ? (
            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-[#EEF4FA] dark:bg-[#18283B] border border-[#9EB6CE] dark:border-[#365578] text-[#355A82] dark:text-[#93ADC7] rounded-xs">
              MAL Profile
            </span>
          ) : null}
        </div>
        <p className="text-[11px] text-[#4C5F73] dark:text-[#93ADC7] truncate">
          {topGenres.length
            ? `Top tastes: ${topGenres.join(', ')}${basedOnTitles.length ? ` · Inspired by ${basedOnTitles.slice(0, 2).join(', ')}` : ''}`
            : emptyFallbackText}
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {!malConnected && onOpenMalSync && (
          <button type="button" onClick={onOpenMalSync} className={`px-2.5 py-1 text-xs font-bold ${BTN_GOLD} whitespace-nowrap`}>
            {malUsername ? 'Sync MAL OAuth' : 'Link MyAnimeList'}
          </button>
        )}
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold ${BTN_SILVER} disabled:opacity-50 whitespace-nowrap`}
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh Picks
        </button>
      </div>
    </div>
  );
}

export function ActiveSearchBanner({
  query,
  backLabel,
  onClear,
}: {
  query: string;
  backLabel: string;
  onClear: () => void;
}) {
  return (
    <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9EB6CE] dark:border-[#2E4866] px-3 py-2 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <button type="button" onClick={onClear} className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold ${BTN_SILVER} whitespace-nowrap shrink-0`}>
          <ArrowLeft className="w-3.5 h-3.5" />
          {backLabel}
        </button>
        <span className="text-xs text-[#355A82] dark:text-[#93ADC7] truncate">
          Results for <strong className="text-[#111111] dark:text-white">&ldquo;{query}&rdquo;</strong>
        </span>
      </div>
    </div>
  );
}

export function CatalogSkeletonGrid({ count = 10, compact = false }: { count?: number; compact?: boolean }) {
  return (
    <div
      className={
        compact
          ? 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5'
          : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5'
      }
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="bg-white dark:bg-[#131E2C] border border-[#C2D2E2] dark:border-[#2E4866] animate-pulse">
          <div className="aspect-[3/4] bg-[#E2EAF2] dark:bg-[#1B2A3D]" />
          <div className={compact ? 'p-2 space-y-1.5' : 'p-3 space-y-2'}>
            <div className={`${compact ? 'h-3' : 'h-3.5'} w-3/4 bg-[#E2EAF2] dark:bg-[#1B2A3D]`} />
            <div className={`${compact ? 'h-2.5' : 'h-3'} w-1/2 bg-[#EEF4FA] dark:bg-[#152233]`} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function FilterPaginationBar({
  page,
  hasNext,
  onPrev,
  onNext,
}: {
  page: number;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div className="flex items-center justify-between border border-[#B8C9DA] dark:border-[#2E4866] bg-[#F4F8FC] dark:bg-[#131E2C] px-4 py-2 text-xs">
      <button type="button" onClick={onPrev} disabled={page <= 1} className={`inline-flex items-center gap-1 px-3 py-1 font-bold ${BTN_SILVER} disabled:opacity-40`}>
        <ChevronLeft className="w-3.5 h-3.5" />
        Prev Page
      </button>
      <span className="font-bold text-[#355A82] dark:text-[#93ADC7] tabular-nums">Page {page}</span>
      <button type="button" onClick={onNext} disabled={!hasNext} className={`inline-flex items-center gap-1 px-3 py-1 font-bold ${BTN_SILVER} disabled:opacity-40`}>
        Next Page
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
