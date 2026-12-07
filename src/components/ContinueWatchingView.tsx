import { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  HardDrive,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import {
  cancelOfflineDownload,
  cancelOfflineQueueItem,
  clearAllOfflineEpisodes,
  clearOfflineQueue,
  deleteOfflineEpisode,
  exportOfflineMp4File,
  formatByteSize,
  type OfflineEpisodeMeta,
  useOfflineLibrary,
} from '../lib/offlineVideo';
import {
  dismissFromRecentlyWatched,
  formatTimestamp,
  getNextEpisodeForEntry,
  getSavedEpisodeSeconds,
  loadDismissedRecentMap,
  loadEpisodeProgressMap,
  loadRecentlyWatchedMap,
  WATCH_STATUS_LABELS,
} from '../lib/storage';
import { BTN_GOLD, BTN_SILVER, PANEL_HEADER } from '../lib/ui';
import type { EpisodeProgressRecord, WatchlistEntry } from '../types/anime';
import { AnimePoster } from './AnimePoster';

interface ContinueWatchingViewProps {
  entries: WatchlistEntry[];
  userName?: string;
  onWatchEntry: (entry: WatchlistEntry, episode: number) => void;
  onWatchOffline?: (meta: OfflineEpisodeMeta) => void;
  onDismissContinueWatching?: (anilistId: number, recencyMs?: number) => Promise<void>;
  onGoDiscover: () => void;
}

export function ContinueWatchingView({
  entries,
  userName,
  onWatchEntry,
  onWatchOffline,
  onDismissContinueWatching,
  onGoDiscover,
}: ContinueWatchingViewProps) {
  const [expandContinue, setExpandContinue] = useState(false);
  const [dismissedTick, setDismissedTick] = useState(0);
  const recentRowRef = useRef<HTMLDivElement | null>(null);
  const { episodes: offlineEpisodes, tasks: downloadTasks, queue: downloadQueue } = useOfflineLibrary();

  const totalOfflineBytes = useMemo(
    () => offlineEpisodes.reduce((sum, ep) => sum + (ep.byteSize || 0), 0),
    [offlineEpisodes]
  );

  const recentlyWatchedCards = useMemo(() => {
    const recentMap = loadRecentlyWatchedMap();
    const epProgressMap = loadEpisodeProgressMap();
    const dismissedMap = loadDismissedRecentMap();

    const latestByShow = new Map<number, EpisodeProgressRecord>();
    for (const rec of Object.values(epProgressMap)) {
      const prev = latestByShow.get(rec.anilistId);
      if (!prev || rec.updatedAtMs > prev.updatedAtMs) latestByShow.set(rec.anilistId, rec);
    }

    return entries
      .map((item) => {
        const recent = recentMap[item.anilistId];
        const epProg = latestByShow.get(item.anilistId);
        const hasCloudResume = (item.resumeSeconds ?? 0) >= 5 && (item.resumeEpisode ?? 0) > 0;
        if (!recent && !epProg && !hasCloudResume) return null;

        const recencyMs = Math.max(
          recent?.watchedAtMs || 0,
          epProg?.updatedAtMs || 0,
          hasCloudResume ? item.updatedAtMs : 0
        );
        const dismissedAt = dismissedMap[item.anilistId] || 0;
        if (dismissedAt > 0 && dismissedAt >= recencyMs) return null;

        const midEp = epProg?.episode || (hasCloudResume ? item.resumeEpisode || 0 : 0);
        const nextEp =
          midEp > 0
            ? midEp
            : item.totalEpisodes > 0 && item.currentEpisode >= item.totalEpisodes
              ? item.totalEpisodes
              : getNextEpisodeForEntry(item);

        const savedSec = getSavedEpisodeSeconds(item.anilistId, nextEp, item);
        const savedDur =
          epProg?.episode === nextEp && epProg.duration > 0
            ? epProg.duration
            : item.resumeEpisode === nextEp && (item.resumeDuration ?? 0) > 0
              ? item.resumeDuration || 0
              : 0;

        let progressPct = 0;
        if (savedSec >= 5) {
          progressPct = Math.min(98, Math.max(6, Math.round((savedSec / (savedDur > 0 ? savedDur : 1440)) * 100)));
        } else if (item.totalEpisodes > 0 && item.currentEpisode > 0) {
          progressPct = Math.min(100, Math.max(6, Math.round((item.currentEpisode / item.totalEpisodes) * 100)));
        } else if (item.currentEpisode > 0) {
          progressPct = 35;
        }

        return { item, nextEp, savedSec, savedDur, progressPct, recencyMs };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.recencyMs - a.recencyMs)
      .slice(0, 12);
  }, [entries, dismissedTick]);

  const firstName = userName?.trim().split(/\s+/)[0] || '';
  const allContinue = entries.filter((e) => e.watchStatus === 'watching' || e.watchStatus === 'plan_to_watch');
  const INITIAL_LIMIT = 6;
  const canExpand = allContinue.length > INITIAL_LIMIT;
  const continueList = expandContinue ? allContinue : allContinue.slice(0, INITIAL_LIMIT);

  return (
    <div className="space-y-4">
      {(offlineEpisodes.length > 0 || downloadTasks.length > 0 || downloadQueue.length > 0) && (
        <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
          <div className={`${PANEL_HEADER} px-4 py-2 flex flex-wrap items-center justify-between gap-2`}>
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#FFE27D]" />
              <h2 className="text-sm sm:text-base font-bold">Saved Offline Episodes</h2>
              <span className="text-xs text-[#DCE7F2] dark:text-[#93ADC7] tabular-nums">
                ({offlineEpisodes.length} saved · {formatByteSize(totalOfflineBytes)}
                {downloadQueue.length > 0 ? ` · ${downloadQueue.length} queued` : ''})
              </span>
            </div>
            <div className="flex items-center gap-3">
              {downloadQueue.length > 0 && (
                <button
                  type="button"
                  onClick={() => clearOfflineQueue()}
                  className="text-xs font-bold text-[#FFE27D] hover:underline"
                >
                  Clear Queue
                </button>
              )}
              {offlineEpisodes.length > 1 && (
                <button
                  type="button"
                  onClick={() => void clearAllOfflineEpisodes()}
                  className="text-xs font-bold text-[#FFE27D] hover:underline"
                >
                  Clear All
                </button>
              )}
            </div>
          </div>

          <div className="p-4 space-y-3">
            {downloadTasks.length > 0 && (
              <div className="space-y-2">
                {downloadTasks.map((task) => {
                  const pct =
                    task.totalSegments > 0 ? Math.min(99, Math.round((task.completedSegments / task.totalSegments) * 100)) : 0;
                  const stageLabel =
                    task.phase === 'resolving'
                      ? 'Preparing stream...'
                      : task.phase === 'packing'
                        ? 'Finalizing MP4...'
                        : task.phase === 'saving'
                          ? 'Saving to device...'
                          : `Downloading ${pct}% · ${formatByteSize(task.bytesDownloaded)}`;
                  return (
                    <div
                      key={task.key}
                      className="bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] px-3 py-2 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA] truncate">
                          {task.title} · Ep {task.episode} ({task.lang.toUpperCase()})
                        </p>
                        <div className="mt-1 h-1.5 w-full bg-white dark:bg-[#0B111A] border border-[#9FB4C9]/80 dark:border-[#34506E] overflow-hidden">
                          <div
                            className="h-full bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] transition-all"
                            style={{ width: `${task.phase === 'resolving' ? 8 : Math.max(10, pct)}%` }}
                          />
                        </div>
                        <p className="mt-1 text-[11px] font-bold tabular-nums text-[#4C5F73] dark:text-[#93ADC7]">
                          {stageLabel}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => cancelOfflineDownload(task.key)}
                        className={`px-2.5 py-1 text-xs font-bold shrink-0 ${BTN_SILVER}`}
                      >
                        Cancel
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {downloadQueue.length > 0 && (
              <div className="space-y-1.5">
                {downloadQueue.map((qItem) => (
                  <div
                    key={qItem.key}
                    className="bg-[#F6FAFE] dark:bg-[#131E2C]/70 border border-dashed border-[#9FB4C9] dark:border-[#2E4866] px-3 py-1.5 flex items-center justify-between gap-3"
                  >
                    <p className="text-xs text-[#4C5F73] dark:text-[#93ADC7] truncate">
                      <span className="font-bold text-[#1E4770] dark:text-[#7CC4FA]">Queued:</span>{' '}
                      {qItem.title} · Ep {qItem.episode} ({qItem.lang.toUpperCase()})
                    </p>
                    <button
                      type="button"
                      onClick={() => cancelOfflineQueueItem(qItem.key)}
                      className="text-[11px] font-bold text-[#991B1B] dark:text-rose-400 hover:underline shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}

            {offlineEpisodes.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {offlineEpisodes.map((ep) => {
                  const savedSec = getSavedEpisodeSeconds(ep.anilistId, ep.episode);
                  return (
                    <div
                      key={ep.key}
                      className="bg-[#F6FAFE] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] p-3 flex items-center gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => onWatchOffline?.(ep)}
                        className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0"
                        aria-label={`Play ${ep.title} Episode ${ep.episode} offline`}
                      >
                        <AnimePoster src={ep.coverImage || ep.bannerImage} alt={ep.title} className="w-12 h-[68px]" />
                      </button>
                      <div className="min-w-0 flex-1 space-y-1">
                        <button
                          type="button"
                          onClick={() => onWatchOffline?.(ep)}
                          className="text-left block w-full"
                        >
                          <p className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] line-clamp-1 hover:underline">
                            {ep.title}
                          </p>
                        </button>
                        <p className="text-[11px] font-bold tabular-nums text-[#1A2430] dark:text-[#E6EEF6]">
                          Ep {ep.episode} · {ep.lang.toUpperCase()} · {formatByteSize(ep.byteSize)}
                        </p>
                        <p className="text-[10px] text-[#5D738A] dark:text-[#93ADC7] tabular-nums">
                          {ep.durationSeconds > 0 ? `${formatTimestamp(ep.durationSeconds)}` : 'MP4'}
                          {savedSec >= 5 ? ` · Resume ${formatTimestamp(savedSec)}` : ''}
                        </p>
                        <div className="pt-1 flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onWatchOffline?.(ep)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold ${BTN_GOLD}`}
                          >
                            <Play className="w-3 h-3 fill-current" />
                            Play
                          </button>
                          <button
                            type="button"
                            onClick={() => void exportOfflineMp4File(ep)}
                            title="Save MP4 file to your device"
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold ${BTN_SILVER}`}
                          >
                            <Download className="w-3 h-3" />
                            Save .mp4
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteOfflineEpisode(ep.key)}
                            aria-label={`Delete offline Episode ${ep.episode} of ${ep.title}`}
                            title="Remove offline copy"
                            className={`p-1 text-[#991B1B] dark:text-rose-400 ${BTN_SILVER}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
        <div className={`${PANEL_HEADER} px-4 py-2 flex flex-wrap items-center justify-between gap-2`}>
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-sm sm:text-base font-bold">
              {firstName ? `Continue Watching for ${firstName}` : 'Continue Watching'}
            </h1>
            {recentlyWatchedCards.length > 0 && (
              <span className="text-xs text-[#DCE7F2] dark:text-[#93ADC7] tabular-nums">
                ({recentlyWatchedCards.length} recent)
              </span>
            )}
          </div>

          {recentlyWatchedCards.length > 0 && (
            <div className="flex items-center gap-1.5">
              {[
                { dir: -520, label: 'Scroll recently watched left', Icon: ChevronLeft },
                { dir: 520, label: 'Scroll recently watched right', Icon: ChevronRight },
              ].map(({ dir, label, Icon }) => (
                <button
                  key={dir}
                  type="button"
                  aria-label={label}
                  onClick={() => recentRowRef.current?.scrollBy({ left: dir, behavior: 'smooth' })}
                  className={`p-1 ${BTN_SILVER}`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="p-4">
          {recentlyWatchedCards.length > 0 ? (
            <div ref={recentRowRef} className="flex gap-3.5 overflow-x-auto pb-1 scroll-smooth">
              {recentlyWatchedCards.map(({ item, nextEp, savedSec, savedDur, progressPct, recencyMs }) => (
                <div key={item.anilistId} className="relative w-[224px] sm:w-[252px] shrink-0 group">
                  <button
                    type="button"
                    aria-label={`Remove ${item.title} from Continue Watching`}
                    title="Clear from Continue Watching (keeps episode progress)"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      dismissFromRecentlyWatched(item.anilistId, recencyMs);
                      setDismissedTick((t) => t + 1);
                      void onDismissContinueWatching?.(item.anilistId, recencyMs);
                    }}
                    className="absolute top-1.5 right-1.5 z-10 w-7 h-7 flex items-center justify-center bg-black/80 hover:bg-[#B91C1C] text-white border border-white/45 rounded-xs opacity-90 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 focus-visible:opacity-100 transition-all shadow-xs touch-manipulation"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onWatchEntry(item, nextEp)}
                    className="w-full text-left focus:outline-none"
                  >
                    <div className="relative aspect-video w-full overflow-hidden border border-[#8FA8C2] dark:border-[#34506E] bg-[#0B111A] group-hover:border-[#4982B8] dark:group-hover:border-[#F6A623] transition-colors">
                      <AnimePoster
                        src={item.bannerImage || item.coverImage}
                        alt={item.title}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent flex items-end justify-between gap-2 p-2.5">
                        <div className="min-w-0">
                          <p className="text-xs sm:text-[13px] font-bold text-white line-clamp-1 leading-snug drop-shadow-xs">
                            {item.title}
                          </p>
                          <p className="text-[11px] font-bold text-[#FFE27D] tabular-nums">
                            Ep {nextEp}
                            {item.totalEpisodes > 0 ? ` / ${item.totalEpisodes}` : ''}
                          </p>
                        </div>
                        <span className={`w-7 h-7 shrink-0 flex items-center justify-center shadow-xs ${BTN_GOLD}`}>
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        </span>
                      </div>
                    </div>

                    <div className="mt-2 mx-2.5 h-1.5 bg-[#E2EAF3] dark:bg-[#1E2B3A] border border-[#9FB4C9]/80 dark:border-[#34506E] overflow-hidden">
                      <div
                        className="h-full bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[#F6A623]"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>

                    <div className="mt-1 mx-2.5 flex items-center justify-between gap-2 text-[11px] tabular-nums text-[#4C5F73] dark:text-[#93ADC7]">
                      <span className="truncate">
                        {savedSec >= 5
                          ? `At ${formatTimestamp(savedSec)}${savedDur > 0 ? ` / ${formatTimestamp(savedDur)}` : ''}`
                          : item.currentEpisode > 0
                            ? `${item.currentEpisode}${item.totalEpisodes > 0 ? `/${item.totalEpisodes}` : ''} watched`
                            : 'Ready to play'}
                      </span>
                      {progressPct > 0 && (
                        <span className="font-bold text-[#1E4770] dark:text-[#7CC4FA] shrink-0">{progressPct}%</span>
                      )}
                    </div>
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-5 text-center text-xs text-[#5D738A] dark:text-[#93ADC7]">
              No episodes watched on the site yet. Start watching from your queue below or Discover to populate this row.
            </div>
          )}
        </div>
      </section>

      {allContinue.length > 0 ? (
        <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722] min-h-[360px] flex flex-col">
          <div className={`${PANEL_HEADER} px-4 py-2 flex flex-wrap items-center justify-between gap-2`}>
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-sm sm:text-base font-bold">Continue Watching Queue</h2>
              <span className="text-xs text-[#DCE7F2] dark:text-[#93ADC7] tabular-nums">
                ({continueList.length} of {allContinue.length})
              </span>
            </div>

            <div className="flex items-center gap-3">
              {canExpand && (
                <button
                  type="button"
                  onClick={() => setExpandContinue((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold whitespace-nowrap ${BTN_SILVER}`}
                >
                  {expandContinue ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  {expandContinue ? 'Collapse' : `Expand (${allContinue.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={onGoDiscover}
                className="text-xs font-bold text-[#FFE27D] underline whitespace-nowrap"
              >
                Browse catalog
              </button>
            </div>
          </div>

          <div className="p-4 flex-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 content-start">
            {continueList.map((item) => {
              const nextEp = getNextEpisodeForEntry(item);
              const savedSec = getSavedEpisodeSeconds(item.anilistId, nextEp, item);
              return (
                <button
                  key={item.anilistId}
                  type="button"
                  onClick={() => onWatchEntry(item, nextEp)}
                  className="bg-[#F6FAFE] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] p-3.5 flex items-center gap-3.5 text-left hover:border-[#4982B8] dark:hover:border-[#5D9AD4] hover:bg-[#EAF3FC] dark:hover:bg-[#182638] transition-colors"
                >
                  <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
                    <AnimePoster src={item.coverImage} alt={item.title} className="w-14 h-20" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <h2 className="text-xs sm:text-sm font-bold text-[#004C99] dark:text-[#7CC4FA] line-clamp-2 leading-snug">
                      {item.title}
                    </h2>
                    <p className="text-[11px] text-[#4C5F73] dark:text-[#93ADC7] tabular-nums">
                      {WATCH_STATUS_LABELS[item.watchStatus]} · Watched {item.currentEpisode}
                      {item.totalEpisodes > 0 ? ` / ${item.totalEpisodes}` : ''}
                    </p>
                    <span className="pt-0.5 inline-flex items-center gap-1 text-xs font-bold tabular-nums text-[#B45309] dark:text-amber-400">
                      <Play className="w-3 h-3 fill-current" />
                      Resume Ep {nextEp}
                      {savedSec >= 5 ? ` · ${formatTimestamp(savedSec)}` : ''}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {canExpand && (
            <div className="px-4 py-2.5 bg-[#F4F8FC] dark:bg-[#131E2C] border-t border-[#D7E1EC] dark:border-[#213347] flex justify-center">
              <button
                type="button"
                onClick={() => setExpandContinue((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold ${BTN_SILVER}`}
              >
                {expandContinue ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                {expandContinue ? `Show fewer (${INITIAL_LIMIT})` : `Expand Continue Watching (${allContinue.length} total)`}
              </button>
            </div>
          )}
        </section>
      ) : (
        <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFC] dark:bg-[#131E2C] min-h-[320px] p-10 flex flex-col items-center justify-center text-center space-y-3">
          <h2 className="text-lg font-bold text-[#1E4770] dark:text-[#E6EEF6]">
            No shows in Continue Watching Queue
          </h2>
          <p className="text-xs sm:text-sm text-[#4C5F73] dark:text-[#93ADC7] max-w-md">
            Add an anime as Watching or Plan to Watch from Discover or your Watchlist to queue it here.
          </p>
          <button type="button" onClick={onGoDiscover} className={`px-4 py-2 text-xs font-bold ${BTN_GOLD}`}>
            Browse Catalog
          </button>
        </section>
      )}
    </div>
  );
}
