import { useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Pencil, X } from 'lucide-react';
import {
  clampChapterNum,
  dismissFromRecentlyRead,
  loadDismissedRecentMangaMap,
  loadRecentlyReadMap,
  MANGA_STATUS_LABELS,
  MANGA_STATUS_OPTIONS,
} from '../lib/mangaStorage';
import { useAppearanceSettings } from '../lib/appearance';
import { BTN_GOLD, BTN_SILVER, INPUT_CLS, PANEL_HEADER } from '../lib/ui';
import type { MangaEntry, MangaReadStatus } from '../types/manga';
import { AnimePoster } from './AnimePoster';
import { RecentScrollHeader } from './shared/LibraryShared';
import { MediaDisplayStage } from './shared/MediaDisplayStage';

interface ContinueReadingViewProps {
  entries: MangaEntry[];
  userName?: string;
  onOpenEntry: (entry: MangaEntry) => void;
  onUpdateEntry?: (entry: MangaEntry) => Promise<unknown>;
  onStepChapter?: (mangaKey: string, nextChapter: number) => Promise<void>;
  onEditEntry?: (entry: MangaEntry) => void;
  onGoLibrary: () => void;
  onGoBrowse: () => void;
}

export function ContinueReadingView({
  entries,
  userName,
  onOpenEntry,
  onUpdateEntry,
  onStepChapter,
  onEditEntry,
  onGoLibrary,
  onGoBrowse,
}: ContinueReadingViewProps) {
  const { settings: appearance } = useAppearanceSettings();
  const [expandContinue, setExpandContinue] = useState(false);
  const [dismissedTick, setDismissedTick] = useState(0);
  const recentRowRef = useRef<HTMLDivElement | null>(null);

  const recentlyReadCards = useMemo(() => {
    const recentMap = loadRecentlyReadMap();
    const dismissedMap = loadDismissedRecentMangaMap();

    return entries
      .map((item) => {
        const recent = recentMap[item.mangaKey];
        const hasResume = Boolean(item.resumeChapterId) || (item.resumeChapterNum ?? 0) > 0;
        const isActiveReading = item.readStatus === 'reading' && item.currentChapter > 0;
        if (!recent && !hasResume && !isActiveReading) return null;

        const recencyMs = Math.max(recent?.readAtMs || 0, item.updatedAtMs || 0);
        const dismissedAt = dismissedMap[item.mangaKey] || 0;
        if (dismissedAt > 0 && dismissedAt >= recencyMs) return null;

        const targetCh =
          item.readStatus === 'completed'
            ? item.currentChapter > 0
              ? item.currentChapter
              : recent?.chapterNumber || 1
            : (item.resumeChapterNum ?? 0) > 0
              ? item.resumeChapterNum!
              : (recent?.chapterNumber ?? 0) > 0
                ? recent!.chapterNumber
                : item.totalChapters > 0 && item.currentChapter < item.totalChapters
                  ? Math.min(item.totalChapters, Math.max(1, item.currentChapter + 1))
                  : item.currentChapter > 0
                    ? item.currentChapter
                    : 1;

        const page =
          (item.resumeChapterNum ?? 0) === targetCh && (item.resumeTotalPages ?? 0) > 0
            ? item.resumePage || 0
            : recent?.chapterNumber === targetCh && recent.totalPages > 0
              ? recent.page
              : 0;
        const totalPages =
          (item.resumeChapterNum ?? 0) === targetCh && (item.resumeTotalPages ?? 0) > 0
            ? item.resumeTotalPages || 0
            : recent?.chapterNumber === targetCh
              ? recent.totalPages
              : 0;

        let progressPct = 0;
        if (item.totalChapters > 0 && item.currentChapter > 0) {
          progressPct = Math.min(100, Math.max(5, Math.round((item.currentChapter / item.totalChapters) * 100)));
        } else if (totalPages > 0) {
          progressPct = Math.min(98, Math.max(6, Math.round(((page + 1) / totalPages) * 100)));
        } else if (item.currentChapter > 0) {
          progressPct = 35;
        }

        return { item, targetCh, page, totalPages, progressPct, recencyMs };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.recencyMs - a.recencyMs)
      .slice(0, 12);
  }, [entries, dismissedTick]);

  const firstName = userName?.trim().split(/\s+/)[0] || '';
  const allQueue = useMemo(
    () =>
      entries
        .filter((e) => e.readStatus === 'reading' || e.readStatus === 'plan_to_read')
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs),
    [entries]
  );

  const INITIAL_LIMIT = 6;
  const canExpand = allQueue.length > INITIAL_LIMIT;
  const queueList = expandContinue ? allQueue : allQueue.slice(0, INITIAL_LIMIT);

  return (
    <div className="space-y-4">
      <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
        <RecentScrollHeader
          title={firstName ? `Continue Reading for ${firstName}` : 'Continue Reading'}
          count={recentlyReadCards.length}
          scrollRef={recentRowRef}
          leftLabel="Scroll recently read left"
          rightLabel="Scroll recently read right"
        />

        <MediaDisplayStage className="p-4">
          {recentlyReadCards.length > 0 ? (
            <div ref={recentRowRef} className="flex gap-3.5 overflow-x-auto pb-1 scroll-smooth">
              {recentlyReadCards.map(({ item, targetCh, page, totalPages, progressPct, recencyMs }) => (
                <div key={item.mangaKey} className="mhc-stage-tile relative w-[152px] sm:w-[168px] shrink-0 group">
                  <div className="absolute top-1.5 right-1.5 z-10 flex items-center gap-1 opacity-90 lg:opacity-0 lg:group-hover:opacity-100 focus-within:opacity-100 transition-all">
                    {onEditEntry && (
                      <button
                        type="button"
                        aria-label={`Edit ${item.title}`}
                        title="Edit status, chapters, score, or notes"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onEditEntry(item);
                        }}
                        className="w-7 h-7 flex items-center justify-center bg-black/80 hover:bg-[#1E4770] text-white border border-white/45 rounded-xs shadow-xs touch-manipulation"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${item.title} from Continue Reading`}
                      title="Clear from Continue Reading (keeps chapter progress)"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        dismissFromRecentlyRead(item.mangaKey, recencyMs);
                        setDismissedTick((t) => t + 1);
                      }}
                      className="w-7 h-7 flex items-center justify-center bg-black/80 hover:bg-[#B91C1C] text-white border border-white/45 rounded-xs shadow-xs touch-manipulation"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenEntry(item)}
                    className="w-full text-left focus:outline-none"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden border border-[#8FA8C2] dark:border-[#34506E] bg-[#0B111A] group-hover:border-[#4982B8] dark:group-hover:border-[#F6A623] transition-colors">
                      <AnimePoster
                        src={item.coverImage || item.bannerImage}
                        alt={item.title}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/30 to-transparent flex items-end justify-between gap-1.5 p-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white line-clamp-2 leading-snug drop-shadow-xs">
                            {item.title}
                          </p>
                          <p className="text-[11px] font-bold text-[#FFE27D] tabular-nums">
                            Ch {clampChapterNum(targetCh)}
                            {item.totalChapters > 0 ? ` / ${item.totalChapters}` : ''}
                          </p>
                        </div>
                        <span className={`w-6 h-6 shrink-0 flex items-center justify-center shadow-xs ${BTN_GOLD}`}>
                          <BookOpen className="w-3 h-3" />
                        </span>
                      </div>
                    </div>

                    <div className="mt-2 mx-0.5 h-1.5 bg-[#E2EAF3] dark:bg-[#1E2B3A] border border-[#9FB4C9]/80 dark:border-[#34506E] overflow-hidden">
                      <div
                        className="h-full mhc-progress-fill"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>

                    <div className="mt-1 mx-0.5 flex items-center justify-between gap-1.5 text-[11px] tabular-nums text-[#4C5F73] dark:text-[#93ADC7]">
                      <span className="truncate">
                        {totalPages > 0
                          ? `Pg ${page + 1}/${totalPages} · ${item.sourceId}`
                          : item.currentChapter > 0
                            ? `${clampChapterNum(item.currentChapter)}${item.totalChapters > 0 ? `/${item.totalChapters}` : ''} read · ${item.sourceId}`
                            : `Ready · ${item.sourceId}`}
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
            <div
              className={
                appearance.bgThemePreset !== 'default'
                  ? 'mhc-stage-card bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#C5D5E5] dark:border-[#2A425C] py-5 px-4 max-w-lg mx-auto text-center text-xs text-[#5D738A] dark:text-[#93ADC7]'
                  : 'py-5 text-center text-xs text-[#5D738A] dark:text-[#93ADC7]'
              }
            >
              No chapters read on the site yet. Open any manga from your queue below or Browse to populate this row.
            </div>
          )}
        </MediaDisplayStage>
      </section>

      {allQueue.length > 0 ? (
        <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722] min-h-[340px] flex flex-col">
          <div className={`${PANEL_HEADER} px-4 py-2 flex flex-wrap items-center justify-between gap-2`}>
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-sm sm:text-base font-bold">Continue Reading Queue</h2>
              <span className="text-xs text-[#DCE7F2] dark:text-[#93ADC7] tabular-nums">
                ({queueList.length} of {allQueue.length})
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
                  {expandContinue ? 'Collapse' : `Expand (${allQueue.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={onGoLibrary}
                className="text-xs font-bold text-white/90 hover:underline whitespace-nowrap"
              >
                Library
              </button>
              <button
                type="button"
                onClick={onGoBrowse}
                className="text-xs font-bold text-[#FFE27D] underline whitespace-nowrap"
              >
                Browse catalog
              </button>
            </div>
          </div>

          <MediaDisplayStage className="p-4 flex-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 content-start">
              {queueList.map((item) => {
                const hasResume = Boolean(item.resumeChapterId) && (item.resumeChapterNum ?? 0) > 0;
                const isCaughtUpKnown = item.totalChapters > 0 && item.currentChapter >= item.totalChapters;
                const hasKnownNext = item.totalChapters > 0 && item.currentChapter < item.totalChapters;
                const canStep = item.totalChapters === 0 || item.currentChapter < item.totalChapters;
                const nextChapterStep = Math.floor(item.currentChapter) + 1;
                const actionLabel = hasResume
                  ? `Resume Ch ${clampChapterNum(item.resumeChapterNum!)}${
                      item.resumeTotalPages ? ` · Pg ${(item.resumePage || 0) + 1}/${item.resumeTotalPages}` : ''
                    }`
                  : isCaughtUpKnown
                    ? `Completed · Ch ${clampChapterNum(item.currentChapter)}`
                    : item.currentChapter === 0
                      ? 'Open Ch 1'
                      : hasKnownNext
                        ? `Read Ch ${clampChapterNum(Math.min(item.totalChapters, item.currentChapter + 1))}`
                        : `Caught up · Ch ${clampChapterNum(item.currentChapter)}`;
                return (
                  <div
                    key={item.mangaKey}
                    className="mhc-stage-card bg-[#F6FAFE] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] p-3 flex flex-col justify-between gap-2.5 hover:border-[#4982B8] dark:hover:border-[#5D9AD4] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenEntry(item)}
                      className="w-full flex items-center gap-3.5 text-left focus:outline-none group"
                    >
                      <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
                        <AnimePoster src={item.coverImage} alt={item.title} className="w-14 h-20" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <h3 className="text-xs sm:text-sm font-bold text-[#004C99] dark:text-[#7CC4FA] group-hover:underline line-clamp-2 leading-snug">
                          {item.title}
                        </h3>
                        <p className="text-[11px] text-[#4C5F73] dark:text-[#93ADC7] tabular-nums">
                          {MANGA_STATUS_LABELS[item.readStatus]} · Read {clampChapterNum(item.currentChapter)}
                          {item.totalChapters > 0 ? ` / ${item.totalChapters}` : ''}
                        </p>
                        <span className="pt-0.5 inline-flex items-center gap-1 text-xs font-bold tabular-nums text-[#B45309] dark:text-amber-400">
                          <BookOpen className="w-3 h-3" />
                          {actionLabel}
                        </span>
                      </div>
                    </button>

                    {(onUpdateEntry || onStepChapter || onEditEntry) && (
                      <div className="pt-2 border-t border-[#D7E1EC] dark:border-[#213347] flex items-center justify-between gap-1.5">
                        {onUpdateEntry ? (
                          <select
                            value={item.readStatus}
                            onChange={(e) => {
                              const nextStatus = e.target.value as MangaReadStatus;
                              const nextChCount =
                                nextStatus === 'completed' && item.totalChapters > 0
                                  ? Math.max(item.currentChapter, item.totalChapters)
                                  : item.currentChapter;
                              void onUpdateEntry({
                                ...item,
                                readStatus: nextStatus,
                                currentChapter: nextChCount,
                              });
                            }}
                            aria-label={`Change status for ${item.title}`}
                            className={`min-w-0 flex-1 px-2 py-1 text-[11px] font-bold ${INPUT_CLS}`}
                          >
                            {MANGA_STATUS_OPTIONS.map((s) => (
                              <option key={s} value={s}>
                                {MANGA_STATUS_LABELS[s]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span />
                        )}

                        <div className="flex items-center gap-1 shrink-0">
                          {onStepChapter && (
                            <button
                              type="button"
                              disabled={!canStep}
                              onClick={() => void onStepChapter(item.mangaKey, nextChapterStep)}
                              title="Mark next chapter read"
                              className={`px-2 py-1 text-[11px] font-bold tabular-nums disabled:opacity-35 ${BTN_SILVER}`}
                            >
                              +1 Ch
                            </button>
                          )}
                          {onEditEntry && (
                            <button
                              type="button"
                              onClick={() => onEditEntry(item)}
                              aria-label={`Edit ${item.title}`}
                              title="Edit status, chapters, score, shelves, or notes"
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold ${BTN_SILVER}`}
                            >
                              <Pencil className="w-3 h-3 text-[#004C99] dark:text-[#7CC4FA]" />
                              Edit
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </MediaDisplayStage>

          {canExpand && (
            <div className="px-4 py-2.5 bg-[#F4F8FC] dark:bg-[#131E2C] border-t border-[#D7E1EC] dark:border-[#213347] flex justify-center">
              <button
                type="button"
                onClick={() => setExpandContinue((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold ${BTN_SILVER}`}
              >
                {expandContinue ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                {expandContinue ? `Show fewer (${INITIAL_LIMIT})` : `Expand Continue Reading (${allQueue.length} total)`}
              </button>
            </div>
          )}
        </section>
      ) : (
        <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFC] dark:bg-[#131E2C]">
          <MediaDisplayStage className="min-h-[300px] p-10 flex flex-col items-center justify-center">
            <div
              className={
                appearance.bgThemePreset !== 'default'
                  ? 'mhc-stage-card bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#9AB0C6] dark:border-[#2E4866] p-6 max-w-lg flex flex-col items-center text-center space-y-3'
                  : 'flex flex-col items-center text-center space-y-3'
              }
            >
              <h2 className="text-lg font-bold text-[#1E4770] dark:text-[#E6EEF6]">No titles in Continue Reading Queue</h2>
              <p className="text-xs sm:text-sm text-[#4C5F73] dark:text-[#93ADC7] max-w-md">
                Add a manga as Reading or Plan to Read from Browse or your Library to queue chapters here.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button type="button" onClick={onGoBrowse} className={`px-4 py-2 text-xs font-bold ${BTN_GOLD}`}>
                  Browse Catalog
                </button>
                <button type="button" onClick={onGoLibrary} className={`px-4 py-2 text-xs font-bold ${BTN_SILVER}`}>
                  Open Library
                </button>
              </div>
            </div>
          </MediaDisplayStage>
        </section>
      )}
    </div>
  );
}
