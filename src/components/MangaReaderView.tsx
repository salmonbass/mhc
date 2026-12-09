import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  List,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  computeTotalChaptersFromDetail,
  fetchMangaChapterPages,
  resolveBestMangaSeriesWithChapters,
  resolveMangaChapterCount,
} from '../lib/mangaApi';
import {
  clampChapterNum,
  clearReadChaptersLocal,
  isChapterMarkedRead,
  loadMangaReaderPrefs,
  loadReadChaptersMap,
  MANGA_STATUS_LABELS,
  markChapterReadLocal,
  markChaptersReadLocal,
  resolveMangaStatusForChapter,
  saveMangaReaderPrefs,
} from '../lib/mangaStorage';
import { BTN_GOLD, BTN_GREEN, BTN_SILVER, INPUT_CLS, PANEL_HEADER } from '../lib/ui';
import type {
  AniListMangaMedia,
  InstalledMangaSource,
  MangaChapterItem,
  MangaEntry,
  MangaFitMode,
  MangaPageImage,
  MangaReaderSession,
  MangaReadingMode,
  MangaReadStatus,
  MangaSearchResult,
  MangaSeriesDetail,
} from '../types/manga';
import { AnimePoster } from './AnimePoster';

interface MangaReaderViewProps {
  session: MangaReaderSession | null;
  entries: MangaEntry[];
  mangaEntryMap: Map<string, MangaEntry>;
  mangaByAnilistMap: Map<number, MangaEntry>;
  installedSources: InstalledMangaSource[];
  onUpdateSession: (next: MangaReaderSession | null) => void;
  onOpenEntry: (entry: MangaEntry) => void;
  onTrackAndBindSource: (opts: {
    anilistMedia?: AniListMangaMedia;
    entry?: MangaEntry;
    sourceId: string;
    sourceMangaId: string;
    sourceUrl: string;
    title: string;
    coverImage?: string;
    totalChapters?: number;
  }) => Promise<MangaEntry>;
  onUpdateReadingProgress: (
    mangaKey: string,
    chapterId: string,
    chapterNumber: number,
    page: number,
    totalPages: number,
    flushNow?: boolean
  ) => Promise<void>;
  onUpdateEntry: (updated: MangaEntry) => Promise<unknown>;
  onStepChapter: (mangaKey: string, nextChapter: number) => Promise<void>;
  onUpdateTotalChapters: (mangaKey: string, totalChapters: number) => Promise<void>;
  onGoLibrary: () => void;
  onGoBrowse: () => void;
  onBack?: () => void;
  backLabel?: string;
}

const READ_STATUSES: MangaReadStatus[] = ['reading', 'plan_to_read', 'completed', 'on_hold', 'dropped'];

export function MangaReaderView({
  session,
  entries,
  mangaEntryMap,
  mangaByAnilistMap,
  installedSources,
  onUpdateSession,
  onOpenEntry,
  onTrackAndBindSource,
  onUpdateReadingProgress,
  onUpdateEntry,
  onStepChapter,
  onUpdateTotalChapters,
  onGoLibrary,
  onGoBrowse,
  onBack,
  backLabel,
}: MangaReaderViewProps) {
  const [prefs, setPrefs] = useState(() => loadMangaReaderPrefs());
  const [readChaptersMap, setReadChaptersMap] = useState<Record<string, string[]>>(() => loadReadChaptersMap());

  // Series & Source Resolution State
  const [seriesDetail, setSeriesDetail] = useState<MangaSeriesDetail | null>(null);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);
  const [sourceMatches, setSourceMatches] = useState<MangaSearchResult[]>([]);
  const [chapterSortDesc, setChapterSortDesc] = useState(true);
  const [chapterSearch, setChapterSearch] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [showChaptersView, setShowChaptersView] = useState(false);
  const [fallbackTotalChapters, setFallbackTotalChapters] = useState(0);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);

  // Page Reader State
  const [pages, setPages] = useState<MangaPageImage[]>([]);
  const [pagesLoading, setPagesLoading] = useState(false);
  const [pagesError, setPagesError] = useState<string | null>(null);
  const [pagesWarning, setPagesWarning] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const readerContainerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const initialJumpDoneRef = useRef<string>('');
  const manualSourcePickRef = useRef<string>('');
  const resolvedSeriesKeyRef = useRef<string>('');
  const syncedSourceBindingRef = useRef<string>('');
  const pageFallbackTriedRef = useRef<Record<string, string[]>>({});
  const preloadedPagesRef = useRef<{ key: string; pages: MangaPageImage[]; warning?: string } | null>(null);
  const syncedTotalKeyRef = useRef<string>('');
  const syncedCompletedKeyRef = useRef<string>('');

  const updatePrefs = useCallback((patch: Partial<typeof prefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveMangaReaderPrefs(next);
      return next;
    });
  }, []);

  const currentEntry = useMemo(() => {
    if (!session) return undefined;
    return (
      mangaEntryMap.get(session.mangaKey) ||
      (session.anilistId ? mangaByAnilistMap.get(session.anilistId) : undefined)
    );
  }, [mangaByAnilistMap, mangaEntryMap, session]);

  const effectiveBaseUrl = useMemo(() => {
    if (!session) return undefined;
    if (session.baseUrl) return session.baseUrl;
    const match = installedSources.find(
      (s) => s.sourceId === session.sourceId || s.adapterId === session.sourceId
    );
    return match?.baseUrl;
  }, [installedSources, session]);

  const sortedChapters = useMemo(() => {
    const list = [...(seriesDetail?.chapters || [])];
    list.sort((a, b) =>
      chapterSortDesc ? b.chapterNumber - a.chapterNumber : a.chapterNumber - b.chapterNumber
    );
    return list;
  }, [chapterSortDesc, seriesDetail?.chapters]);

  const chaptersAsc = useMemo(() => {
    const list = [...(seriesDetail?.chapters || [])];
    list.sort((a, b) => a.chapterNumber - b.chapterNumber);
    return list;
  }, [seriesDetail?.chapters]);

  const readSet = useMemo(() => {
    if (!session) return new Set<string>();
    return new Set(readChaptersMap[session.mangaKey] || []);
  }, [readChaptersMap, session]);

  const filteredChapters = useMemo(() => {
    const q = chapterSearch.trim().toLowerCase();
    return sortedChapters.filter((ch) => {
      if (unreadOnly && isChapterMarkedRead(ch, currentEntry, readSet)) return false;
      if (q && !ch.title.toLowerCase().includes(q) && !String(ch.chapterNumber).includes(q)) return false;
      return true;
    });
  }, [chapterSearch, currentEntry, readSet, sortedChapters, unreadOnly]);

  const sourceTotalChapters = useMemo(() => computeTotalChaptersFromDetail(seriesDetail), [seriesDetail]);
  const effectiveTotalChapters = useMemo(
    () => Math.max(currentEntry?.totalChapters || 0, sourceTotalChapters, fallbackTotalChapters),
    [currentEntry?.totalChapters, fallbackTotalChapters, sourceTotalChapters]
  );

  // Resolve cross-source chapter total if active source has none, and sync discovered total to library
  useEffect(() => {
    if (!session) {
      setFallbackTotalChapters(0);
      return;
    }
    if (sourceTotalChapters > 0) {
      setFallbackTotalChapters(0);
      return;
    }
    if (seriesLoading) return;

    let cancelled = false;
    void resolveMangaChapterCount({
      title: session.title,
      titleRomaji: currentEntry?.titleRomaji || '',
      malId: currentEntry?.malId,
      sourceId: session.sourceId,
      sourceMangaId: session.sourceMangaId,
      sourceUrl: session.sourceUrl || '',
      baseUrl: effectiveBaseUrl,
    }).then((res) => {
      if (!cancelled && res.totalChapters > 0) {
        setFallbackTotalChapters(res.totalChapters);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    currentEntry?.malId,
    currentEntry?.titleRomaji,
    effectiveBaseUrl,
    seriesLoading,
    session,
    sourceTotalChapters,
  ]);

  useEffect(() => {
    if (!currentEntry || effectiveTotalChapters <= 0) return;
    const shouldSyncTotal =
      currentEntry.totalChapters === 0 ||
      (currentEntry.releaseStatus !== 'FINISHED' && effectiveTotalChapters > currentEntry.totalChapters);
    if (!shouldSyncTotal) return;

    const token = `${currentEntry.mangaKey}:${effectiveTotalChapters}`;
    if (syncedTotalKeyRef.current === token) return;
    syncedTotalKeyRef.current = token;
    void onUpdateTotalChapters(currentEntry.mangaKey, effectiveTotalChapters);
  }, [currentEntry, effectiveTotalChapters, onUpdateTotalChapters]);

  // If entry is marked Completed, ensure every loaded chapter is marked read
  useEffect(() => {
    if (!session || currentEntry?.readStatus !== 'completed' || !seriesDetail?.chapters?.length) return;
    const token = `${session.mangaKey}:${seriesDetail.sourceId}:${seriesDetail.chapters.length}`;
    if (syncedCompletedKeyRef.current === token) return;
    syncedCompletedKeyRef.current = token;
    const ids = seriesDetail.chapters.map((c) => c.id);
    setReadChaptersMap(markChaptersReadLocal(session.mangaKey, ids, true));
  }, [currentEntry?.readStatus, seriesDetail?.chapters, seriesDetail?.sourceId, session]);

  const candidateTitles = useMemo(() => {
    if (!session) return [];
    return Array.from(
      new Set(
        [
          session.title,
          currentEntry?.titleRomaji,
          session.anilistMedia?.title?.english || '',
          session.anilistMedia?.title?.romaji || '',
        ]
          .map((t) => (t || '').trim())
          .filter(Boolean)
      )
    );
  }, [currentEntry?.titleRomaji, session]);

  useEffect(() => {
    setFallbackNotice(null);
  }, [session?.mangaKey]);

  // Resolve source match and automatically fall back across installed/built-in sources if a source has 0 chapters
  useEffect(() => {
    if (!session) {
      setSeriesDetail(null);
      setSourceMatches([]);
      setSeriesError(null);
      setFallbackNotice(null);
      resolvedSeriesKeyRef.current = '';
      return;
    }

    const activeToken = `${session.mangaKey}:${session.sourceId}:${session.sourceMangaId || ''}`;
    if (resolvedSeriesKeyRef.current === activeToken && seriesDetail && seriesDetail.chapters.length > 0) {
      return;
    }

    let cancelled = false;

    async function loadSeries() {
      if (!session) return;
      const srcId = session.sourceId || 'weebcentral';
      const manualToken = `${session.mangaKey}:${srcId}`;
      const isManualPick = manualSourcePickRef.current === manualToken;
      if (isManualPick) {
        manualSourcePickRef.current = '';
      }

      setSeriesLoading(true);
      setSeriesError(null);

      try {
        const resolved = await resolveBestMangaSeriesWithChapters({
          titles: candidateTitles.length > 0 ? candidateTitles : [session.title],
          installedSources,
          preferredSource: {
            sourceId: srcId,
            sourceMangaId: session.sourceMangaId,
            sourceUrl: session.sourceUrl,
            baseUrl: effectiveBaseUrl,
          },
          allowFallback: !isManualPick,
        });
        if (cancelled) return;

        if (resolved.matches.length > 0) {
          setSourceMatches(resolved.matches);
        }

        if (resolved.detail && resolved.detail.chapters.length > 0 && !resolved.detail.sourceBlocked) {
          const detail = resolved.detail;
          resolvedSeriesKeyRef.current = `${session.mangaKey}:${detail.sourceId}:${detail.sourceMangaId}`;
          setSeriesDetail(detail);
          setSeriesError(detail.warning || null);

          if (resolved.switchedFromSourceId) {
            const prevName =
              installedSources.find(
                (s) => s.sourceId === resolved.switchedFromSourceId || s.adapterId === resolved.switchedFromSourceId
              )?.name || resolved.switchedFromSourceId;
            setFallbackNotice(`Auto-loaded chapters from ${detail.sourceName} (${prevName} had none).`);
          }

          const sourceChanged =
            detail.sourceId !== session.sourceId ||
            detail.sourceMangaId !== session.sourceMangaId ||
            detail.sourceUrl !== (session.sourceUrl || '');
          if (sourceChanged) {
            onUpdateSession({
              ...session,
              sourceId: detail.sourceId,
              sourceMangaId: detail.sourceMangaId,
              sourceUrl: detail.sourceUrl,
              baseUrl: resolved.baseUrl ?? session.baseUrl,
            });
          }

          if (currentEntry) {
            const bindKey = `${currentEntry.mangaKey}:${detail.sourceId}:${detail.sourceMangaId}`;
            const needsEntryBind =
              (!currentEntry.sourceMangaId || resolved.switchedFromSourceId) &&
              (currentEntry.sourceId !== detail.sourceId || currentEntry.sourceMangaId !== detail.sourceMangaId);
            if (needsEntryBind && syncedSourceBindingRef.current !== bindKey) {
              syncedSourceBindingRef.current = bindKey;
              const nextTotal = Math.max(currentEntry.totalChapters, computeTotalChaptersFromDetail(detail));
              void onUpdateEntry({
                ...currentEntry,
                sourceId: detail.sourceId,
                sourceMangaId: detail.sourceMangaId,
                sourceUrl: detail.sourceUrl,
                totalChapters: nextTotal,
              });
            }
          }
          return;
        }

        setSeriesDetail(resolved.detail);
        if (resolved.detail?.warning || resolved.error) {
          setSeriesError(resolved.detail?.warning || resolved.error || 'Could not load manga chapters.');
        } else if (!resolved.detail) {
          setSeriesError(`No chapters found for "${session.title}" on any installed source.`);
        }
      } catch (err) {
        if (!cancelled) {
          setSeriesError(err instanceof Error ? err.message : 'Could not load manga chapters.');
        }
      } finally {
        if (!cancelled) setSeriesLoading(false);
      }
    }

    void loadSeries();
    return () => {
      cancelled = true;
    };
    // Only re-run when target series identity or chosen source changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.mangaKey, session?.sourceId, session?.sourceMangaId, session?.sourceUrl]);

  // Open Chapter Pages when session.chapterId changes (with automatic cross-source fallback if pages fail/empty)
  useEffect(() => {
    if (!session?.chapterId || showChaptersView) {
      return;
    }

    const preloadKey = `${session.chapterId}:${session.sourceId}`;
    if (preloadedPagesRef.current && preloadedPagesRef.current.key === preloadKey) {
      const pre = preloadedPagesRef.current;
      preloadedPagesRef.current = null;
      setPagesLoading(false);
      setPagesError(null);
      setPagesWarning(pre.warning || null);
      setPages(pre.pages);
      const startIdx = Math.min(pre.pages.length - 1, Math.max(0, session.startPage || 0));
      setCurrentPage(startIdx);
      return;
    }

    let cancelled = false;
    setPagesLoading(true);
    setPagesError(null);
    setPagesWarning(null);
    setPages([]);
    setCurrentPage(session.startPage || 0);
    initialJumpDoneRef.current = '';

    const activeSrcId = session.sourceId || 'weebcentral';
    const activeChapterId = session.chapterId;
    const activeChapterNum = session.chapterNumber ?? 0;

    async function loadPagesWithFallback() {
      if (!session) return;
      let directErr: string | null = null;
      let directWarning: string | null = null;

      try {
        const res = await fetchMangaChapterPages(
          activeSrcId,
          activeChapterId,
          activeChapterId.startsWith('http') ? activeChapterId : undefined,
          effectiveBaseUrl
        );
        if (cancelled) return;
        if (res.pages?.length > 0 && !res.sourceBlocked) {
          setPages(res.pages);
          if (res.warning) setPagesWarning(res.warning);
          setReadChaptersMap(markChapterReadLocal(session.mangaKey, activeChapterId, true));
          const startIdx = Math.min(res.pages.length - 1, Math.max(0, session.startPage || 0));
          setCurrentPage(startIdx);
          if (currentEntry) {
            void onUpdateReadingProgress(
              currentEntry.mangaKey,
              activeChapterId,
              activeChapterNum,
              startIdx,
              res.pages.length,
              true
            );
          }
          return;
        }
        directWarning = res.warning || null;
      } catch (err) {
        directErr = err instanceof Error ? err.message : 'Failed to load chapter pages.';
      }

      if (cancelled) return;

      // Automatically fall back to another source that has this chapter when current source returns 0 pages or fails
      if (activeChapterNum > 0) {
        const triedKey = `${session.mangaKey}:${activeChapterNum}`;
        const nextTried = Array.from(new Set([...(pageFallbackTriedRef.current[triedKey] || []), activeSrcId]));
        pageFallbackTriedRef.current[triedKey] = nextTried;

        const resolved = await resolveBestMangaSeriesWithChapters({
          titles: candidateTitles.length > 0 ? candidateTitles : [session.title],
          installedSources,
          excludeSourceIds: nextTried,
          requiredChapterNumber: activeChapterNum,
          allowFallback: true,
        }).catch(() => null);

        if (cancelled) return;
        const altDetail = resolved?.detail;
        const matchedCh = altDetail?.chapters.find(
          (c) => Math.abs(c.chapterNumber - activeChapterNum) < 0.05
        );
        if (altDetail && matchedCh) {
          const altRes = await fetchMangaChapterPages(
            altDetail.sourceId,
            matchedCh.id,
            matchedCh.url,
            resolved?.baseUrl
          ).catch(() => null);

          if (!cancelled && altRes && altRes.pages.length > 0 && !altRes.sourceBlocked) {
            resolvedSeriesKeyRef.current = `${session.mangaKey}:${altDetail.sourceId}:${altDetail.sourceMangaId}`;
            preloadedPagesRef.current = {
              key: `${matchedCh.id}:${altDetail.sourceId}`,
              pages: altRes.pages,
              warning: altRes.warning,
            };
            setSeriesDetail(altDetail);
            setPages(altRes.pages);
            setPagesError(null);
            setPagesWarning(altRes.warning || null);
            setFallbackNotice(
              `Auto-switched to ${altDetail.sourceName} for Ch ${matchedCh.chapterNumber} (previous source had no images).`
            );
            setReadChaptersMap(markChapterReadLocal(session.mangaKey, matchedCh.id, true));
            const startIdx = Math.min(altRes.pages.length - 1, Math.max(0, session.startPage || 0));
            setCurrentPage(startIdx);
            onUpdateSession({
              ...session,
              sourceId: altDetail.sourceId,
              sourceMangaId: altDetail.sourceMangaId,
              sourceUrl: altDetail.sourceUrl,
              baseUrl: resolved?.baseUrl,
              chapterId: matchedCh.id,
              chapterTitle: matchedCh.title,
              chapterNumber: matchedCh.chapterNumber,
            });
            if (currentEntry) {
              void onUpdateReadingProgress(
                currentEntry.mangaKey,
                matchedCh.id,
                matchedCh.chapterNumber,
                startIdx,
                altRes.pages.length,
                true
              );
            }
            return;
          }
        }
      }

      if (directWarning) setPagesWarning(directWarning);
      else setPagesError(directErr || 'This chapter returned 0 images across available sources.');
    }

    void loadPagesWithFallback().finally(() => {
      if (!cancelled) setPagesLoading(false);
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.chapterId, session?.sourceId, showChaptersView]);

  // Scroll to startPage once in vertical mode
  useEffect(() => {
    if (
      !session?.chapterId ||
      showChaptersView ||
      prefs.readingMode !== 'vertical' ||
      pages.length === 0
    ) {
      return;
    }
    const key = `${session.chapterId}:${session.startPage || 0}`;
    if (initialJumpDoneRef.current === key) return;
    initialJumpDoneRef.current = key;

    const targetIdx = Math.min(pages.length - 1, Math.max(0, session.startPage || 0));
    if (targetIdx > 0) {
      window.setTimeout(() => {
        pageRefs.current[targetIdx]?.scrollIntoView({ behavior: 'auto', block: 'start' });
      }, 120);
    }
  }, [pages.length, prefs.readingMode, session?.chapterId, session?.startPage, showChaptersView]);

  // Track visible page in vertical mode
  useEffect(() => {
    if (
      !session?.chapterId ||
      showChaptersView ||
      prefs.readingMode !== 'vertical' ||
      pages.length === 0
    ) {
      return;
    }

    const observer = new IntersectionObserver(
      (entriesList) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const item of entriesList) {
          if (!item.isIntersecting) continue;
          const idx = Number((item.target as HTMLElement).dataset.pageIndex);
          if (Number.isInteger(idx) && item.intersectionRatio >= bestRatio) {
            bestRatio = item.intersectionRatio;
            bestIdx = idx;
          }
        }
        if (bestIdx >= 0) {
          setCurrentPage(bestIdx);
          if (currentEntry && session.chapterId) {
            const flush = bestIdx >= pages.length - 1;
            void onUpdateReadingProgress(
              currentEntry.mangaKey,
              session.chapterId,
              session.chapterNumber ?? 0,
              bestIdx,
              pages.length,
              flush
            );
          }
        }
      },
      { threshold: [0.25, 0.55] }
    );

    for (const el of pageRefs.current) {
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [
    currentEntry,
    onUpdateReadingProgress,
    pages.length,
    prefs.readingMode,
    session?.chapterId,
    session?.chapterNumber,
    showChaptersView,
  ]);

  // Preload next 2 images in paged mode
  useEffect(() => {
    if (prefs.readingMode === 'vertical' || pages.length === 0 || showChaptersView) return;
    for (const offset of [1, 2]) {
      const next = pages[currentPage + offset];
      if (next) {
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
        img.src = next.url;
      }
    }
  }, [currentPage, pages, prefs.readingMode, showChaptersView]);

  const openChapter = useCallback(
    (ch: MangaChapterItem, startPage = 0) => {
      if (!session) return;
      setShowChaptersView(false);
      setReadChaptersMap(markChapterReadLocal(session.mangaKey, ch.id, true));
      onUpdateSession({
        ...session,
        sourceId: seriesDetail?.sourceId || session.sourceId,
        sourceMangaId: seriesDetail?.sourceMangaId || session.sourceMangaId,
        sourceUrl: seriesDetail?.sourceUrl || session.sourceUrl,
        chapterId: ch.id,
        chapterTitle: ch.title,
        chapterNumber: ch.chapterNumber,
        startPage,
      });
      readerContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [onUpdateSession, seriesDetail, session]
  );

  const activeChapterIdx = useMemo(() => {
    if (!session?.chapterId) return -1;
    return chaptersAsc.findIndex((c) => c.id === session.chapterId);
  }, [chaptersAsc, session?.chapterId]);

  const prevChapter = activeChapterIdx > 0 ? chaptersAsc[activeChapterIdx - 1] : null;
  const nextChapter =
    activeChapterIdx >= 0 && activeChapterIdx < chaptersAsc.length - 1
      ? chaptersAsc[activeChapterIdx + 1]
      : null;

  const goPaged = useCallback(
    (delta: 1 | -1) => {
      if (!session?.chapterId || pages.length === 0) return;
      const target = currentPage + delta;
      if (target < 0) {
        if (prevChapter) openChapter(prevChapter, 0);
        return;
      }
      if (target >= pages.length) {
        if (nextChapter) openChapter(nextChapter, 0);
        return;
      }
      setCurrentPage(target);
      if (currentEntry) {
        void onUpdateReadingProgress(
          currentEntry.mangaKey,
          session.chapterId,
          session.chapterNumber ?? 0,
          target,
          pages.length,
          target === pages.length - 1
        );
      }
      readerContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [
      currentEntry,
      currentPage,
      nextChapter,
      onUpdateReadingProgress,
      openChapter,
      pages.length,
      prevChapter,
      session,
    ]
  );

  const toggleFullscreen = useCallback(async () => {
    const el = readerContainerRef.current;
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Fallback handled by state
      }
      setIsFullscreen(false);
      return;
    }

    if (isFullscreen) {
      setIsFullscreen(false);
      return;
    }

    setIsFullscreen(true);
    if (el && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
      } catch {
        // Fixed viewport overlay remains active when native fullscreen is blocked (e.g. iframe restrictions)
      }
    }
  }, [isFullscreen]);

  // Sync fullscreen state when native fullscreen changes (e.g. Esc key) or chapter closes
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isFullscreen]);

  useEffect(() => {
    if ((!session?.chapterId || showChaptersView) && isFullscreen) {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
      setIsFullscreen(false);
    }
  }, [isFullscreen, session?.chapterId, showChaptersView]);

  // Reader keyboard shortcuts: N/B for next/prev chapter, F for fullscreen, Escape to exit, Arrows for paged mode
  useEffect(() => {
    if (!session?.chapterId || showChaptersView) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const lower = e.key.toLowerCase();
      if (lower === 'n') {
        if (nextChapter) {
          e.preventDefault();
          openChapter(nextChapter, 0);
        }
        return;
      }
      if (lower === 'b') {
        if (prevChapter) {
          e.preventDefault();
          openChapter(prevChapter, 0);
        }
        return;
      }
      if (lower === 'f') {
        e.preventDefault();
        void toggleFullscreen();
        return;
      }
      if (lower === 'o') {
        e.preventDefault();
        updatePrefs({ hideFullscreenOverlay: !prefs.hideFullscreenOverlay });
        return;
      }
      if (e.key === 'Escape' && isFullscreen) {
        e.preventDefault();
        void toggleFullscreen();
        return;
      }

      if (prefs.readingMode !== 'vertical') {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          goPaged(prefs.readingMode === 'rtl' ? -1 : 1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goPaged(prefs.readingMode === 'rtl' ? 1 : -1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    goPaged,
    isFullscreen,
    nextChapter,
    openChapter,
    prefs.hideFullscreenOverlay,
    prefs.readingMode,
    prevChapter,
    session?.chapterId,
    showChaptersView,
    toggleFullscreen,
    updatePrefs,
  ]);

  const handleSwitchSource = useCallback(
    (nextSourcePkgOrId: string, allowAutoFallback = false) => {
      if (!session) return;
      const src = installedSources.find(
        (s) => s.pkg === nextSourcePkgOrId || s.sourceId === nextSourcePkgOrId
      );
      if (!src) return;
      const sourceId = src.adapterId === 'generic' ? src.sourceId : src.adapterId;
      resolvedSeriesKeyRef.current = '';
      manualSourcePickRef.current = allowAutoFallback ? '' : `${session.mangaKey}:${sourceId}`;
      setFallbackNotice(null);
      setShowChaptersView(true);
      onUpdateSession({
        ...session,
        sourceId,
        sourceMangaId: '',
        sourceUrl: '',
        baseUrl: src.baseUrl,
        chapterId: undefined,
        chapterTitle: undefined,
        chapterNumber: undefined,
        startPage: 0,
      });
    },
    [installedSources, onUpdateSession, session]
  );

  const handleAddToLibrary = async () => {
    if (!session) return;
    await onTrackAndBindSource({
      anilistMedia: session.anilistMedia,
      entry: currentEntry,
      sourceId: seriesDetail?.sourceId || session.sourceId,
      sourceMangaId: seriesDetail?.sourceMangaId || session.sourceMangaId,
      sourceUrl: seriesDetail?.sourceUrl || session.sourceUrl || '',
      title: seriesDetail?.title || session.title,
      coverImage: seriesDetail?.coverImage || session.coverImage,
      totalChapters: effectiveTotalChapters || undefined,
    });
  };

  const handleSetReadStatus = useCallback(
    async (nextStatus: MangaReadStatus) => {
      if (!session || !currentEntry) return;
      let nextTotal = Math.max(currentEntry.totalChapters, effectiveTotalChapters);
      if (nextStatus === 'completed') {
        if (nextTotal === 0) {
          const lookedUp = await resolveMangaChapterCount(currentEntry).catch(() => ({ totalChapters: 0 }));
          if (lookedUp.totalChapters > 0) nextTotal = lookedUp.totalChapters;
        }
        if (seriesDetail?.chapters?.length) {
          setReadChaptersMap(
            markChaptersReadLocal(
              session.mangaKey,
              seriesDetail.chapters.map((c) => c.id),
              true
            )
          );
        }
        const completedChapter = nextTotal > 0 ? Math.max(currentEntry.currentChapter, nextTotal) : currentEntry.currentChapter;
        await onUpdateEntry({
          ...currentEntry,
          readStatus: 'completed',
          totalChapters: nextTotal,
          currentChapter: completedChapter,
        });
        return;
      }

      await onUpdateEntry({
        ...currentEntry,
        readStatus: nextStatus,
        totalChapters: nextTotal,
      });
    },
    [currentEntry, effectiveTotalChapters, onUpdateEntry, seriesDetail?.chapters, session]
  );

  const handleToggleSingleChapterRead = useCallback(
    async (ch: MangaChapterItem, markAsRead: boolean) => {
      if (!session) return;
      setReadChaptersMap(markChapterReadLocal(session.mangaKey, ch.id, markAsRead));
      if (!currentEntry) return;

      if (markAsRead) {
        if (ch.chapterNumber > currentEntry.currentChapter) {
          await onStepChapter(currentEntry.mangaKey, ch.chapterNumber);
        }
      } else if (currentEntry.readStatus === 'completed' || ch.chapterNumber <= currentEntry.currentChapter) {
        const lowerPrev = chaptersAsc
          .filter((c) => c.chapterNumber < ch.chapterNumber)
          .pop();
        const fallbackPrev = lowerPrev ? lowerPrev.chapterNumber : Math.max(0, Math.floor(ch.chapterNumber) - 1);
        const nextStatus: MangaReadStatus =
          currentEntry.readStatus === 'completed' ? 'reading' : currentEntry.readStatus;
        await onUpdateEntry({
          ...currentEntry,
          currentChapter: clampChapterNum(fallbackPrev),
          readStatus: nextStatus,
        });
      }
    },
    [chaptersAsc, currentEntry, onStepChapter, onUpdateEntry, session]
  );

  const handleMarkPreviousRead = useCallback(
    async (ch: MangaChapterItem) => {
      if (!session) return;
      const targetIdx = chaptersAsc.findIndex((c) => c.id === ch.id);
      const ids = (targetIdx >= 0 ? chaptersAsc.slice(0, targetIdx + 1) : chaptersAsc.filter((c) => c.chapterNumber <= ch.chapterNumber)).map(
        (c) => c.id
      );
      setReadChaptersMap(markChaptersReadLocal(session.mangaKey, ids, true));

      if (!currentEntry) return;
      const targetChapter = Math.max(currentEntry.currentChapter, ch.chapterNumber);
      const total = Math.max(currentEntry.totalChapters, effectiveTotalChapters);
      const nextStatus = resolveMangaStatusForChapter(currentEntry.readStatus, targetChapter, total);
      await onUpdateEntry({
        ...currentEntry,
        currentChapter: clampChapterNum(targetChapter),
        totalChapters: total,
        readStatus: nextStatus,
      });
    },
    [chaptersAsc, currentEntry, effectiveTotalChapters, onUpdateEntry, session]
  );

  const handleMarkAllChaptersRead = useCallback(async () => {
    if (!session || !seriesDetail?.chapters?.length) return;
    setReadChaptersMap(
      markChaptersReadLocal(
        session.mangaKey,
        seriesDetail.chapters.map((c) => c.id),
        true
      )
    );
    if (currentEntry) {
      await handleSetReadStatus('completed');
    }
  }, [currentEntry, handleSetReadStatus, seriesDetail?.chapters, session]);

  const handleClearAllChaptersRead = useCallback(async () => {
    if (!session) return;
    setReadChaptersMap(clearReadChaptersLocal(session.mangaKey));
    if (currentEntry) {
      await onUpdateEntry({
        ...currentEntry,
        currentChapter: 0,
        readStatus: currentEntry.readStatus === 'completed' ? 'reading' : currentEntry.readStatus,
      });
    }
  }, [currentEntry, onUpdateEntry, session]);

  const activeChapterObj = useMemo(
    () => (session?.chapterId ? chaptersAsc.find((c) => c.id === session.chapterId) : undefined),
    [chaptersAsc, session?.chapterId]
  );

  // --- Continue Reading Hub when no session is open ---
  if (!session) {
    const continueEntries = entries
      .filter((e) => (e.resumeChapterNum ?? 0) > 0 || e.readStatus === 'reading')
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);

    return (
      <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
        <div className={`${PANEL_HEADER} px-4 py-2.5 flex items-center justify-between gap-2`}>
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#FFE27D]" />
            <h1 className="text-sm sm:text-base font-bold">Manga Reader · Continue Reading</h1>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onGoLibrary} className={`px-3 py-1 text-xs font-bold ${BTN_SILVER}`}>
              Library
            </button>
            <button type="button" onClick={onGoBrowse} className={`px-3 py-1 text-xs font-bold ${BTN_GOLD}`}>
              Browse Manga
            </button>
          </div>
        </div>

        {continueEntries.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-bold text-[#1E4770] dark:text-[#E6EEF6]">Ready to read</p>
            <p className="text-xs text-[#5D738A] dark:text-[#93ADC7] max-w-md mx-auto">
              Pick any title from your Library or Browse sources (WeebCentral, MangaPill, or Keiyoushi repos) to open chapters right here.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button type="button" onClick={onGoBrowse} className={`px-4 py-2 text-xs font-bold ${BTN_GOLD}`}>
                Browse Manga
              </button>
              <button type="button" onClick={onGoLibrary} className={`px-4 py-2 text-xs font-bold ${BTN_SILVER}`}>
                Open Library
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {continueEntries.map((entry) => (
              <div
                key={entry.mangaKey}
                className="bg-[#F6FAFE] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] p-3 flex gap-3"
              >
                <button
                  type="button"
                  onClick={() => onOpenEntry(entry)}
                  className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0"
                >
                  <AnimePoster src={entry.coverImage} alt={entry.title} className="w-16 h-24" />
                </button>
                <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <button
                      type="button"
                      onClick={() => onOpenEntry(entry)}
                      className="text-sm font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline line-clamp-2 text-left"
                    >
                      {entry.title}
                    </button>
                    <p className="mt-1 text-xs text-[#4C5F73] dark:text-[#93ADC7] tabular-nums">
                      Ch {entry.currentChapter}
                      {entry.totalChapters > 0 ? ` / ${entry.totalChapters}` : ''} · {entry.sourceId}
                    </p>
                    {entry.resumeChapterId && (entry.resumeChapterNum ?? 0) > 0 && (
                      <p className="mt-0.5 text-[11px] font-bold text-[#B45309] dark:text-amber-400 tabular-nums">
                        Resume Ch {entry.resumeChapterNum}
                        {entry.resumeTotalPages ? ` · Page ${(entry.resumePage || 0) + 1}/${entry.resumeTotalPages}` : ''}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenEntry(entry)}
                    className={`inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-bold ${BTN_GOLD}`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    {entry.resumeChapterId ? `Resume Ch ${entry.resumeChapterNum}` : 'Open Chapters'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  const isReadingChapter = Boolean(session.chapterId) && !showChaptersView;
  const activeChapterIsRead = activeChapterObj
    ? isChapterMarkedRead(activeChapterObj, currentEntry, readSet)
    : session.chapterId
      ? readSet.has(session.chapterId)
      : false;
  const resumeTargetChapter = currentEntry?.resumeChapterId
    ? chaptersAsc.find((c) => c.id === currentEntry.resumeChapterId)
    : undefined;
  const nextUnreadChapter =
    chaptersAsc.find((c) => !isChapterMarkedRead(c, currentEntry, readSet)) ||
    chaptersAsc[0];
  const primaryStartChapter = resumeTargetChapter || nextUnreadChapter;

  const imgFitCls =
    prefs.fitMode === 'height'
      ? 'max-h-[88vh] w-auto mx-auto object-contain'
      : prefs.fitMode === 'original'
        ? 'max-w-none mx-auto'
        : 'w-full max-w-[880px] mx-auto h-auto';

  const isFullscreenOverlayHidden = isFullscreen && prefs.hideFullscreenOverlay;

  return (
    <div className="space-y-4">
      {/* --- Chapter Reader Mode --- */}
      {isReadingChapter ? (
        <div
          ref={readerContainerRef}
          className={
            isFullscreen
              ? 'fixed inset-0 z-50 overflow-y-auto bg-[#0B1017] text-[#E6EEF6]'
              : 'border border-[#9AB0C6] dark:border-[#2E4866] bg-[#0B1017] text-[#E6EEF6]'
          }
        >
          {isFullscreenOverlayHidden && (
            <div className="fixed top-2 right-2 z-40 flex items-center gap-1.5 p-2 opacity-0 hover:opacity-100 focus-within:opacity-100 transition-opacity">
              <button
                type="button"
                onClick={() => updatePrefs({ hideFullscreenOverlay: false })}
                title="Show reader overlay (O)"
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold shadow-lg ${BTN_SILVER}`}
              >
                <Eye className="w-3.5 h-3.5" />
                Show Overlay
              </button>
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                title="Exit fullscreen (F / Esc)"
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold shadow-lg ${BTN_GOLD}`}
              >
                <Minimize2 className="w-3.5 h-3.5" />
                Exit
              </button>
            </div>
          )}

          {!isFullscreenOverlayHidden && (
          <div className="sticky top-0 z-30 bg-[#121D2C]/95 backdrop-blur-xs border-b border-[#2E4866] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (isFullscreen) {
                    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
                    setIsFullscreen(false);
                  }
                  setShowChaptersView(true);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold shrink-0 ${BTN_SILVER}`}
              >
                <List className="w-3.5 h-3.5" />
                Chapters
              </button>
              <div className="min-w-0">
                <p className="text-xs font-bold text-white truncate max-w-[200px] sm:max-w-xs">{session.title}</p>
                <p className="text-[11px] text-[#93ADC7] truncate tabular-nums">
                  {session.chapterTitle || `Ch ${session.chapterNumber ?? ''}`}
                  {pages.length > 0 ? ` · Page ${currentPage + 1}/${pages.length}` : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={!prevChapter}
                  onClick={() => prevChapter && openChapter(prevChapter, 0)}
                  aria-label="Previous chapter (B)"
                  title="Previous chapter (B)"
                  className={`p-1.5 disabled:opacity-35 ${BTN_SILVER}`}
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>

                {chaptersAsc.length > 0 && (
                  <select
                    value={session.chapterId}
                    onChange={(e) => {
                      const target = chaptersAsc.find((c) => c.id === e.target.value);
                      if (target) openChapter(target, 0);
                    }}
                    aria-label="Jump to chapter"
                    className={`px-2 py-1 text-xs max-w-[145px] ${INPUT_CLS}`}
                  >
                    {chaptersAsc.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.title}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  disabled={!nextChapter}
                  onClick={() => nextChapter && openChapter(nextChapter, 0)}
                  aria-label="Next chapter (N)"
                  title="Next chapter (N)"
                  className={`p-1.5 disabled:opacity-35 ${BTN_SILVER}`}
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <select
                value={prefs.readingMode}
                onChange={(e) => updatePrefs({ readingMode: e.target.value as MangaReadingMode })}
                aria-label="Reading direction"
                className={`px-2 py-1 text-xs font-bold ${INPUT_CLS}`}
              >
                <option value="vertical">Vertical Strip</option>
                <option value="rtl">Paged (RTL)</option>
                <option value="ltr">Paged (LTR)</option>
              </select>

              <select
                value={prefs.fitMode}
                onChange={(e) => updatePrefs({ fitMode: e.target.value as MangaFitMode })}
                aria-label="Image fit mode"
                className={`px-2 py-1 text-xs font-bold ${INPUT_CLS}`}
              >
                <option value="width">Fit Width</option>
                <option value="height">Fit Height</option>
                <option value="original">Original</option>
              </select>

              <button
                type="button"
                onClick={() => {
                  const targetCh: MangaChapterItem = activeChapterObj || {
                    id: session.chapterId || '',
                    title: session.chapterTitle || `Ch ${session.chapterNumber ?? 0}`,
                    chapterNumber: session.chapterNumber ?? 0,
                    url: '',
                  };
                  void handleToggleSingleChapterRead(targetCh, !activeChapterIsRead);
                }}
                aria-label={activeChapterIsRead ? 'Chapter marked as read (click to unmark)' : 'Mark chapter as read'}
                title={activeChapterIsRead ? 'Marked as read (click to unmark)' : 'Mark chapter as read'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${
                  activeChapterIsRead
                    ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border border-[#79AC30] dark:border-[#5D8C22]'
                    : BTN_SILVER
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{activeChapterIsRead ? 'Read' : 'Mark Read'}</span>
              </button>

              <button
                type="button"
                onClick={() => updatePrefs({ hideFullscreenOverlay: !prefs.hideFullscreenOverlay })}
                aria-label={
                  prefs.hideFullscreenOverlay ? 'Show overlay in fullscreen (O)' : 'Hide overlay in fullscreen (O)'
                }
                title={
                  prefs.hideFullscreenOverlay
                    ? 'Overlay hidden in fullscreen (O)'
                    : 'Remove overlay in fullscreen (O)'
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${
                  prefs.hideFullscreenOverlay ? BTN_GOLD : BTN_SILVER
                }`}
              >
                {prefs.hideFullscreenOverlay ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span className="hidden md:inline">
                  {prefs.hideFullscreenOverlay ? 'FS Overlay Off' : 'Hide FS Overlay'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? 'Exit fullscreen (F)' : 'Enter fullscreen (F)'}
                title={isFullscreen ? 'Exit fullscreen (F / Esc)' : 'Fullscreen (F)'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${
                  isFullscreen ? BTN_GOLD : BTN_SILVER
                }`}
              >
                {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
              </button>
            </div>
          </div>
          )}

          <div className={isFullscreenOverlayHidden ? 'min-h-screen flex flex-col items-center' : 'p-2 sm:p-4 min-h-[60vh] flex flex-col items-center'}>
            {!isFullscreenOverlayHidden && fallbackNotice && !pagesLoading && !pagesError && (
              <div className="mb-3 px-3 py-1.5 text-[11px] font-bold bg-[#18283B] border border-[#34506E] text-[#FFE27D] rounded-xs">
                {fallbackNotice}
              </div>
            )}
            {pagesLoading ? (
              <div className="py-20 text-center text-xs text-[#93ADC7]">Loading chapter pages...</div>
            ) : pagesWarning || pagesError ? (
              <div className="my-12 max-w-md bg-[#182332] border border-[#3E5571] p-5 text-center space-y-3">
                <p className="text-xs text-rose-300">{pagesWarning || pagesError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSwitchSource('weebcentral')}
                    className={`px-3 py-1.5 text-xs font-bold ${BTN_GOLD}`}
                  >
                    Try WeebCentral
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchSource('mangapill')}
                    className={`px-3 py-1.5 text-xs font-bold ${BTN_SILVER}`}
                  >
                    Try MangaPill
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchSource('mangadex')}
                    className={`px-3 py-1.5 text-xs font-bold ${BTN_SILVER}`}
                  >
                    Try MangaDex
                  </button>
                </div>
              </div>
            ) : prefs.readingMode === 'vertical' ? (
              <div className={`w-full flex flex-col items-center ${prefs.pageGap ? 'gap-2' : 'gap-0'}`}>
                {pages.map((p, idx) => (
                  <div
                    key={`${session.chapterId}:${p.index}`}
                    ref={(el) => {
                      pageRefs.current[idx] = el;
                    }}
                    data-page-index={idx}
                    className="w-full flex justify-center"
                  >
                    <img
                      src={p.url}
                      alt={`Page ${idx + 1}`}
                      loading={Math.abs(idx - (session.startPage || 0)) <= 4 ? 'eager' : 'lazy'}
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className={`${imgFitCls} bg-[#111822] select-none`}
                    />
                  </div>
                ))}

                <div className="mt-6 mb-4 w-full max-w-[680px] bg-[#131E2C] border border-[#2E4866] p-4 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setShowChaptersView(true)}
                    className={`px-3 py-1.5 text-xs font-bold ${BTN_SILVER}`}
                  >
                    Chapter List
                  </button>
                  {nextChapter ? (
                    <button
                      type="button"
                      onClick={() => openChapter(nextChapter, 0)}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold ${BTN_GOLD}`}
                    >
                      Read Next: {nextChapter.title}
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  ) : currentEntry && currentEntry.readStatus !== 'completed' ? (
                    <button
                      type="button"
                      onClick={() => void handleSetReadStatus('completed')}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold ${BTN_GREEN}`}
                    >
                      <CheckCheck className="w-4 h-4" />
                      Mark Series Completed
                    </button>
                  ) : (
                    <span className="text-xs font-bold text-[#93ADC7]">End of available chapters</span>
                  )}
                </div>
              </div>
            ) : (
              <div className="w-full flex flex-col items-center space-y-3">
                <div className="relative w-full flex justify-center overflow-auto">
                  {pages[currentPage] && (
                    <img
                      src={pages[currentPage].url}
                      alt={`Page ${currentPage + 1}`}
                      referrerPolicy="no-referrer"
                      className={`${imgFitCls} bg-[#111822] select-none`}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => goPaged(prefs.readingMode === 'rtl' ? 1 : -1)}
                    aria-label="Previous page"
                    className="absolute inset-y-0 left-0 w-1/3 cursor-pointer opacity-0"
                  />
                  <button
                    type="button"
                    onClick={() => goPaged(prefs.readingMode === 'rtl' ? -1 : 1)}
                    aria-label="Next page"
                    className="absolute inset-y-0 right-0 w-2/3 cursor-pointer opacity-0"
                  />
                </div>

                {!isFullscreenOverlayHidden && (
                  <div className="w-full max-w-[680px] bg-[#131E2C] border border-[#2E4866] px-4 py-2.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => goPaged(-1)}
                      disabled={currentPage === 0 && !prevChapter}
                      className={`px-3 py-1 text-xs font-bold disabled:opacity-40 ${BTN_SILVER}`}
                    >
                      Prev Page
                    </button>
                    <div className="flex-1 flex items-center gap-2">
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0, pages.length - 1)}
                        value={currentPage}
                        onChange={(e) => setCurrentPage(Number(e.target.value))}
                        aria-label="Page scrubber"
                        className="w-full accent-[#F6A623]"
                      />
                      <span className="text-xs font-bold tabular-nums whitespace-nowrap">
                        {currentPage + 1} / {pages.length}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => goPaged(1)}
                      disabled={currentPage >= pages.length - 1 && !nextChapter}
                      className={`px-3 py-1 text-xs font-bold disabled:opacity-40 ${BTN_GOLD}`}
                    >
                      {currentPage >= pages.length - 1 && nextChapter ? 'Next Ch.' : 'Next Page'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* --- Series & Chapter Hub --- */
        <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
          <div className={`${PANEL_HEADER} px-4 py-2.5 flex flex-wrap items-center justify-between gap-2`}>
            <div className="flex items-center gap-2 min-w-0">
              {onBack ? (
                <button
                  type="button"
                  onClick={onBack}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold shrink-0 ${BTN_SILVER}`}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {backLabel || 'Back'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onUpdateSession(null)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold shrink-0 ${BTN_SILVER}`}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Continue Hub
                </button>
              )}
              <h1 className="text-sm sm:text-base font-bold truncate">{seriesDetail?.title || session.title}</h1>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={session.sourceId}
                onChange={(e) => handleSwitchSource(e.target.value)}
                aria-label="Switch manga source"
                className={`px-2 py-1 text-xs font-bold ${INPUT_CLS}`}
              >
                {installedSources.map((src) => {
                  const val = src.adapterId === 'generic' ? src.sourceId : src.adapterId;
                  return (
                    <option key={src.pkg} value={val}>
                      Source: {src.name}
                    </option>
                  );
                })}
              </select>
              {session.chapterId && (
                <button
                  type="button"
                  onClick={() => setShowChaptersView(false)}
                  className={`px-3 py-1 text-xs font-bold ${BTN_GOLD}`}
                >
                  Resume Page
                </button>
              )}
            </div>
          </div>

          <div className="p-4 space-y-4">
            <div className="flex flex-col sm:flex-row gap-4">
              <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0 self-start">
                <AnimePoster
                  src={seriesDetail?.coverImage || session.coverImage || ''}
                  alt={seriesDetail?.title || session.title}
                  className="w-32 h-44"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-2.5">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-[#004C99] dark:text-[#7CC4FA]">
                    {seriesDetail?.title || session.title}
                  </h2>
                  <p className="text-xs text-[#4C5F73] dark:text-[#93ADC7] mt-0.5">
                    {seriesDetail?.sourceName || session.sourceId}
                    {seriesDetail?.author ? ` · ${seriesDetail.author}` : ''}
                    {seriesDetail?.status ? ` · ${seriesDetail.status}` : ''}
                    {effectiveTotalChapters > 0
                      ? ` · ${effectiveTotalChapters} chapters`
                      : chaptersAsc.length > 0
                        ? ` · ${chaptersAsc.length} chapters`
                        : ''}
                  </p>
                </div>

                {(seriesDetail?.description || session.anilistMedia?.description) && (
                  <p className="text-xs text-[#2D3E50] dark:text-[#C8D7E6] line-clamp-4 leading-relaxed">
                    {(seriesDetail?.description || session.anilistMedia?.description || '').replace(/<[^>]+>/g, '')}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {primaryStartChapter && (
                    <button
                      type="button"
                      onClick={() =>
                        openChapter(
                          primaryStartChapter,
                          resumeTargetChapter?.id === primaryStartChapter.id ? currentEntry?.resumePage || 0 : 0
                        )
                      }
                      className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold ${BTN_GOLD}`}
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      {resumeTargetChapter
                        ? `Resume Ch ${resumeTargetChapter.chapterNumber}`
                        : `Read ${primaryStartChapter.title}`}
                    </button>
                  )}

                  {currentEntry ? (
                    <>
                      <select
                        value={currentEntry.readStatus}
                        onChange={(e) => void handleSetReadStatus(e.target.value as MangaReadStatus)}
                        aria-label="Library read status"
                        className={`px-2.5 py-1.5 text-xs font-bold ${INPUT_CLS}`}
                      >
                        {READ_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {MANGA_STATUS_LABELS[s]}
                          </option>
                        ))}
                      </select>

                      {currentEntry.readStatus !== 'completed' && (
                        <button
                          type="button"
                          onClick={() => void handleSetReadStatus('completed')}
                          title="Mark series Completed and set all chapters read"
                          className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold ${BTN_GREEN}`}
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          Mark Completed
                        </button>
                      )}

                      <span className="px-2.5 py-1.5 text-xs font-bold tabular-nums bg-[#EEF4FA] dark:bg-[#19283B] border border-[#B8C9DA] dark:border-[#34506E] text-[#1E4770] dark:text-[#7CC4FA]">
                        Ch {clampChapterNum(currentEntry.currentChapter)}
                        {effectiveTotalChapters > 0 ? ` / ${effectiveTotalChapters}` : ''}
                      </span>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleAddToLibrary()}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold ${BTN_GREEN}`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add to Library
                    </button>
                  )}
                </div>

                {sourceMatches.length > 1 && (
                  <div className="pt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-[#5D738A] dark:text-[#93ADC7] font-bold">Source matches:</span>
                    {sourceMatches.slice(0, 5).map((match) => (
                      <button
                        key={`${match.sourceId}:${match.sourceMangaId}`}
                        type="button"
                        onClick={() =>
                          onUpdateSession({
                            ...session,
                            sourceId: match.sourceId,
                            sourceMangaId: match.sourceMangaId,
                            sourceUrl: match.sourceUrl,
                            baseUrl: match.baseUrl,
                            chapterId: undefined,
                          })
                        }
                        className={`px-2 py-0.5 border rounded-xs truncate max-w-[180px] ${
                          match.sourceMangaId === session.sourceMangaId
                            ? 'bg-[#FFE27D] text-[#2F1D00] border-[#B5720C] font-bold'
                            : 'bg-[#F6FAFE] dark:bg-[#131E2C] border-[#B8C9DA] dark:border-[#2E4866] text-[#004C99] dark:text-[#7CC4FA]'
                        }`}
                      >
                        {match.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {fallbackNotice && (
              <div className="px-3 py-2 text-xs font-bold bg-[#EEF5FD] dark:bg-[#17283D] border border-[#9AB0C6] dark:border-[#34506E] text-[#1E4770] dark:text-[#7CC4FA] flex items-center justify-between gap-2">
                <span>{fallbackNotice}</span>
                <button
                  type="button"
                  onClick={() => setFallbackNotice(null)}
                  className="text-[11px] font-bold hover:underline shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {seriesError && (
              <div className="p-3 text-xs bg-[#FEF2F2] dark:bg-rose-950/30 border border-[#FCA5A5] text-[#991B1B] dark:text-rose-300 flex flex-wrap items-center justify-between gap-2">
                <span>{seriesError}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleSwitchSource(session.sourceId || 'weebcentral', true)}
                    className={`px-2.5 py-1 text-xs font-bold ${BTN_GOLD}`}
                  >
                    Auto-find Source
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchSource('weebcentral')}
                    className={`px-2.5 py-1 text-xs font-bold ${BTN_SILVER}`}
                  >
                    WeebCentral
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchSource('mangapill')}
                    className={`px-2.5 py-1 text-xs font-bold ${BTN_SILVER}`}
                  >
                    MangaPill
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchSource('mangadex')}
                    className={`px-2.5 py-1 text-xs font-bold ${BTN_SILVER}`}
                  >
                    MangaDex
                  </button>
                </div>
              </div>
            )}

            <div className="border border-[#9AB0C6] dark:border-[#2E4866]">
              <div className="px-3 py-2 bg-[#F7FAFC] dark:bg-[#131E2C] border-b border-[#D7E1EC] dark:border-[#213347] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-[#1E4770] dark:text-[#D5E6F7]">
                    Chapters ({filteredChapters.length}
                    {unreadOnly && sortedChapters.length !== filteredChapters.length
                      ? ` / ${sortedChapters.length}`
                      : ''}
                    )
                  </span>

                  {sortedChapters.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleMarkAllChaptersRead()}
                        title="Mark every chapter as read"
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold ${BTN_GREEN}`}
                      >
                        <CheckCheck className="w-3 h-3" />
                        Mark All Read
                      </button>

                      {(readSet.size > 0 || (currentEntry?.currentChapter || 0) > 0 || currentEntry?.readStatus === 'completed') && (
                        <button
                          type="button"
                          onClick={() => void handleClearAllChaptersRead()}
                          title="Reset all chapters to unread"
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold ${BTN_SILVER}`}
                        >
                          <RotateCcw className="w-3 h-3" />
                          Clear Read
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setUnreadOnly((v) => !v)}
                    className={`px-2.5 py-1 text-xs font-bold ${unreadOnly ? BTN_GOLD : BTN_SILVER}`}
                  >
                    {unreadOnly ? 'Unread Only' : 'All'}
                  </button>
                  <input
                    type="search"
                    value={chapterSearch}
                    onChange={(e) => setChapterSearch(e.target.value)}
                    placeholder="Filter chapter..."
                    className={`px-2.5 py-1 text-xs w-32 sm:w-44 ${INPUT_CLS}`}
                  />
                  <button
                    type="button"
                    onClick={() => setChapterSortDesc((d) => !d)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold ${BTN_SILVER}`}
                  >
                    <ArrowDownUp className="w-3.5 h-3.5" />
                    {chapterSortDesc ? 'Newest' : 'Oldest'}
                  </button>
                </div>
              </div>

              {seriesLoading ? (
                <div className="p-8 text-center text-xs text-[#5D738A] dark:text-[#93ADC7] inline-flex items-center justify-center gap-2 w-full">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Loading chapter list...
                </div>
              ) : filteredChapters.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#5D738A] dark:text-[#93ADC7] space-y-2.5">
                  <p>
                    {unreadOnly
                      ? 'All chapters on this source are marked as read.'
                      : 'No chapters found on this source.'}
                  </p>
                  {!unreadOnly && (
                    <button
                      type="button"
                      onClick={() => handleSwitchSource(session.sourceId || 'weebcentral', true)}
                      className={`px-3 py-1.5 text-xs font-bold ${BTN_GOLD}`}
                    >
                      Auto-find Working Source
                    </button>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-[#D7E1EC] dark:divide-[#213347] max-h-[520px] overflow-y-auto">
                  {filteredChapters.map((ch) => {
                    const isRead = isChapterMarkedRead(ch, currentEntry, readSet);
                    return (
                      <div
                        key={ch.id}
                        className="px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-[#EAF3FC] dark:hover:bg-[#19283B] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => openChapter(ch, 0)}
                          className={`min-w-0 flex-1 flex items-center gap-2 text-left ${isRead ? 'opacity-65' : ''}`}
                        >
                          {isRead ? (
                            <Check className="w-3.5 h-3.5 text-[#1F6B2E] dark:text-emerald-400 shrink-0" />
                          ) : (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#F6A623] shrink-0 mx-1" aria-hidden="true" />
                          )}
                          <span className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] truncate">
                            {ch.title}
                          </span>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {ch.uploadedAt && (
                            <span className="hidden sm:inline text-[11px] text-[#5D738A] dark:text-[#93ADC7] tabular-nums mr-1">
                              {ch.uploadedAt}
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleToggleSingleChapterRead(ch, !isRead)}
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
                            onClick={() => void handleMarkPreviousRead(ch)}
                            title={`Mark ${ch.title} and all previous chapters as read`}
                            aria-label={`Mark ${ch.title} and all previous chapters as read`}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${BTN_SILVER}`}
                          >
                            <CheckCheck className="w-3 h-3" />
                            <span className="hidden md:inline">Up to here</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
