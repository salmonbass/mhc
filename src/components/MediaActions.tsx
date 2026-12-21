import { Check, Play, Plus } from 'lucide-react';
import { BTN_GOLD, BTN_SILVER, BTN_TRACKED, TAP_BTN } from '../lib/ui';
import type { AniListMedia, WatchlistEntry } from '../types/anime';

interface MediaActionsProps {
  media: AniListMedia;
  tracked?: WatchlistEntry;
  nextEp: number;
  tracking: boolean;
  onWatch: () => void;
  onTrack: () => void;
  onEdit: (entry: WatchlistEntry) => void;
  size?: 'xs' | 'sm' | 'md';
  fillWatch?: boolean;
  watchLabel?: string;
}

export function MediaActions({
  tracked,
  nextEp,
  tracking,
  onWatch,
  onTrack,
  onEdit,
  size = 'sm',
  fillWatch = false,
  watchLabel,
}: MediaActionsProps) {
  const isXs = size === 'xs';
  const isMd = size === 'md';
  const watchPad = isXs ? 'px-2 py-0.5 text-[11px]' : isMd ? 'px-4 py-2 text-xs' : 'px-3 py-1.5 text-xs';
  const secPad = isXs ? 'px-2 py-0.5 text-[11px]' : isMd ? 'px-3.5 py-2 text-xs' : 'px-3 py-1.5 text-xs';

  return (
    <>
      <button
        type="button"
        onClick={onWatch}
        className={`${fillWatch ? 'flex-1 justify-center ' : ''}inline-flex items-center justify-center gap-1 ${watchPad} ${TAP_BTN} font-bold ${BTN_GOLD} whitespace-nowrap`}
      >
        <Play className={`${isXs ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} fill-current`} />
        {watchLabel ?? `Watch Ep ${nextEp}`}
      </button>

      {tracked ? (
        <button
          type="button"
          onClick={() => onEdit(tracked)}
          title="Edit watchlist entry"
          className={`inline-flex items-center justify-center gap-1 ${secPad} ${TAP_BTN} font-bold ${isMd ? BTN_SILVER : BTN_TRACKED} whitespace-nowrap shrink-0 tabular-nums`}
        >
          {!isXs && <Check className={`w-3.5 h-3.5 ${isMd ? 'text-emerald-700' : ''}`} />}
          {isXs ? `Ep ${tracked.currentEpisode}` : `Tracked (Ep ${tracked.currentEpisode})`}
        </button>
      ) : (
        <button
          type="button"
          onClick={onTrack}
          disabled={tracking}
          title="Add to watchlist"
          className={`inline-flex items-center justify-center gap-1 ${secPad} ${TAP_BTN} font-bold ${BTN_SILVER} whitespace-nowrap shrink-0`}
        >
          {!isXs && <Plus className="w-3.5 h-3.5" />}
          {tracking ? '...' : isXs ? '+ Track' : 'Add to Watchlist'}
        </button>
      )}
    </>
  );
}
