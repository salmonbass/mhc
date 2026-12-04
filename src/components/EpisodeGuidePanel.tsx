import { memo, useEffect, useMemo, useState } from 'react';
import { LayoutGrid, List } from 'lucide-react';
import { BTN_SILVER, INPUT_CLS, PANEL_HEADER, SEG_GROUP, segBtn } from '../lib/ui';
import type { EpisodeGuideResponse } from '../types/anime';

interface EpisodeGuidePanelProps {
  currentEpisode: number;
  totalEpisodes: number;
  maxAiredEpisode: number;
  watchedThroughEpisode: number;
  hasTrackedEntry: boolean;
  offlineEpNumbers: Set<number>;
  episodeGuide: EpisodeGuideResponse | null;
  loadingGuide: boolean;
  onSelectEpisode: (ep: number) => void;
}

export const EpisodeGuidePanel = memo(function EpisodeGuidePanel({
  currentEpisode,
  totalEpisodes,
  maxAiredEpisode,
  watchedThroughEpisode,
  hasTrackedEntry,
  offlineEpNumbers,
  episodeGuide,
  loadingGuide,
  onSelectEpisode,
}: EpisodeGuidePanelProps) {
  const [episodeViewMode, setEpisodeViewMode] = useState<'grid' | 'titles'>('grid');
  const [jumpEpisodeInput, setJumpEpisodeInput] = useState(String(currentEpisode));

  useEffect(() => {
    setJumpEpisodeInput(String(currentEpisode));
  }, [currentEpisode]);

  const episodeList = useMemo(() => {
    const upper =
      totalEpisodes > 0
        ? Math.min(totalEpisodes, Math.max(120, currentEpisode + 24))
        : Math.max(currentEpisode, maxAiredEpisode, 24);
    return Array.from({ length: upper }, (_, idx) => idx + 1);
  }, [currentEpisode, maxAiredEpisode, totalEpisodes]);

  return (
    <section className="border border-[#9AB0C6] dark:border-[#2E4866]">
      <div className={`${PANEL_HEADER} px-4 py-2 flex flex-wrap items-center justify-between gap-3`}>
        <div>
          <h2 className="text-sm font-bold">Episodes</h2>
          <p className="text-[11px] text-[#DCE7F2] dark:text-[#93ADC7]">
            {hasTrackedEntry
              ? `Logged through episode ${watchedThroughEpisode}`
              : 'Select an episode to stream or play offline'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className={SEG_GROUP} role="group" aria-label="Episode view mode">
            <button
              type="button"
              onClick={() => setEpisodeViewMode('grid')}
              className={`inline-flex items-center gap-1 ${segBtn(episodeViewMode === 'grid')}`}
            >
              <LayoutGrid className="w-3 h-3" />
              Grid
            </button>
            <button
              type="button"
              onClick={() => setEpisodeViewMode('titles')}
              className={`inline-flex items-center gap-1 ${segBtn(episodeViewMode === 'titles')}`}
            >
              <List className="w-3 h-3" />
              Titles
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSelectEpisode(Math.max(1, Number(jumpEpisodeInput) || 1));
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="number"
              min={1}
              max={totalEpisodes > 0 ? totalEpisodes : 5000}
              value={jumpEpisodeInput}
              onChange={(e) => setJumpEpisodeInput(e.target.value)}
              aria-label="Jump to episode number"
              className={`w-20 px-2 py-1 text-xs font-bold tabular-nums ${INPUT_CLS}`}
            />
            <button type="submit" className={`px-3 py-1 text-xs font-bold whitespace-nowrap ${BTN_SILVER}`}>
              Go to Ep
            </button>
          </form>
        </div>
      </div>

      <div className="p-4 bg-white dark:bg-[#0F1722] space-y-3">
        {episodeViewMode === 'titles' ? (
          <div className="max-h-72 overflow-y-auto border border-[#C5D5E5] dark:border-[#2E4866] divide-y divide-[#D7E1EC] dark:divide-[#213347]">
            {episodeList.map((ep) => {
              const isPlaying = ep === currentEpisode;
              const isWatched = hasTrackedEntry && ep <= watchedThroughEpisode;
              const isSavedOffline = offlineEpNumbers.has(ep);
              const guideItem = episodeGuide?.episodes?.[ep];
              return (
                <button
                  key={ep}
                  type="button"
                  onClick={() => onSelectEpisode(ep)}
                  className={`w-full text-left px-3 py-2 flex items-center justify-between gap-3 transition-colors ${
                    isPlaying
                      ? 'bg-[#FFF7E0] dark:bg-[#2A2008]'
                      : isWatched
                        ? 'bg-[#F4FAEB] dark:bg-[#131F10] hover:bg-[#EAF5D8] dark:hover:bg-[#1B2B16]'
                        : 'bg-white dark:bg-[#0F1722] hover:bg-[#EAF3FC] dark:hover:bg-[#19283B]'
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2.5 flex-1">
                    <span
                      className={`w-12 shrink-0 text-xs font-bold tabular-nums ${
                        isPlaying
                          ? 'text-[#B45309] dark:text-[#FFE27D]'
                          : 'text-[#1E4770] dark:text-[#7CC4FA]'
                      }`}
                    >
                      Ep {ep}
                    </span>
                    <span className="text-xs font-medium text-[#1A2430] dark:text-[#E6EEF6] truncate">
                      {guideItem?.title || (loadingGuide ? 'Loading episode title...' : `Episode ${ep}`)}
                    </span>
                    {guideItem?.airDate && (
                      <span className="hidden md:inline text-[11px] text-[#5D738A] dark:text-[#7A96B3] tabular-nums shrink-0">
                        {guideItem.airDate.slice(0, 10)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isSavedOffline && (
                      <span className="px-1.5 py-0.5 text-[10px] font-bold bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border border-[#79AC30] dark:border-[#5D8C22] rounded-xs">
                        Offline
                      </span>
                    )}
                    {isPlaying ? (
                      <span className="text-[10px] font-bold uppercase text-[#B45309] dark:text-[#FFE27D]">
                        Playing
                      </span>
                    ) : isWatched ? (
                      <span className="text-[10px] font-bold uppercase text-[#1F6B2E] dark:text-emerald-400">
                        Watched
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-6 sm:grid-cols-10 md:grid-cols-12 gap-1.5 max-h-60 overflow-y-auto pr-1">
            {episodeList.map((ep) => {
              const isPlaying = ep === currentEpisode;
              const isWatched = hasTrackedEntry && ep <= watchedThroughEpisode;
              const isSavedOffline = offlineEpNumbers.has(ep);
              const guideItem = episodeGuide?.episodes?.[ep];
              const tooltipParts = [`Episode ${ep}`];
              if (guideItem?.title) tooltipParts.push(guideItem.title);
              if (isSavedOffline) tooltipParts.push('(Saved Offline)');

              return (
                <button
                  key={ep}
                  type="button"
                  onClick={() => onSelectEpisode(ep)}
                  title={tooltipParts.join(' · ')}
                  className={`relative py-1.5 text-xs font-bold tabular-nums border rounded-xs transition-colors ${
                    isPlaying
                      ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] border-[#B5720C] text-[#2F1D00]'
                      : isWatched
                        ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30] dark:border-[#5D8C22]'
                        : 'bg-[#F4F8FC] dark:bg-[#131E2C] text-[#1E4770] dark:text-[#C7DAEE] border-[#B8C9DA] dark:border-[#2E4866] hover:border-[#4982B8]'
                  }`}
                >
                  {ep}
                  {isSavedOffline && (
                    <span
                      aria-label="Downloaded offline"
                      className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-[#15803D] dark:bg-emerald-400"
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {totalEpisodes > episodeList.length && (
          <p className="text-xs text-[#4C5F73] dark:text-[#93ADC7]">
            Showing episodes 1–{episodeList.length}. Use the Go to Ep input above for episodes up to{' '}
            <span className="font-bold tabular-nums">{totalEpisodes}</span>.
          </p>
        )}
      </div>
    </section>
  );
});
