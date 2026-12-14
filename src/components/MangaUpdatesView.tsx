import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, CheckCircle2, RefreshCw } from 'lucide-react';
import { useAppearanceSettings } from '../lib/appearance';
import { computeTotalChaptersFromDetail, resolveBestMangaSeriesWithChapters } from '../lib/mangaApi';
import { loadReadChaptersMap } from '../lib/mangaStorage';
import { BTN_GOLD, BTN_SILVER, PANEL_HEADER } from '../lib/ui';
import type { InstalledMangaSource, MangaChapterItem, MangaEntry } from '../types/manga';
import { AnimePoster } from './AnimePoster';
import { MediaDisplayStage } from './shared/MediaDisplayStage';

interface ResolvedSourceUpdate {
  mangaKey: string;
  sourceId: string;
  sourceMangaId: string;
  sourceUrl: string;
  totalChapters: number;
  chapters: MangaChapterItem[];
  warning?: string;
}

interface MangaUpdatesViewProps {
  mangaEntries: MangaEntry[];
  installedSources: InstalledMangaSource[];
  onOpenChapter: (
    entry: MangaEntry,
    chapter: MangaChapterItem,
    resolvedSource?: { sourceId: string; sourceMangaId: string; sourceUrl: string; totalChapters: number }
  ) => void;
  onOpenEntry: (entry: MangaEntry) => void;
  onSyncTotalChapters?: (mangaKey: string, totalChapters: number) => Promise<void>;
  onGoBrowse: () => void;
}

function buildEntryTitles(entry: MangaEntry): string[] {
  return Array.from(new Set([entry.title, entry.titleRomaji].map((t) => (t || '').trim()).filter(Boolean)));
}

export function MangaUpdatesView({
  mangaEntries,
  installedSources,
  onOpenChapter,
  onOpenEntry,
  onSyncTotalChapters,
  onGoBrowse,
}: MangaUpdatesViewProps) {
  const { settings: appearance } = useAppearanceSettings();
  const [scope, setScope] = useState<'reading' | 'active'>('reading');
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [checking, setChecking] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [updatesMap, setUpdatesMap] = useState<Record<string, ResolvedSourceUpdate>>({});
  const [readMap, setReadMap] = useState<Record<string, string[]>>(() => loadReadChaptersMap());
  const autoCheckedRef = useRef(false);

  useEffect(() => {
    setReadMap(loadReadChaptersMap());
  }, [mangaEntries]);

  const targetEntries = useMemo(() => {
    const filtered = mangaEntries.filter((e) =>
      scope === 'reading' ? e.readStatus === 'reading' : e.readStatus === 'reading' || e.readStatus === 'plan_to_read'
    );
    return filtered.slice(0, 18);
  }, [mangaEntries, scope]);

  const sourceBaseMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of installedSources) {
      map.set(s.sourceId, s.baseUrl);
      if (!map.has(s.adapterId)) map.set(s.adapterId, s.baseUrl);
    }
    return map;
  }, [installedSources]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const checkForUpdates = useCallback(
    async (force = false) => {
      if (targetEntries.length === 0) return;
      setChecking(true);
      const list = force ? targetEntries : targetEntries.filter((e) => !updatesMap[e.mangaKey]);
      if (list.length === 0) {
        setChecking(false);
        return;
      }

      let cursor = 0;
      let completed = 0;
      const concurrency = Math.min(3, list.length);

      const runWorker = async () => {
        while (mountedRef.current) {
          const idx = cursor;
          cursor += 1;
          if (idx >= list.length) break;
          const entry = list[idx];
          if (mountedRef.current) {
            setProgressText(`Checking ${Math.min(list.length, completed + 1)}/${list.length}: ${entry.title}`);
          }
          try {
            const sid = entry.sourceId || 'weebcentral';
            const resolved = await resolveBestMangaSeriesWithChapters({
              titles: buildEntryTitles(entry),
              installedSources,
              preferredSource: {
                sourceId: sid,
                sourceMangaId: entry.sourceMangaId,
                sourceUrl: entry.sourceUrl,
                baseUrl: sourceBaseMap.get(sid),
              },
              allowFallback: true,
            });
            const detail = resolved.detail;
            if (!detail || !detail.chapters.length) continue;

            const sortedChapters = [...detail.chapters].sort((a, b) => b.chapterNumber - a.chapterNumber);
            const discoveredTotal = computeTotalChaptersFromDetail(detail);
            if (
              onSyncTotalChapters &&
              discoveredTotal > 0 &&
              (entry.totalChapters === 0 || (entry.releaseStatus !== 'FINISHED' && discoveredTotal > entry.totalChapters))
            ) {
              void onSyncTotalChapters(entry.mangaKey, discoveredTotal);
            }
            const updateItem: ResolvedSourceUpdate = {
              mangaKey: entry.mangaKey,
              sourceId: detail.sourceId || sid,
              sourceMangaId: detail.sourceMangaId || entry.sourceMangaId,
              sourceUrl: detail.sourceUrl || entry.sourceUrl,
              totalChapters: discoveredTotal || sortedChapters.length,
              chapters: sortedChapters.slice(0, 5),
              warning: detail.warning,
            };
            if (mountedRef.current) {
              setUpdatesMap((prev) => ({ ...prev, [entry.mangaKey]: updateItem }));
            }
          } catch {
            // Skip failing individual source without aborting batch
          } finally {
            completed += 1;
          }
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

      if (mountedRef.current) {
        setProgressText('');
        setChecking(false);
        setReadMap(loadReadChaptersMap());
      }
    },
    [installedSources, onSyncTotalChapters, sourceBaseMap, targetEntries, updatesMap]
  );

  useEffect(() => {
    if (autoCheckedRef.current || targetEntries.length === 0) return;
    autoCheckedRef.current = true;
    void checkForUpdates(false);
  }, [checkForUpdates, targetEntries.length]);

  const feedRows = useMemo(() => {
    const rows: Array<{
      entry: MangaEntry;
      chapter: MangaChapterItem;
      unread: boolean;
      resolved: { sourceId: string; sourceMangaId: string; sourceUrl: string; totalChapters: number };
    }> = [];

    for (const entry of targetEntries) {
      const update = updatesMap[entry.mangaKey];
      if (!update || update.chapters.length === 0) continue;
      const readSet = new Set(readMap[entry.mangaKey] || []);
      for (const ch of update.chapters) {
        const unread = !readSet.has(ch.id) && ch.chapterNumber > entry.currentChapter;
        if (onlyUnread && !unread) continue;
        rows.push({
          entry,
          chapter: ch,
          unread,
          resolved: {
            sourceId: update.sourceId,
            sourceMangaId: update.sourceMangaId,
            sourceUrl: update.sourceUrl,
            totalChapters: update.totalChapters,
          },
        });
      }
    }

    rows.sort((a, b) => {
      if (a.unread !== b.unread) return a.unread ? -1 : 1;
      return b.entry.updatedAtMs - a.entry.updatedAtMs || b.chapter.chapterNumber - a.chapter.chapterNumber;
    });

    return rows;
  }, [onlyUnread, readMap, targetEntries, updatesMap]);

  return (
    <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
      <div className={`${PANEL_HEADER} px-4 py-2.5 flex flex-wrap items-center justify-between gap-3`}>
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-sm sm:text-base font-bold">Chapter Updates</h1>
          <span className="text-xs text-[#DCE7F2] dark:text-[#93ADC7] tabular-nums">
            {checking && progressText ? progressText : `${feedRows.length} recent chapters`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs overflow-hidden bg-white dark:bg-[#090E14]">
            {(
              [
                { id: 'reading', label: 'Reading' },
                { id: 'active', label: 'Reading + Plan' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScope(opt.id)}
                className={`px-2.5 py-1 text-xs font-bold whitespace-nowrap ${
                  scope === opt.id
                    ? 'mhc-seg-active'
                    : 'text-[#355A82] dark:text-[#93ADC7] hover:bg-[#EAF3FC] dark:hover:bg-[#19283B]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setOnlyUnread((v) => !v)}
            className={`px-2.5 py-1 text-xs font-bold whitespace-nowrap ${onlyUnread ? BTN_GOLD : BTN_SILVER}`}
          >
            {onlyUnread ? 'Unread Only' : 'All Chapters'}
          </button>

          <button
            type="button"
            onClick={() => void checkForUpdates(true)}
            disabled={checking || targetEntries.length === 0}
            className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold disabled:opacity-50 whitespace-nowrap ${BTN_GOLD}`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Checking...' : 'Check Updates'}
          </button>
        </div>
      </div>

      <MediaDisplayStage
        className={appearance.bgThemePreset !== 'default' && feedRows.length > 0 ? 'p-2.5 sm:p-3' : ''}
      >
        {targetEntries.length === 0 ? (
          <div className="p-6 sm:p-10">
            <div
              className={
                appearance.bgThemePreset !== 'default'
                  ? 'mhc-stage-card bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#9AB0C6] dark:border-[#2E4866] p-6 max-w-lg mx-auto text-center space-y-3'
                  : 'text-center space-y-3'
              }
            >
              <p className="text-sm font-bold text-[#1E4770] dark:text-[#E6EEF6]">No active manga to check yet</p>
              <p className="text-xs text-[#5D738A] dark:text-[#93ADC7] max-w-md mx-auto">
                Add series to Reading or Plan to Read in your Manga Library, and recent chapter releases from your sources will appear here.
              </p>
              <button type="button" onClick={onGoBrowse} className={`px-4 py-2 text-xs font-bold ${BTN_GOLD}`}>
                Browse Manga
              </button>
            </div>
          </div>
        ) : feedRows.length === 0 ? (
          <div className="p-6 sm:p-10">
            <div
              className={
                appearance.bgThemePreset !== 'default'
                  ? 'mhc-stage-card bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#9AB0C6] dark:border-[#2E4866] p-6 max-w-lg mx-auto text-center space-y-2'
                  : 'text-center space-y-2'
              }
            >
              <p className="text-xs text-[#5D738A] dark:text-[#93ADC7]">
                {checking
                  ? 'Scanning sources for recent chapters...'
                  : onlyUnread
                    ? 'You are all caught up on unread chapters.'
                    : 'No chapter feed loaded yet. Click Check Updates to fetch recent chapters.'}
              </p>
            </div>
          </div>
        ) : (
          <div
            className={`divide-y divide-[#D7E1EC] dark:divide-[#213347] ${
              appearance.bgThemePreset !== 'default' ? 'border border-[#9AB0C6] dark:border-[#2E4866]' : ''
            }`}
          >
            {feedRows.map(({ entry, chapter, unread, resolved }, idx) => (
              <div
                key={`${entry.mangaKey}:${chapter.id}`}
                className={`px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#EAF3FC] dark:hover:bg-[#19283B] ${
                  idx % 2 === 0
                    ? 'mhc-stage-row bg-white dark:bg-[#0F1722]'
                    : 'mhc-stage-row mhc-stage-row-alt bg-[#F6FAFE] dark:bg-[#121C2A]'
                }`}
              >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => onOpenEntry(entry)}
                  className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0"
                >
                  <AnimePoster src={entry.coverImage} alt={entry.title} className="w-10 h-14" />
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => onOpenEntry(entry)}
                      className="text-xs sm:text-sm font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline truncate text-left max-w-md"
                    >
                      {entry.title}
                    </button>
                    {unread && <span className="text-[11px] font-bold text-[#B45309] dark:text-amber-400">New</span>}
                  </div>
                  <p className="mt-0.5 text-xs text-[#1A2430] dark:text-[#E6EEF6] truncate">{chapter.title}</p>
                  <p className="mt-0.5 text-[11px] text-[#5D738A] dark:text-[#93ADC7] tabular-nums">
                    {resolved.sourceId}
                    {chapter.uploadedAt ? ` · ${chapter.uploadedAt}` : ''}
                    {` · Library: Ch ${entry.currentChapter}`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!unread && (
                  <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-[#1F6B2E] dark:text-emerald-400 font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Read
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onOpenChapter(entry, chapter, resolved)}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold whitespace-nowrap ${
                    unread ? BTN_GOLD : BTN_SILVER
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Read Ch {chapter.chapterNumber}
                </button>
              </div>
            </div>
          ))}
          </div>
        )}
      </MediaDisplayStage>
    </section>
  );
}
