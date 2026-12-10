import { memo, useEffect, useMemo, useState } from 'react';
import { ArrowDownUp, Check, CheckCheck, LayoutGrid, List, RefreshCw, RotateCcw } from 'lucide-react';
import { clampChapterNum, isChapterMarkedRead } from '../lib/mangaStorage';
import { BTN_GOLD, BTN_GREEN, BTN_SILVER, INPUT_CLS, PANEL_HEADER, SEG_GROUP, segBtn } from '../lib/ui';
import type { MangaChapterItem, MangaEntry } from '../types/manga';

interface MangaChapterGuidePanelProps {
  seriesTitle: string;
  activeChapterId?: string;
  chaptersAsc: MangaChapterItem[];
  totalChapters: number;
  currentEntry?: MangaEntry;
  readSet: Set<string>;
  loading: boolean;
  seriesError?: string | null;
  sourceId: string;
  onSelectChapter: (ch: MangaChapterItem) => void;
  onToggleChapterRead: (ch: MangaChapterItem, markAsRead: boolean) => Promise<void>;
  onMarkPreviousRead: (ch: MangaChapterItem) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onClearAllRead: () => Promise<void>;
  onSwitchSource: (sourceId: string, allowAutoFallback?: boolean) => void;
}

export const MangaChapterGuidePanel = memo(function MangaChapterGuidePanel({
  activeChapterId,
  chaptersAsc,
  totalChapters,
  currentEntry,
  readSet,
  loading,
  seriesError,
  sourceId,
  onSelectChapter,
  onToggleChapterRead,
  onMarkPreviousRead,
  onMarkAllRead,
  onClearAllRead,
  onSwitchSource,
}: MangaChapterGuidePanelProps) {
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [sortDesc, setSortDesc] = useState(true);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [chapterQuery, setChapterQuery] = useState('');
  const [jumpInput, setJumpInput] = useState('');

  const activeChapter = useMemo(
    () => (activeChapterId ? chaptersAsc.find((c) => c.id === activeChapterId) : undefined),
    [activeChapterId, chaptersAsc]
  );

  useEffect(() => {
    if (activeChapter) setJumpInput(String(activeChapter.chapterNumber));
  }, [activeChapter]);

  const sortedChapters = useMemo(() => {
    const list = [...chaptersAsc];
    list.sort((a, b) => (sortDesc ? b.chapterNumber - a.chapterNumber : a.chapterNumber - b.chapterNumber));
    return list;
  }, [chaptersAsc, sortDesc]);

  const filteredChapters = useMemo(() => {
    const q = chapterQuery.trim().toLowerCase();
    return sortedChapters.filter((ch) => {
      if (unreadOnly && isChapterMarkedRead(ch, currentEntry, readSet)) return false;
      if (q && !ch.title.toLowerCase().includes(q) && !String(ch.chapterNumber).includes(q)) return false;
      return true;
    });
  }, [chapterQuery, currentEntry, readSet, sortedChapters, unreadOnly]);

  const handleJumpToChapter = () => {
    const num = Number(jumpInput);
    if (!Number.isFinite(num) || chaptersAsc.length === 0) return;
    let exact = chaptersAsc.find((c) => Math.abs(c.chapterNumber - num) < 0.05);
    if (!exact) {
      exact = [...chaptersAsc].sort(
        (a, b) => Math.abs(a.chapterNumber - num) - Math.abs(b.chapterNumber - num)
      )[0];
    }
    if (exact) onSelectChapter(exact);
  };

  return (
    <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
      <div className={`${PANEL_HEADER} px-4 py-2 flex flex-wrap items-center justify-between gap-3`}>
        <div>
          <h2 className="text-sm font-bold">
            Chapters ({filteredChapters.length}
            {unreadOnly && sortedChapters.length !== filteredChapters.length ? ` / ${sortedChapters.length}` : ''})
          </h2>
          <p className="text-[11px] text-[#DCE7F2] dark:text-[#93ADC7] tabular-nums">
            {currentEntry
              ? `Logged through Ch ${clampChapterNum(currentEntry.currentChapter)}${
                  totalChapters > 0 ? ` / ${totalChapters}` : ''
                }`
              : 'Select any chapter to start reading'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className={SEG_GROUP} role="group" aria-label="Chapter view mode">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1 ${segBtn(viewMode === 'list')}`}
            >
              <List className="w-3 h-3" />
              List
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1 ${segBtn(viewMode === 'grid')}`}
            >
              <LayoutGrid className="w-3 h-3" />
              Grid
            </button>
          </div>

          <button
            type="button"
            onClick={() => setUnreadOnly((v) => !v)}
            className={`px-2.5 py-1 text-xs font-bold whitespace-nowrap ${unreadOnly ? BTN_GOLD : BTN_SILVER}`}
          >
            {unreadOnly ? 'Unread Only' : 'All'}
          </button>

          <button
            type="button"
            onClick={() => setSortDesc((d) => !d)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold whitespace-nowrap ${BTN_SILVER}`}
          >
            <ArrowDownUp className="w-3.5 h-3.5" />
            {sortDesc ? 'Newest' : 'Oldest'}
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleJumpToChapter();
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="number"
              step="any"
              min={0}
              value={jumpInput}
              onChange={(e) => setJumpInput(e.target.value)}
              placeholder="Ch #"
              aria-label="Jump to chapter number"
              className={`w-16 px-2 py-1 text-xs font-bold tabular-nums ${INPUT_CLS}`}
            />
            <button type="submit" className={`px-2.5 py-1 text-xs font-bold whitespace-nowrap ${BTN_SILVER}`}>
              Go to Ch
            </button>
          </form>
        </div>
      </div>

      {/* Sub-toolbar for quick filtering & bulk read actions */}
      {sortedChapters.length > 0 && (
        <div className="px-4 py-2 bg-[#F4F8FC] dark:bg-[#131E2C] border-b border-[#D7E1EC] dark:border-[#213347] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void onMarkAllRead()}
              title="Mark every chapter as read"
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold ${BTN_GREEN}`}
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Mark All Read
            </button>
            {(readSet.size > 0 || (currentEntry?.currentChapter || 0) > 0 || currentEntry?.readStatus === 'completed') && (
              <button
                type="button"
                onClick={() => void onClearAllRead()}
                title="Reset all chapters to unread"
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold ${BTN_SILVER}`}
              >
                <RotateCcw className="w-3 h-3" />
                Clear Read
              </button>
            )}
          </div>

          <input
            type="search"
            value={chapterQuery}
            onChange={(e) => setChapterQuery(e.target.value)}
            placeholder="Filter chapter title or #..."
            aria-label="Filter chapter list"
            className={`px-2.5 py-1 text-xs w-44 sm:w-56 ${INPUT_CLS}`}
          />
        </div>
      )}

      {seriesError && (
        <div className="px-4 py-2.5 text-xs bg-[#FEF2F2] dark:bg-rose-950/30 border-b border-[#FCA5A5] text-[#991B1B] dark:text-rose-300 flex flex-wrap items-center justify-between gap-2">
          <span>{seriesError}</span>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onSwitchSource(sourceId || 'weebcentral', true)}
              className={`px-2.5 py-1 text-xs font-bold ${BTN_GOLD}`}
            >
              Auto-find Source
            </button>
            <button
              type="button"
              onClick={() => onSwitchSource('weebcentral')}
              className={`px-2.5 py-1 text-xs font-bold ${BTN_SILVER}`}
            >
              WeebCentral
            </button>
            <button
              type="button"
              onClick={() => onSwitchSource('mangapill')}
              className={`px-2.5 py-1 text-xs font-bold ${BTN_SILVER}`}
            >
              MangaPill
            </button>
            <button
              type="button"
              onClick={() => onSwitchSource('mangadex')}
              className={`px-2.5 py-1 text-xs font-bold ${BTN_SILVER}`}
            >
              MangaDex
            </button>
          </div>
        </div>
      )}

      <div className="p-4">
        {loading ? (
          <div className="py-8 text-center text-xs text-[#5D738A] dark:text-[#93ADC7] inline-flex items-center justify-center gap-2 w-full">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            Loading chapter list...
          </div>
        ) : filteredChapters.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#5D738A] dark:text-[#93ADC7] space-y-2.5">
            <p>{unreadOnly ? 'All chapters on this source are marked as read.' : 'No chapters found on this source.'}</p>
            {!unreadOnly && (
              <button
                type="button"
                onClick={() => onSwitchSource(sourceId || 'weebcentral', true)}
                className={`px-3 py-1.5 text-xs font-bold ${BTN_GOLD}`}
              >
                Auto-find Working Source
              </button>
            )}
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-6 sm:grid-cols-10 md:grid-cols-12 gap-1.5 max-h-64 overflow-y-auto pr-1">
            {filteredChapters.map((ch) => {
              const isActive = ch.id === activeChapterId;
              const isRead = isChapterMarkedRead(ch, currentEntry, readSet);
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onSelectChapter(ch)}
                  title={`${ch.title}${ch.uploadedAt ? ` · ${ch.uploadedAt}` : ''}`}
                  className={`py-1.5 text-xs font-bold tabular-nums border rounded-xs transition-colors ${
                    isActive
                      ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] border-[#B5720C] text-[#2F1D00]'
                      : isRead
                        ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30] dark:border-[#5D8C22]'
                        : 'bg-[#F4F8FC] dark:bg-[#131E2C] text-[#1E4770] dark:text-[#C7DAEE] border-[#B8C9DA] dark:border-[#2E4866] hover:border-[#4982B8]'
                  }`}
                >
                  {clampChapterNum(ch.chapterNumber)}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="max-h-80 overflow-y-auto border border-[#C5D5E5] dark:border-[#2E4866] divide-y divide-[#D7E1EC] dark:divide-[#213347]">
            {filteredChapters.map((ch) => {
              const isActive = ch.id === activeChapterId;
              const isRead = isChapterMarkedRead(ch, currentEntry, readSet);
              return (
                <div
                  key={ch.id}
                  className={`px-3 py-1.5 flex items-center justify-between gap-2 transition-colors ${
                    isActive
                      ? 'bg-[#FFF7E0] dark:bg-[#2A2008]'
                      : isRead
                        ? 'bg-[#F4FAEB] dark:bg-[#131F10] hover:bg-[#EAF5D8] dark:hover:bg-[#1B2B16]'
                        : 'bg-white dark:bg-[#0F1722] hover:bg-[#EAF3FC] dark:hover:bg-[#19283B]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectChapter(ch)}
                    className={`min-w-0 flex-1 flex items-center gap-2 text-left ${isRead && !isActive ? 'opacity-75' : ''}`}
                  >
                    <span
                      className={`text-xs font-bold tabular-nums shrink-0 w-14 ${
                        isActive
                          ? 'text-[#B45309] dark:text-[#FFE27D]'
                          : 'text-[#1E4770] dark:text-[#7CC4FA]'
                      }`}
                    >
                      Ch {clampChapterNum(ch.chapterNumber)}
                    </span>
                    <span className="text-xs font-medium text-[#1A2430] dark:text-[#E6EEF6] truncate">
                      {ch.title}
                    </span>
                    {isActive && (
                      <span className="text-[10px] font-bold uppercase text-[#B45309] dark:text-[#FFE27D] shrink-0">
                        Reading
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {ch.uploadedAt && (
                      <span className="hidden md:inline text-[11px] text-[#5D738A] dark:text-[#7A96B3] tabular-nums mr-1">
                        {ch.uploadedAt}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void onToggleChapterRead(ch, !isRead)}
                      title={isRead ? 'Mark as unread' : 'Mark as read'}
                      aria-label={isRead ? `Mark ${ch.title} unread` : `Mark ${ch.title} read`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${
                        isRead
                          ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border border-[#79AC30] dark:border-[#5D8C22]'
                          : BTN_SILVER
                      }`}
                    >
                      <Check className="w-3 h-3" />
                      <span>{isRead ? 'Read' : 'Mark Read'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onMarkPreviousRead(ch)}
                      title={`Mark ${ch.title} and all previous chapters as read`}
                      aria-label={`Mark ${ch.title} and all previous chapters as read`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${BTN_SILVER}`}
                    >
                      <CheckCheck className="w-3 h-3" />
                      <span className="hidden sm:inline">Up to here</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
});
