import { memo, type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  List,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import {
  computeTotalChaptersFromDetail,
  fetchAniListMangaById,
  fetchMangaChapterPages,
  getCachedMangaChapterPages,
  getConnectedMangaRelations,
  getMangaDisplayTitle,
  resolveBestMangaSeriesWithChapters,
  resolveMangaChapterCount,
} from '../lib/mangaApi';
import { useAppearanceSettings } from '../lib/appearance';
import {
  clampChapterNum,
  clearReadChaptersLocal,
  getInstalledSourceKey,
  isChapterMarkedRead,
  loadMangaReaderPrefs,
  loadReadChaptersMap,
  MANGA_READER_PREFS_EVENT,
  MANGA_STATUS_LABELS,
  MANGA_STATUS_OPTIONS,
  MANGA_ZOOM_PRESETS,
  type MangaZoomPreset,
  makeMangaKey,
  markChapterReadLocal,
  markChaptersReadLocal,
  recordRecentlyRead,
  resolveMangaStatusForChapter,
  saveMangaReaderPrefs,
} from '../lib/mangaStorage';
import {
  cancelOfflineMangaDownload,
  clearOfflineMangaError,
  createOfflinePageUrls,
  deleteOfflineMangaChapter,
  enqueueBatchOfflineMangaDownloads,
  formatByteSize,
  getOfflineMangaChapter,
  makeOfflineMangaChapterKey,
  type OfflineMangaChapterMeta,
  startOfflineMangaChapterDownload,
  useOfflineMangaLibrary,
} from '../lib/offlineManga';
import { isWifiFriendlyForPreload } from '../lib/offlineVideo';
import {
  BTN_GOLD,
  BTN_GREEN,
  BTN_SILVER,
  INPUT_CLS,
  SEG_GROUP,
  TAP_BTN,
  TAP_ICON_BTN,
  segBtn,
} from '../lib/ui';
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
import { ContinueReadingView } from './ContinueReadingView';
import { MangaChapterGuidePanel } from './MangaChapterGuidePanel';
import { MangaSeriesInfo } from './MangaSeriesInfo';
import { TheaterQuickTrackBar } from './shared/TheaterQuickTrackBar';

interface MangaReaderViewProps {
  session: MangaReaderSession | null;
  entries: MangaEntry[];
  mangaEntryMap: Map<string, MangaEntry>;
  mangaByAnilistMap: Map<number, MangaEntry>;
  installedSources: InstalledMangaSource[];
  userName?: string;
  onUpdateSession: (next: MangaReaderSession | null) => void;
  onOpenEntry: (entry: MangaEntry) => void;
  onOpenRelatedAnime?: (anilistId: number) => void;
  onTrackAndBindSource: (opts: {
    anilistMedia?: AniListMangaMedia;
    entry?: MangaEntry;
    sourceId: string;
    sourceMangaId: string;
    sourceUrl: string;
    title: string;
    coverImage?: string;
    totalChapters?: number;
    readStatus?: MangaReadStatus;
    currentChapter?: number;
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
  onEditEntry?: (entry: MangaEntry) => void;
  onGoLibrary: () => void;
  onGoBrowse: () => void;
  onBack?: () => void;
  backLabel?: string;
}

const READING_MODE_OPTIONS: Array<{ value: MangaReadingMode; label: string }> = [
  { value: 'vertical', label: 'Vertical' },
  { value: 'rtl', label: 'RTL' },
  { value: 'ltr', label: 'LTR' },
];

const WIDTH_ZOOM_CLS: Record<MangaZoomPreset, string> = {
  75: 'w-[75%] max-w-full mx-auto h-auto',
  90: 'w-[90%] max-w-full mx-auto h-auto',
  100: 'w-full max-w-full mx-auto h-auto',
  115: 'w-[115%] max-w-none mx-auto h-auto',
  130: 'w-[130%] max-w-none mx-auto h-auto',
  150: 'w-[150%] max-w-none mx-auto h-auto',
};

const HEIGHT_ZOOM_CLS: Record<MangaZoomPreset, string> = {
  75: 'h-[66dvh] max-h-[66dvh] w-auto max-w-full mx-auto object-contain',
  90: 'h-[79dvh] max-h-[79dvh] w-auto max-w-full mx-auto object-contain',
  100: 'h-[88dvh] max-h-[88dvh] w-auto max-w-full mx-auto object-contain',
  115: 'h-[100dvh] max-h-[100dvh] w-auto max-w-full mx-auto object-contain',
  130: 'h-[114dvh] max-h-[114dvh] w-auto max-w-none mx-auto object-contain',
  150: 'h-[132dvh] max-h-[132dvh] w-auto max-w-none mx-auto object-contain',
};

type VendorFullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type VendorFullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

function getNativeFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const d = document as VendorFullscreenDocument;
  return d.fullscreenElement || d.webkitFullscreenElement || null;
}

async function requestNativeFullscreen(el: HTMLElement | null): Promise<void> {
  if (!el || getNativeFullscreenElement()) return;
  const vEl = el as VendorFullscreenElement;
  try {
    if (typeof vEl.requestFullscreen === 'function') {
      await vEl.requestFullscreen();
    } else if (typeof vEl.webkitRequestFullscreen === 'function') {
      await vEl.webkitRequestFullscreen();
    }
  } catch {
    // Portaled fixed viewport overlay remains active when native fullscreen is blocked (e.g. iOS Safari / iframes)
  }
}

async function exitNativeFullscreen(): Promise<void> {
  if (typeof document === 'undefined' || !getNativeFullscreenElement()) return;
  const d = document as VendorFullscreenDocument;
  try {
    if (typeof d.exitFullscreen === 'function') {
      await d.exitFullscreen();
    } else if (typeof d.webkitExitFullscreen === 'function') {
      await d.webkitExitFullscreen();
    }
  } catch {
    // Fallback handled by React state
  }
}

function appendRetryParam(url: string, attempt: number): string {
  if (attempt <= 0 || url.startsWith('blob:') || url.startsWith('data:')) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}_r=${attempt}`;
}

interface MangaPageTileProps {
  url: string;
  pageNumber: number;
  eager: boolean;
  fitClass: string;
  filterClass: string;
  paged?: boolean;
  onReloadChapter?: () => void;
}

const MangaPageTile = memo(function MangaPageTile({
  url,
  pageNumber,
  eager,
  fitClass,
  filterClass,
  paged = false,
  onReloadChapter,
}: MangaPageTileProps) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [retryCount, setRetryCount] = useState(0);
  const autoRetriedRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setStatus('loading');
    setRetryCount(0);
    autoRetriedRef.current = false;
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [url]);

  const effectiveSrc = appendRetryParam(url, retryCount);

  const handleError = () => {
    if (!autoRetriedRef.current && !url.startsWith('blob:')) {
      autoRetriedRef.current = true;
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        setRetryCount((c) => c + 1);
      }, 650);
      return;
    }
    setStatus('error');
  };

  const handleManualRetry = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setStatus('loading');
    setRetryCount((c) => c + 1);
  };

  const placeholderSizing = paged
    ? 'w-full max-w-[780px] min-h-[55dvh] sm:min-h-[68dvh]'
    : 'w-full max-w-[780px] min-h-[380px] sm:min-h-[560px] aspect-[2/3]';

  if (status === 'error') {
    return (
      <div
        className={`${placeholderSizing} mx-auto bg-[#121C29] border border-[#2E4866] flex flex-col items-center justify-center gap-2.5 p-6 text-center`}
      >
        <p className="text-xs font-bold text-[#DCE7F2]">Page {pageNumber} failed to load</p>
        <p className="text-[11px] text-[#93ADC7] max-w-xs">
          The image server timed out or dropped the request.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={handleManualRetry}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Retry Page
          </button>
          {onReloadChapter && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onReloadChapter();
              }}
              className={`px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
            >
              Reload Chapter
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={
        status === 'loaded'
          ? 'w-full flex justify-center'
          : `${placeholderSizing} mx-auto relative bg-[#111822] flex items-center justify-center`
      }
    >
      {status === 'loading' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#111822]"
        >
          <div className="w-5 h-5 border-2 border-[#4B6B8F] border-t-[#7CC4FA] rounded-full animate-spin" />
          <span className="text-[11px] font-bold text-[#7C96B2] tabular-nums">Page {pageNumber}</span>
        </div>
      )}
      <img
        src={effectiveSrc}
        alt={`Page ${pageNumber}`}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setStatus('loaded')}
        onError={handleError}
        className={`${fitClass} bg-[#111822] select-none transition-opacity duration-150 ${
          status === 'loaded' ? 'opacity-100' : 'opacity-0'
        } ${filterClass}`}
      />
    </div>
  );
});

export function MangaReaderView({
  session,
  entries,
  mangaEntryMap,
  mangaByAnilistMap,
  installedSources,
  userName,
  onUpdateSession,
  onOpenEntry,
  onOpenRelatedAnime,
  onTrackAndBindSource,
  onUpdateReadingProgress,
  onUpdateEntry,
  onStepChapter,
  onUpdateTotalChapters,
  onEditEntry,
  onGoLibrary,
  onGoBrowse,
  onBack,
  backLabel,
}: MangaReaderViewProps) {
  const { settings: appearance, updateSettings: updateAppearance } = useAppearanceSettings();
  const [prefs, setPrefs] = useState(() => loadMangaReaderPrefs());
  const [readChaptersMap, setReadChaptersMap] = useState<Record<string, string[]>>(() => loadReadChaptersMap());

  useEffect(() => {
    const onExternalPrefs = () => setPrefs(loadMangaReaderPrefs());
    window.addEventListener(MANGA_READER_PREFS_EVENT, onExternalPrefs);
    return () => window.removeEventListener(MANGA_READER_PREFS_EVENT, onExternalPrefs);
  }, []);

  // Rich AniList Metadata + Relations
  const [loadedMedia, setLoadedMedia] = useState<AniListMangaMedia | null>(session?.anilistMedia ?? null);
  const [loadingMedia, setLoadingMedia] = useState(false);

  // Series & Source Resolution State
  const [seriesDetail, setSeriesDetail] = useState<MangaSeriesDetail | null>(null);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);
  const [sourceMatches, setSourceMatches] = useState<MangaSearchResult[]>([]);
  const [fallbackTotalChapters, setFallbackTotalChapters] = useState(0);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);

  // Page Reader State
  const [pages, setPages] = useState<MangaPageImage[]>([]);
  const [pagesLoading, setPagesLoading] = useState(false);
  const [pagesError, setPagesError] = useState<string | null>(null);
  const [pagesWarning, setPagesWarning] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(0);
  const [pageJumpInput, setPageJumpInput] = useState('1');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fsHudVisible, setFsHudVisible] = useState(true);
  const [fsOptionsOpen, setFsOptionsOpen] = useState(false);
  const [showTouchHint, setShowTouchHint] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );
  const [readingOfflineMeta, setReadingOfflineMeta] = useState<OfflineMangaChapterMeta | null>(null);
  const [localDlError, setLocalDlError] = useState<string | null>(null);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const [preloadStatus, setPreloadStatus] = useState<'idle' | 'preloading' | 'ready'>('idle');
  const [preloadedChapterNum, setPreloadedChapterNum] = useState<number>(0);

  const {
    chapters: offlineChapters,
    tasks: downloadTasks,
    queue: downloadQueue,
    downloadError,
  } = useOfflineMangaLibrary();

  const readerContainerRef = useRef<HTMLDivElement | null>(null);
  const fullscreenScrollRef = useRef<HTMLDivElement | null>(null);
  const chaptersSectionRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const initialJumpDoneRef = useRef<string>('');
  const manualSourcePickRef = useRef<string>('');
  const resolvedSeriesKeyRef = useRef<string>('');
  const syncedSourceBindingRef = useRef<string>('');
  const pageFallbackTriedRef = useRef<Record<string, string[]>>({});
  const preloadedPagesRef = useRef<{
    key: string;
    pages: MangaPageImage[];
    warning?: string;
  } | null>(null);
  const offlineRevokeRef = useRef<(() => void) | null>(null);
  const readingOfflineMetaRef = useRef<OfflineMangaChapterMeta | null>(null);
  readingOfflineMetaRef.current = readingOfflineMeta;
  const warmedPageUrlsRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const visiblePageRatiosRef = useRef<Map<number, number>>(new Map());
  const lastReloadNonceRef = useRef<number>(0);
  const syncedTotalKeyRef = useRef<string>('');
  const syncedCompletedKeyRef = useRef<string>('');
  const isFullscreenRef = useRef(isFullscreen);
  isFullscreenRef.current = isFullscreen;
  const fsHistoryPushedRef = useRef(false);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    return () => {
      offlineRevokeRef.current?.();
      offlineRevokeRef.current = null;
    };
  }, []);
  const swipeTouchRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const justSwipedAtRef = useRef<number>(0);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const mangaByAnilistMapRef = useRef(mangaByAnilistMap);
  mangaByAnilistMapRef.current = mangaByAnilistMap;
  const onOpenEntryRef = useRef(onOpenEntry);
  onOpenEntryRef.current = onOpenEntry;
  const onUpdateSessionRef = useRef(onUpdateSession);
  onUpdateSessionRef.current = onUpdateSession;
  const onOpenRelatedAnimeRef = useRef(onOpenRelatedAnime);
  onOpenRelatedAnimeRef.current = onOpenRelatedAnime;
  const onUpdateReadingProgressRef = useRef(onUpdateReadingProgress);
  onUpdateReadingProgressRef.current = onUpdateReadingProgress;
  const loadedMediaRef = useRef<AniListMangaMedia | null>(loadedMedia);
  loadedMediaRef.current = loadedMedia;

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

  const seriesOfflineChapters = useMemo(() => {
    if (!session) return [];
    return offlineChapters
      .filter((c) => c.mangaKey === session.mangaKey)
      .sort((a, b) => a.chapterNumber - b.chapterNumber);
  }, [offlineChapters, session]);

  const seriesOfflineRef = useRef(seriesOfflineChapters);
  seriesOfflineRef.current = seriesOfflineChapters;

  const currentEntryRef = useRef(currentEntry);
  currentEntryRef.current = currentEntry;

  // Fetch AniList detail metadata & relations when opening an AniList-backed manga
  useEffect(() => {
    const anilistId = session?.anilistId || currentEntry?.anilistId;
    if (!session?.mangaKey || !anilistId) {
      setLoadedMedia(null);
      setLoadingMedia(false);
      return;
    }
    const existing = loadedMediaRef.current;
    if (session.anilistMedia?.id === anilistId && session.anilistMedia.relations) {
      setLoadedMedia(session.anilistMedia);
      setLoadingMedia(false);
      return;
    }
    if (existing?.id === anilistId && existing.relations) {
      return;
    }
    if (session.anilistMedia?.id === anilistId) {
      setLoadedMedia(session.anilistMedia);
    }

    let cancelled = false;
    setLoadingMedia(true);
    fetchAniListMangaById(anilistId)
      .then((media) => {
        if (!cancelled) setLoadedMedia(media);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingMedia(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentEntry?.anilistId, session?.anilistId, session?.anilistMedia, session?.mangaKey]);

  const connectedRelations = useMemo(() => getConnectedMangaRelations(loadedMedia), [loadedMedia]);

  const chaptersAsc = useMemo(() => {
    const list = [...(seriesDetail?.chapters || [])];
    list.sort((a, b) => a.chapterNumber - b.chapterNumber);
    return list;
  }, [seriesDetail?.chapters]);

  const readSet = useMemo(() => {
    if (!session) return new Set<string>();
    return new Set(readChaptersMap[session.mangaKey] || []);
  }, [readChaptersMap, session]);

  const sourceTotalChapters = useMemo(() => computeTotalChaptersFromDetail(seriesDetail), [seriesDetail]);
  const effectiveTotalChapters = useMemo(
    () =>
      Math.max(
        currentEntry?.totalChapters || 0,
        loadedMedia?.chapters || 0,
        sourceTotalChapters,
        fallbackTotalChapters
      ),
    [currentEntry?.totalChapters, fallbackTotalChapters, loadedMedia?.chapters, sourceTotalChapters]
  );

  // Sync page jump box whenever active page updates
  useEffect(() => {
    setPageJumpInput(String(currentPage + 1));
  }, [currentPage]);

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
      titleRomaji: currentEntry?.titleRomaji || loadedMedia?.title.romaji || '',
      malId: currentEntry?.malId || loadedMedia?.idMal || undefined,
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
    loadedMedia?.idMal,
    loadedMedia?.title.romaji,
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
          loadedMedia?.title?.english || '',
          loadedMedia?.title?.romaji || '',
        ]
          .map((t) => (t || '').trim())
          .filter(Boolean)
      )
    );
  }, [currentEntry?.titleRomaji, loadedMedia?.title?.english, loadedMedia?.title?.romaji, session]);

  useEffect(() => {
    setFallbackNotice(null);
    setSourceMatches([]);
    setSeriesDetail((prev) => {
      if (!prev) return null;
      return session?.sourceMangaId && prev.sourceMangaId === session.sourceMangaId ? prev : null;
    });
    resolvedSeriesKeyRef.current = '';
    visiblePageRatiosRef.current.clear();
  }, [session?.mangaKey, session?.sourceMangaId]);

  // Truncate pageRefs when switching to a shorter chapter so detached DOM nodes can be GC'd
  useEffect(() => {
    pageRefs.current.length = pages.length;
    visiblePageRatiosRef.current.clear();
  }, [pages.length, session?.chapterId]);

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

      const applyOfflineSeriesFallback = () => {
        const offlineList = seriesOfflineRef.current;
        if (offlineList.length === 0) return false;
        const first = offlineList[0];
        setSeriesDetail({
          sourceId: first.sourceId,
          sourceName: `${first.sourceId} (Offline)`,
          sourceMangaId: first.sourceMangaId,
          sourceUrl: first.sourceUrl,
          title: first.title,
          coverImage: first.coverImage,
          genres: currentEntry?.genres || [],
          chapters: offlineList.map((o) => ({
            id: o.chapterId,
            title: o.chapterTitle,
            chapterNumber: o.chapterNumber,
            url: '',
          })),
        });
        setSeriesError(null);
        return true;
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (!applyOfflineSeriesFallback()) {
          setSeriesError('You are offline and this series has no downloaded chapters.');
        }
        setSeriesLoading(false);
        return;
      }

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

        if (applyOfflineSeriesFallback()) return;

        setSeriesDetail(resolved.detail);
        if (resolved.detail?.warning || resolved.error) {
          setSeriesError(resolved.detail?.warning || resolved.error || 'Could not load manga chapters.');
        } else if (!resolved.detail) {
          setSeriesError(`No chapters found for "${session.title}" on any installed source.`);
        }
      } catch (err) {
        if (!cancelled) {
          if (!applyOfflineSeriesFallback()) {
            setSeriesError(err instanceof Error ? err.message : 'Could not load manga chapters.');
          }
        }
      } finally {
        if (!cancelled) setSeriesLoading(false);
      }
    }

    void loadSeries();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.mangaKey, session?.sourceId, session?.sourceMangaId, session?.sourceUrl, isOnline]);

  // Clear auto-open ref only if needed; chapters are opened explicitly by user selection (no auto-opening Ch 1)

  // Open Chapter Pages when session.chapterId or reloadNonce changes
  useEffect(() => {
    setLocalDlError(null);
    setBatchNotice(null);

    if (!session?.chapterId) {
      offlineRevokeRef.current?.();
      offlineRevokeRef.current = null;
      setReadingOfflineMeta(null);
      setPages([]);
      setPagesLoading(false);
      setPagesError(null);
      setPagesWarning(null);
      return;
    }

    const activeSrcId = session.sourceId || 'weebcentral';
    const activeChapterId = session.chapterId;
    const activeChapterNum = session.chapterNumber ?? 0;
    const activeChapterHintUrl =
      chaptersAsc.find((c) => c.id === activeChapterId)?.url ||
      (activeChapterId.startsWith('http') ? activeChapterId : undefined);
    const activeChapterUrl = activeChapterHintUrl;
    const forceBypass = reloadNonce !== lastReloadNonceRef.current;
    lastReloadNonceRef.current = reloadNonce;

    // Avoid tearing down an active offline reading session when connectivity toggles back online
    if (
      !forceBypass &&
      readingOfflineMetaRef.current &&
      readingOfflineMetaRef.current.mangaKey === session.mangaKey &&
      readingOfflineMetaRef.current.chapterId === activeChapterId &&
      pages.length > 0
    ) {
      return;
    }

    const resolveStartIdx = (len: number) => {
      if (len <= 0) return 0;
      const requested = session.startPage ?? 0;
      if (requested < 0) return len - 1;
      return Math.min(len - 1, Math.max(0, requested));
    };

    const applyLoadedPages = (
      chId: string,
      chNum: number,
      loadedPages: MangaPageImage[],
      warning?: string,
      opts?: { markRead?: boolean; resetJump?: boolean; syncProgress?: boolean; offlineMeta?: OfflineMangaChapterMeta | null; revokeFn?: (() => void) | null }
    ) => {
      offlineRevokeRef.current?.();
      offlineRevokeRef.current = opts?.revokeFn || null;
      setReadingOfflineMeta(opts?.offlineMeta || null);
      setPagesLoading(false);
      setPagesError(null);
      setPagesWarning(warning || null);
      setPages(loadedPages);
      if (opts?.markRead) setReadChaptersMap(markChapterReadLocal(session.mangaKey, chId, true));
      const startIdx = resolveStartIdx(loadedPages.length);
      setCurrentPage(startIdx);
      if (opts?.resetJump) initialJumpDoneRef.current = '';
      recordRecentlyRead(session.mangaKey, chNum, startIdx, loadedPages.length);
      const entry = currentEntryRef.current;
      if (opts?.syncProgress && entry) {
        void onUpdateReadingProgressRef.current(entry.mangaKey, chId, chNum, startIdx, loadedPages.length, true);
      }
    };

    const preloadKey = `${session.chapterId}:${session.sourceId}`;
    if (!forceBypass && preloadedPagesRef.current && preloadedPagesRef.current.key === preloadKey) {
      const pre = preloadedPagesRef.current;
      preloadedPagesRef.current = null;
      applyLoadedPages(activeChapterId, activeChapterNum, pre.pages, pre.warning, {
        markRead: true,
        resetJump: true,
        syncProgress: true,
      });
      return;
    }


    if (!forceBypass) {
      const cached = getCachedMangaChapterPages(activeSrcId, activeChapterId, activeChapterUrl, effectiveBaseUrl);
      if (cached && cached.pages?.length > 0 && !cached.sourceBlocked) {
        applyLoadedPages(activeChapterId, activeChapterNum, cached.pages, cached.warning, {
          markRead: true,
          resetJump: true,
          syncProgress: true,
        });
        return;
      }
    }

    let cancelled = false;
    setPagesLoading(true);
    setPagesError(null);
    setPagesWarning(null);
    setReadingOfflineMeta(null);
    setPages([]);
    setCurrentPage(session.startPage || 0);
    initialJumpDoneRef.current = '';

    async function loadPagesWithFallback() {
      if (!session) return;

      // Always prefer locally saved offline chapter when available (unless user explicitly hit Reload)
      if (!forceBypass) {
        const offline = await getOfflineMangaChapter(
          session.mangaKey,
          activeChapterId,
          activeChapterNum
        ).catch(() => null);
        if (cancelled) return;
        if (offline && offline.blobs.length > 0) {
          const { pages: offlinePages, revoke } = createOfflinePageUrls(offline.blobs);
          applyLoadedPages(activeChapterId, activeChapterNum, offlinePages, undefined, {
            markRead: true,
            resetJump: true,
            syncProgress: true,
            offlineMeta: offline.meta,
            revokeFn: revoke,
          });
          return;
        }
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setPagesError('You are offline and this chapter is not saved locally. Open a downloaded chapter from Reader Menu.');
        return;
      }

      let directErr: string | null = null;
      let directWarning: string | null = null;

      try {
        const res = await fetchMangaChapterPages(
          activeSrcId,
          activeChapterId,
          activeChapterUrl,
          effectiveBaseUrl,
          forceBypass
        );
        if (cancelled) return;
        if (res.pages?.length > 0 && !res.sourceBlocked) {
          applyLoadedPages(activeChapterId, activeChapterNum, res.pages, res.warning, {
            markRead: true,
            syncProgress: true,
          });
          return;
        }
        directWarning = res.warning || null;
      } catch (err) {
        directErr = err instanceof Error ? err.message : 'Failed to load chapter pages.';
      }

      if (cancelled) return;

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
            setFallbackNotice(
              `Auto-switched to ${altDetail.sourceName} for Ch ${matchedCh.chapterNumber} (previous source had no images).`
            );
            applyLoadedPages(matchedCh.id, matchedCh.chapterNumber, altRes.pages, altRes.warning, {
              markRead: true,
              syncProgress: true,
            });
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
  }, [session?.mangaKey, session?.chapterId, session?.sourceId, reloadNonce, isOnline]);

  // Scroll to startPage once in vertical mode
  useEffect(() => {
    if (!session?.chapterId || prefs.readingMode !== 'vertical' || pages.length === 0) return;
    const key = `${session.chapterId}:${session.startPage ?? 0}`;
    if (initialJumpDoneRef.current === key) return;
    initialJumpDoneRef.current = key;

    const requested = session.startPage ?? 0;
    const targetIdx = requested < 0 ? pages.length - 1 : Math.min(pages.length - 1, Math.max(0, requested));
    if (targetIdx > 0) {
      const timer = window.setTimeout(() => {
        pageRefs.current[targetIdx]?.scrollIntoView({ behavior: 'auto', block: 'start' });
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [pages.length, prefs.readingMode, session?.chapterId, session?.startPage]);

  // Track visible page in vertical mode without tearing down the observer when progress updates
  useEffect(() => {
    if (!session?.chapterId || prefs.readingMode !== 'vertical' || pages.length === 0) return;
    const activeChapterId = session.chapterId;
    const totalPages = pages.length;
    const ratios = visiblePageRatiosRef.current;
    ratios.clear();

    const observer = new IntersectionObserver(
      (entriesList) => {
        for (const item of entriesList) {
          const idx = Number((item.target as HTMLElement).dataset.pageIndex);
          if (!Number.isInteger(idx)) continue;
          if (item.isIntersecting && item.intersectionRatio > 0) {
            ratios.set(idx, item.intersectionRatio);
          } else {
            ratios.delete(idx);
          }
        }
        let bestIdx = -1;
        let bestRatio = 0;
        for (const [idx, ratio] of ratios.entries()) {
          if (ratio > bestRatio || (ratio === bestRatio && idx < bestIdx)) {
            bestRatio = ratio;
            bestIdx = idx;
          }
        }
        if (bestIdx >= 0) {
          const liveSession = sessionRef.current;
          const liveEntry = currentEntryRef.current;
          setCurrentPage((prev) => (prev === bestIdx ? prev : bestIdx));
          if (liveSession) {
            recordRecentlyRead(liveSession.mangaKey, liveSession.chapterNumber ?? 0, bestIdx, totalPages);
          }
          if (liveEntry && liveSession?.chapterId === activeChapterId) {
            const flush = bestIdx >= totalPages - 1;
            void onUpdateReadingProgressRef.current(
              liveEntry.mangaKey,
              activeChapterId,
              liveSession.chapterNumber ?? 0,
              bestIdx,
              totalPages,
              flush
            );
          }
        }
      },
      {
        root: isFullscreen ? fullscreenScrollRef.current : null,
        threshold: [0.15, 0.45, 0.75],
      }
    );

    for (const el of pageRefs.current) {
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [isFullscreen, pages.length, prefs.readingMode, session?.chapterId]);

  // Reset per-chapter warmed page cache when switching chapters
  useEffect(() => {
    return () => {
      for (const img of warmedPageUrlsRef.current.values()) {
        if (!img.complete) img.src = '';
      }
      warmedPageUrlsRef.current.clear();
    };
  }, [session?.chapterId]);

  // Preload a bounded sliding lookahead window around currentPage so mobile RAM stays lean
  useEffect(() => {
    if (!session?.chapterId || pages.length === 0) return;
    const isNarrow = typeof window !== 'undefined' && window.innerWidth < 768;
    const lookahead = appearance.dataSaverMode ? 1 : isNarrow ? 2 : 4;
    const anchor = Math.max(0, Math.min(pages.length - 1, currentPage));
    const windowUrls = new Set<string>();
    for (let offset = 0; offset <= lookahead; offset += 1) {
      const u = pages[anchor + offset]?.url;
      if (u) windowUrls.add(u);
    }
    if (anchor - 1 >= 0 && pages[anchor - 1]?.url) {
      windowUrls.add(pages[anchor - 1].url);
    }

    const activeImgs = warmedPageUrlsRef.current;
    for (const [u, img] of activeImgs.entries()) {
      if (!windowUrls.has(u)) {
        if (!img.complete) img.src = '';
        activeImgs.delete(u);
      }
    }

    for (const u of windowUrls) {
      if (activeImgs.has(u) || u.startsWith('blob:')) continue;
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.decoding = 'async';
      img.src = u;
      activeImgs.set(u, img);
    }
  }, [appearance.dataSaverMode, currentPage, pages, session?.chapterId]);

  const activeChapterIdx = useMemo(() => {
    if (!session?.chapterId) return -1;
    return chaptersAsc.findIndex((c) => c.id === session.chapterId);
  }, [chaptersAsc, session?.chapterId]);

  const prevChapter = activeChapterIdx > 0 ? chaptersAsc[activeChapterIdx - 1] : null;
  const nextChapter =
    activeChapterIdx >= 0 && activeChapterIdx < chaptersAsc.length - 1
      ? chaptersAsc[activeChapterIdx + 1]
      : null;

  // Background preload the next chapter pages when enabled (paused on Data Saver / cellular Save-Data / offline)
  useEffect(() => {
    setPreloadStatus('idle');
    setPreloadedChapterNum(0);

    if (
      !appearance.readerPreloadChapters ||
      appearance.dataSaverMode ||
      !isOnline ||
      !isWifiFriendlyForPreload() ||
      !session?.chapterId ||
      pagesLoading ||
      pages.length === 0 ||
      !nextChapter
    ) {
      return;
    }

    // Skip network preload if next chapter is already saved offline
    const nextIsSavedOffline = seriesOfflineChapters.some(
      (c) =>
        c.chapterId === nextChapter.id ||
        (nextChapter.chapterNumber > 0 && Math.abs(c.chapterNumber - nextChapter.chapterNumber) < 0.05)
    );
    if (nextIsSavedOffline) {
      setPreloadStatus('ready');
      setPreloadedChapterNum(nextChapter.chapterNumber);
      return;
    }

    const activeSrcId = session.sourceId || 'weebcentral';
    let cancelled = false;
    const inFlightImgs: HTMLImageElement[] = [];
    const maxWarmPages = typeof window !== 'undefined' && window.innerWidth < 768 ? 6 : 10;

    const warmImageBatch = (urls: string[]) =>
      new Promise<void>((resolve) => {
        if (urls.length === 0 || cancelled) {
          resolve();
          return;
        }
        let remaining = urls.length;
        const done = () => {
          remaining -= 1;
          if (remaining <= 0) resolve();
        };
        for (const u of urls) {
          const img = new Image();
          img.referrerPolicy = 'no-referrer';
          img.decoding = 'async';
          img.onload = done;
          img.onerror = done;
          img.src = u;
          inFlightImgs.push(img);
        }
        window.setTimeout(resolve, 4000);
      });

    async function runPreload() {
      // Wait briefly so active chapter's initial pages get network priority
      await new Promise((r) => window.setTimeout(r, 900));
      if (cancelled || !nextChapter) return;
      const ch = nextChapter;
      const chUrl = ch.url || (ch.id.startsWith('http') ? ch.id : undefined);
      try {
        setPreloadStatus('preloading');
        setPreloadedChapterNum(ch.chapterNumber);
        const res = await fetchMangaChapterPages(activeSrcId, ch.id, chUrl, effectiveBaseUrl);
        if (cancelled || res.sourceBlocked || !res.pages?.length) {
          if (!cancelled) setPreloadStatus('idle');
          return;
        }

        preloadedPagesRef.current = {
          key: `${ch.id}:${activeSrcId}`,
          pages: res.pages,
          warning: res.warning,
        };

        // Warm only the opening pages into browser HTTP cache to avoid mobile RAM/OOM pressure
        const urls = res.pages.slice(0, maxWarmPages).map((p) => p.url);
        for (let offset = 0; offset < urls.length; offset += 3) {
          if (cancelled) return;
          await warmImageBatch(urls.slice(offset, offset + 3));
        }

        if (!cancelled) {
          setPreloadStatus('ready');
        }
      } catch {
        if (!cancelled) setPreloadStatus('idle');
      }
    }

    void runPreload();
    return () => {
      cancelled = true;
      for (const img of inFlightImgs) {
        img.onload = null;
        img.onerror = null;
        if (!img.complete) img.src = '';
      }
      inFlightImgs.length = 0;
    };
  }, [
    appearance.dataSaverMode,
    appearance.readerPreloadChapters,
    effectiveBaseUrl,
    isOnline,
    nextChapter,
    pages.length,
    pagesLoading,
    seriesOfflineChapters,
    session?.chapterId,
    session?.sourceId,
  ]);

  const openChapter = useCallback(
    (ch: MangaChapterItem, startPage = 0) => {
      if (!session) return;
      setReadChaptersMap(markChapterReadLocal(session.mangaKey, ch.id, true));
      recordRecentlyRead(session.mangaKey, ch.chapterNumber, startPage, 0);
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
      if (isFullscreen) {
        fullscreenScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
      } else {
        readerContainerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [isFullscreen, onUpdateSession, seriesDetail, session]
  );

  const handleSelectChapter = useCallback((ch: MangaChapterItem) => openChapter(ch, 0), [openChapter]);

  const jumpToPageIndex = useCallback(
    (rawIndex: number) => {
      if (pages.length === 0) return;
      const idx = Math.max(0, Math.min(pages.length - 1, Math.floor(rawIndex)));
      setCurrentPage(idx);
      if (prefs.readingMode === 'vertical') {
        pageRefs.current[idx]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (isFullscreen) {
        fullscreenScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        readerContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
      if (session?.chapterId) {
        recordRecentlyRead(session.mangaKey, session.chapterNumber ?? 0, idx, pages.length);
        if (currentEntry) {
          void onUpdateReadingProgress(
            currentEntry.mangaKey,
            session.chapterId,
            session.chapterNumber ?? 0,
            idx,
            pages.length,
            true
          );
        }
      }
    },
    [currentEntry, isFullscreen, onUpdateReadingProgress, pages.length, prefs.readingMode, session]
  );

  const goPaged = useCallback(
    (delta: 1 | -1) => {
      if (!session?.chapterId || pages.length === 0) return;
      const target = currentPage + delta;
      if (target < 0) {
        if (prevChapter) openChapter(prevChapter, -1);
        return;
      }
      if (target >= pages.length) {
        if (nextChapter) openChapter(nextChapter, 0);
        return;
      }
      setCurrentPage(target);
      recordRecentlyRead(session.mangaKey, session.chapterNumber ?? 0, target, pages.length);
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
      if (isFullscreen) {
        fullscreenScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
      } else {
        readerContainerRef.current?.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [
      currentEntry,
      currentPage,
      isFullscreen,
      nextChapter,
      onUpdateReadingProgress,
      openChapter,
      pages.length,
      prevChapter,
      session,
    ]
  );

  const exitFullscreen = useCallback(async (fromPopstate = false) => {
    isFullscreenRef.current = false;
    setIsFullscreen(false);
    setFsOptionsOpen(false);
    setShowTouchHint(false);
    await exitNativeFullscreen();
    if (!fromPopstate && fsHistoryPushedRef.current) {
      fsHistoryPushedRef.current = false;
      const stateObj = window.history.state as Record<string, unknown> | null;
      if (stateObj && stateObj.mhcMangaFullscreen) {
        window.history.back();
      }
    } else if (fromPopstate) {
      fsHistoryPushedRef.current = false;
    }
  }, []);

  const enterFullscreen = useCallback(async () => {
    const startHidden = prefs.hideFullscreenOverlay;
    isFullscreenRef.current = true;
    setFsHudVisible(!startHidden);
    setFsOptionsOpen(false);
    setShowTouchHint(startHidden);
    setIsFullscreen(true);

    const stateObj = window.history.state as Record<string, unknown> | null;
    if (!fsHistoryPushedRef.current && !(stateObj && stateObj.mhcMangaFullscreen)) {
      try {
        window.history.pushState({ ...(stateObj || {}), mhcMangaFullscreen: true }, '');
        fsHistoryPushedRef.current = true;
      } catch {
        // History pushState may fail in restricted sandboxes
      }
    }

    if (typeof document !== 'undefined') {
      await requestNativeFullscreen(document.documentElement);
    }
  }, [prefs.hideFullscreenOverlay]);

  const toggleFullscreen = useCallback(async () => {
    if (getNativeFullscreenElement() || isFullscreenRef.current) {
      await exitFullscreen(false);
      return;
    }
    await enterFullscreen();
  }, [enterFullscreen, exitFullscreen]);

  const toggleFsHud = useCallback(() => {
    setFsHudVisible((prev) => {
      if (prev) setFsOptionsOpen(false);
      return !prev;
    });
    setShowTouchHint(false);
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      if (!getNativeFullscreenElement() && isFullscreenRef.current) {
        void exitFullscreen(false);
      }
    };
    const onPopState = () => {
      if (isFullscreenRef.current) {
        void exitFullscreen(true);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    window.addEventListener('popstate', onPopState);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      window.removeEventListener('popstate', onPopState);
    };
  }, [exitFullscreen]);

  useEffect(() => {
    if (!showTouchHint) return;
    const timer = window.setTimeout(() => setShowTouchHint(false), 2200);
    return () => window.clearTimeout(timer);
  }, [showTouchHint]);

  useEffect(() => {
    if (!isFullscreen) return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [isFullscreen]);

  useEffect(() => {
    if (!session?.chapterId && isFullscreen) {
      void exitFullscreen(false);
    }
  }, [exitFullscreen, isFullscreen, session?.chapterId]);

  useEffect(() => {
    return () => {
      void exitNativeFullscreen();
      if (fsHistoryPushedRef.current) {
        fsHistoryPushedRef.current = false;
        const stateObj = window.history.state as Record<string, unknown> | null;
        if (stateObj && stateObj.mhcMangaFullscreen) {
          window.history.back();
        }
      }
    };
  }, []);

  // Reader keyboard shortcuts: N/B for next/prev chapter, F for fullscreen, O for HUD/overlay, Esc, Arrows for paged mode
  useEffect(() => {
    if (!session?.chapterId) return;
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
        if (isFullscreenRef.current) {
          setFsHudVisible((prev) => {
            if (prev) setFsOptionsOpen(false);
            return !prev;
          });
        } else {
          updatePrefs({ hideFullscreenOverlay: !prefs.hideFullscreenOverlay });
        }
        return;
      }
      if (e.key === 'Escape') {
        if (fsOptionsOpen) {
          e.preventDefault();
          setFsOptionsOpen(false);
          return;
        }
        if (isFullscreenRef.current) {
          e.preventDefault();
          void exitFullscreen(false);
          return;
        }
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
    exitFullscreen,
    fsOptionsOpen,
    goPaged,
    nextChapter,
    openChapter,
    prefs.hideFullscreenOverlay,
    prefs.readingMode,
    prevChapter,
    session?.chapterId,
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

  const handleAddToLibrary = async (readStatus: MangaReadStatus = 'reading', initialChapter?: number) => {
    if (!session) return;
    await onTrackAndBindSource({
      anilistMedia: loadedMedia ?? session.anilistMedia,
      entry: currentEntry,
      sourceId: seriesDetail?.sourceId || session.sourceId,
      sourceMangaId: seriesDetail?.sourceMangaId || session.sourceMangaId,
      sourceUrl: seriesDetail?.sourceUrl || session.sourceUrl || '',
      title: seriesDetail?.title || (loadedMedia && getMangaDisplayTitle(loadedMedia)) || session.title,
      coverImage:
        seriesDetail?.coverImage ||
        loadedMedia?.coverImage.extraLarge ||
        loadedMedia?.coverImage.large ||
        session.coverImage,
      totalChapters: effectiveTotalChapters || undefined,
      readStatus,
      currentChapter: initialChapter,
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
        const completedChapter =
          nextTotal > 0 ? Math.max(currentEntry.currentChapter, nextTotal) : currentEntry.currentChapter;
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
        const lowerPrev = chaptersAsc.filter((c) => c.chapterNumber < ch.chapterNumber).pop();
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
      const ids = (
        targetIdx >= 0 ? chaptersAsc.slice(0, targetIdx + 1) : chaptersAsc.filter((c) => c.chapterNumber <= ch.chapterNumber)
      ).map((c) => c.id);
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

  const handleOpenRelated = useCallback(async (targetId: number, type: 'MANGA' | 'ANIME') => {
    if (type === 'ANIME') {
      onOpenRelatedAnimeRef.current?.(targetId);
      return;
    }
    const trackedRel = mangaByAnilistMapRef.current.get(targetId);
    if (trackedRel) {
      onOpenEntryRef.current(trackedRel);
      return;
    }
    try {
      const relMedia = await fetchAniListMangaById(targetId);
      onUpdateSessionRef.current({
        mangaKey: makeMangaKey({ anilistId: relMedia.id }),
        title: getMangaDisplayTitle(relMedia),
        coverImage: relMedia.coverImage.extraLarge || relMedia.coverImage.large || relMedia.coverImage.medium || '',
        anilistId: relMedia.id,
        sourceId: 'weebcentral',
        sourceMangaId: '',
        anilistMedia: relMedia,
      });
    } catch {
      onUpdateSessionRef.current({
        mangaKey: makeMangaKey({ anilistId: targetId }),
        title: `Manga #${targetId}`,
        anilistId: targetId,
        sourceId: 'weebcentral',
        sourceMangaId: '',
      });
    }
  }, []);

  const activeChapterObj = useMemo(
    () => (session?.chapterId ? chaptersAsc.find((c) => c.id === session.chapterId) : undefined),
    [chaptersAsc, session?.chapterId]
  );

  const resumeChapterTarget = useMemo(
    () =>
      currentEntry?.readStatus !== 'completed' && currentEntry?.resumeChapterId
        ? chaptersAsc.find((c) => c.id === currentEntry.resumeChapterId)
        : undefined,
    [chaptersAsc, currentEntry?.readStatus, currentEntry?.resumeChapterId]
  );

  const nextUnreadTarget = useMemo(
    () =>
      currentEntry?.readStatus !== 'completed'
        ? chaptersAsc.find((c) => !isChapterMarkedRead(c, currentEntry, readSet))
        : undefined,
    [chaptersAsc, currentEntry, readSet]
  );

  const handleSelectSourceMatch = useCallback((match: MangaSearchResult) => {
    const live = sessionRef.current;
    if (!live) return;
    resolvedSeriesKeyRef.current = '';
    setFallbackNotice(null);
    onUpdateSessionRef.current({
      ...live,
      sourceId: match.sourceId,
      sourceMangaId: match.sourceMangaId,
      sourceUrl: match.sourceUrl,
      baseUrl: match.baseUrl,
      chapterId: undefined,
      chapterTitle: undefined,
      chapterNumber: undefined,
      startPage: 0,
    });
  }, []);

  const handleReloadPages = useCallback(() => setReloadNonce((n) => n + 1), []);

  const handleOpenOfflineChapter = useCallback((meta: OfflineMangaChapterMeta) => {
    onUpdateSessionRef.current({
      mangaKey: meta.mangaKey,
      title: meta.title,
      coverImage: meta.coverImage,
      anilistId: meta.anilistId,
      sourceId: meta.sourceId,
      sourceMangaId: meta.sourceMangaId,
      sourceUrl: meta.sourceUrl,
      baseUrl: meta.baseUrl,
      chapterId: meta.chapterId,
      chapterTitle: meta.chapterTitle,
      chapterNumber: meta.chapterNumber,
      startPage: 0,
    });
  }, []);

  const downloadCtxRef = useRef({
    activeTitle: '',
    posterUrl: '',
    anilistId: undefined as number | undefined,
    effectiveBaseUrl: undefined as string | undefined,
    effectiveTotalChapters: 0,
    seriesDetail: null as MangaSeriesDetail | null,
    isOnline: true,
  });
  downloadCtxRef.current = {
    activeTitle:
      (loadedMedia && getMangaDisplayTitle(loadedMedia)) ||
      currentEntry?.title ||
      seriesDetail?.title ||
      session?.title ||
      '',
    posterUrl:
      loadedMedia?.coverImage.extraLarge ||
      loadedMedia?.coverImage.large ||
      currentEntry?.coverImage ||
      seriesDetail?.coverImage ||
      session?.coverImage ||
      '',
    anilistId: session?.anilistId || currentEntry?.anilistId,
    effectiveBaseUrl,
    effectiveTotalChapters,
    seriesDetail,
    isOnline,
  };

  const buildOfflineChapterPayload = useCallback((ch: MangaChapterItem) => {
    const live = sessionRef.current!;
    const ctx = downloadCtxRef.current;
    return {
      mangaKey: live.mangaKey,
      anilistId: ctx.anilistId,
      title: ctx.activeTitle,
      coverImage: ctx.posterUrl,
      sourceId: ctx.seriesDetail?.sourceId || live.sourceId || 'weebcentral',
      sourceMangaId: ctx.seriesDetail?.sourceMangaId || live.sourceMangaId,
      sourceUrl: ctx.seriesDetail?.sourceUrl || live.sourceUrl || '',
      baseUrl: ctx.effectiveBaseUrl,
      chapterId: ch.id,
      chapterTitle: ch.title,
      chapterNumber: ch.chapterNumber,
      totalChapters: ctx.effectiveTotalChapters,
    };
  }, []);

  const handleDownloadChapter = useCallback(
    async (ch: MangaChapterItem) => {
      if (!sessionRef.current) return;
      if (!downloadCtxRef.current.isOnline) {
        setLocalDlError('Connect to the internet to download this chapter.');
        return;
      }
      setLocalDlError(null);
      setBatchNotice(null);
      try {
        await startOfflineMangaChapterDownload(buildOfflineChapterPayload(ch));
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setLocalDlError(err instanceof Error ? err.message : 'Chapter download failed.');
        }
      }
    },
    [buildOfflineChapterPayload]
  );

  const handleDownloadMultipleChapters = useCallback(
    async (list: MangaChapterItem[]) => {
      if (!sessionRef.current) return;
      if (!downloadCtxRef.current.isOnline) {
        setLocalDlError('Connect to the internet to queue offline chapters.');
        return;
      }
      if (list.length === 0) return;
      setLocalDlError(null);
      const added = await enqueueBatchOfflineMangaDownloads(
        list.map((ch) => buildOfflineChapterPayload(ch))
      );
      setBatchNotice(
        added > 0
          ? `Queued ${added} chapter${added === 1 ? '' : 's'} for offline reading.`
          : 'Those chapters are already saved or queued.'
      );
    },
    [buildOfflineChapterPayload]
  );

  // --- Continue Reading Hub when no session is active (mirrors TheaterView -> ContinueWatchingView) ---
  if (!session) {
    return (
      <ContinueReadingView
        entries={entries}
        userName={userName}
        onOpenEntry={onOpenEntry}
        onOpenOfflineChapter={handleOpenOfflineChapter}
        onUpdateEntry={onUpdateEntry}
        onStepChapter={onStepChapter}
        onEditEntry={onEditEntry}
        onGoLibrary={onGoLibrary}
        onGoBrowse={onGoBrowse}
      />
    );
  }

  const activeTitle =
    (loadedMedia && getMangaDisplayTitle(loadedMedia)) ||
    currentEntry?.title ||
    seriesDetail?.title ||
    session.title;
  const posterUrl =
    loadedMedia?.coverImage.extraLarge ||
    loadedMedia?.coverImage.large ||
    currentEntry?.coverImage ||
    seriesDetail?.coverImage ||
    session.coverImage ||
    '';
  const anilistId = session.anilistId || currentEntry?.anilistId;
  const malId = loadedMedia?.idMal || currentEntry?.malId;
  const activeSourceName =
    installedSources.find((s) => s.sourceId === session.sourceId || s.adapterId === session.sourceId)?.name ||
    seriesDetail?.sourceName ||
    session.sourceId;

  const activeChapterNumber = activeChapterObj?.chapterNumber ?? session.chapterNumber ?? 0;
  const activeChapterLabel =
    activeChapterObj?.title ||
    session.chapterTitle ||
    (activeChapterNumber > 0 ? `Ch ${clampChapterNum(activeChapterNumber)}` : 'Opening Chapter');
  const activeChapterIsRead = activeChapterObj
    ? isChapterMarkedRead(activeChapterObj, currentEntry, readSet)
    : session.chapterId
      ? readSet.has(session.chapterId)
      : false;

  const activeChapterOrFallback: MangaChapterItem | undefined =
    activeChapterObj ||
    (session.chapterId
      ? { id: session.chapterId, title: activeChapterLabel, chapterNumber: activeChapterNumber, url: '' }
      : undefined);

  const handleMarkReadAndNext = async () => {
    if (activeChapterOrFallback) {
      await handleMarkPreviousRead(activeChapterOrFallback);
    }
    if (nextChapter) {
      openChapter(nextChapter, 0);
    } else if (currentEntry && currentEntry.readStatus !== 'completed') {
      await handleSetReadStatus('completed');
    }
  };

  const currentChapterOfflineKey = session.chapterId
    ? makeOfflineMangaChapterKey(session.mangaKey, session.chapterId)
    : '';
  const currentSavedOffline =
    readingOfflineMeta ||
    (session.chapterId
      ? offlineChapters.find(
          (c) =>
            c.key === currentChapterOfflineKey ||
            (c.mangaKey === session.mangaKey &&
              activeChapterNumber > 0 &&
              Math.abs(c.chapterNumber - activeChapterNumber) < 0.05)
        ) || null
      : null);
  const currentDownloadTask = currentChapterOfflineKey
    ? downloadTasks.find((t) => t.key === currentChapterOfflineKey) || null
    : null;
  const currentDownloadQueueItem = currentChapterOfflineKey
    ? downloadQueue.find((q) => q.key === currentChapterOfflineKey) || null
    : null;
  const activeSeriesDownloadError =
    downloadError && downloadError.mangaKey === session.mangaKey ? downloadError.message : null;
  const displayedDlError = localDlError || activeSeriesDownloadError;


  const handleMangaChapterCommit = async (nextChapter: number) => {
    if (!currentEntry) return;
    const effectiveTotal = Math.max(currentEntry.totalChapters, effectiveTotalChapters);
    const clamped = clampChapterNum(effectiveTotal > 0 ? Math.min(effectiveTotal, nextChapter) : nextChapter);
    const nextStatus = resolveMangaStatusForChapter(currentEntry.readStatus, clamped, effectiveTotal);
    await onUpdateEntry({
      ...currentEntry,
      totalChapters: effectiveTotal,
      currentChapter: clamped,
      readStatus: nextStatus,
    });
  };

  const scrollToChapters = () => {
    if (isFullscreen) {
      void exitFullscreen(false);
    }
    window.setTimeout(() => {
      chaptersSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const zoomPreset = prefs.zoomPercent || 100;

  const needsHorizontalScroll = prefs.fitMode === 'original' || zoomPreset > 100;

  const imgFitCls =
    isFullscreen && prefs.readingMode !== 'vertical' && !needsHorizontalScroll
      ? fsHudVisible
        ? 'h-[calc(100dvh-8.5rem)] max-h-[calc(100dvh-8.5rem)] w-auto max-w-full mx-auto object-contain'
        : 'h-dvh max-h-dvh w-auto max-w-full mx-auto object-contain'
      : prefs.fitMode === 'height'
        ? isFullscreen
          ? fsHudVisible
            ? 'h-[calc(100dvh-8.5rem)] max-h-[calc(100dvh-8.5rem)] w-auto max-w-full mx-auto object-contain'
            : 'h-dvh max-h-dvh w-auto max-w-full mx-auto object-contain'
          : HEIGHT_ZOOM_CLS[zoomPreset]
        : prefs.fitMode === 'original'
          ? 'max-w-none mx-auto'
          : isFullscreen && zoomPreset === 100
            ? 'w-full max-w-[1400px] mx-auto h-auto'
            : WIDTH_ZOOM_CLS[zoomPreset];

  const imgFilterCls = `${
    appearance.readerBrightness === 85
      ? 'brightness-85'
      : appearance.readerBrightness === 70
        ? 'brightness-70'
        : ''
  } ${appearance.readerWarmTint ? 'sepia-[0.18]' : ''}`;

  const renderFitAndZoomSelects = (fitLabel: string, zoomLabel: string, compact: boolean) => (
    <>
      <select
        value={prefs.fitMode}
        onChange={(e) => updatePrefs({ fitMode: e.target.value as MangaFitMode })}
        aria-label={fitLabel}
        className={`px-2 ${compact ? 'py-1' : 'py-1.5'} ${TAP_BTN} text-xs font-bold ${INPUT_CLS}`}
      >
        <option value="width">Fit Width</option>
        <option value="height">Fit Height</option>
        <option value="original">Original</option>
      </select>

      {prefs.fitMode !== 'original' && (
        <select
          value={zoomPreset}
          onChange={(e) => updatePrefs({ zoomPercent: Number(e.target.value) as MangaZoomPreset })}
          aria-label={zoomLabel}
          className={`${compact ? 'px-1.5 py-1' : 'px-2 py-1.5'} ${TAP_BTN} text-xs font-bold tabular-nums ${INPUT_CLS}`}
        >
          {MANGA_ZOOM_PRESETS.map((z) => (
            <option key={z} value={z}>
              {z}%
            </option>
          ))}
        </select>
      )}
    </>
  );

  const renderChapterSelect = (ariaLabel: string, className: string) => (
    <select
      value={session.chapterId || ''}
      onChange={(e) => {
        const target = chaptersAsc.find((c) => c.id === e.target.value);
        if (target) openChapter(target, 0);
      }}
      aria-label={ariaLabel}
      className={className}
    >
      {chaptersAsc.map((ch) => (
        <option key={ch.id} value={ch.id}>
          {ch.title}
        </option>
      ))}
    </select>
  );

  const renderMarkReadButton = (compact: boolean) =>
    activeChapterOrFallback ? (
      <button
        type="button"
        onClick={() => void handleToggleSingleChapterRead(activeChapterOrFallback, !activeChapterIsRead)}
        title={compact ? undefined : activeChapterIsRead ? 'Marked as read (click to unmark)' : 'Mark chapter as read'}
        className={`inline-flex items-center gap-1 px-2.5 ${compact ? 'py-1' : 'py-1.5'} ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 ${
          activeChapterIsRead ? BTN_GREEN : BTN_SILVER
        }`}
      >
        <Check className="w-3.5 h-3.5" />
        {compact ? (
          <span className="hidden sm:inline">{activeChapterIsRead ? 'Read' : 'Mark Read'}</span>
        ) : activeChapterIsRead ? (
          'Ch Read'
        ) : (
          'Mark Read'
        )}
      </button>
    ) : null;

  const handleVerticalCanvasClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!isFullscreen || prefs.readingMode !== 'vertical') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, select, input, label, [role="button"]')) return;
    const sel = typeof window !== 'undefined' ? window.getSelection()?.toString() : '';
    if (sel) return;
    toggleFsHud();
  };

  const handlePagedCanvasClick = (e: MouseEvent<HTMLDivElement>) => {
    if (performance.now() - justSwipedAtRef.current < 350) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, select, input, label, [role="button"]')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (e.clientX - rect.left) / rect.width;
    if (isFullscreen) {
      if (ratio < 0.32) {
        goPaged(prefs.readingMode === 'rtl' ? 1 : -1);
      } else if (ratio > 0.68) {
        goPaged(prefs.readingMode === 'rtl' ? -1 : 1);
      } else {
        toggleFsHud();
      }
      return;
    }
    if (ratio < 0.33) {
      goPaged(prefs.readingMode === 'rtl' ? 1 : -1);
    } else {
      goPaged(prefs.readingMode === 'rtl' ? -1 : 1);
    }
  };

  const renderCanvasContent = () => (
    <div
      onClick={handleVerticalCanvasClick}
      className={
        isFullscreen
          ? `min-h-dvh w-full flex flex-col items-center justify-center ${
              prefs.readingMode === 'vertical'
                ? fsHudVisible
                  ? 'pt-16 pb-24'
                  : 'pb-6'
                : ''
            }`
          : 'p-1 sm:p-2 min-h-[420px] flex flex-col items-center justify-center'
      }
    >
      {(!isFullscreen || fsHudVisible) && fallbackNotice && !pagesLoading && !pagesError && (
        <div className="mb-3 mx-2 px-3 py-1.5 text-[11px] font-bold bg-[#18283B] border border-[#34506E] text-[#FFE27D] rounded-xs flex flex-wrap items-center gap-2">
          <span>{fallbackNotice}</span>
          <button
            type="button"
            onClick={() => setFallbackNotice(null)}
            className={`text-white/75 hover:text-white underline ${TAP_BTN} px-1`}
          >
            Dismiss
          </button>
        </div>
      )}

      {seriesLoading && !session.chapterId ? (
        <div className="py-24 flex flex-col items-center justify-center gap-3 text-center">
          <RefreshCw className="w-6 h-6 text-[#7CC4FA] animate-spin" />
          <p className="text-xs font-bold text-white/85">Resolving chapters for {activeTitle}...</p>
        </div>
      ) : pagesLoading ? (
        <div className="py-24 flex flex-col items-center justify-center gap-3 text-center">
          <div className="w-7 h-7 border-2 border-[#7CC4FA] border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-bold text-white/85">Loading chapter pages...</p>
        </div>
      ) : pagesWarning || pagesError || (!seriesLoading && chaptersAsc.length === 0) ? (
        <div className="my-10 mx-3 max-w-md bg-[#182332] border border-[#3E5571] p-5 text-center space-y-3 rounded-xs">
          <p className="text-xs text-rose-300 leading-relaxed">
            {pagesWarning ||
              pagesError ||
              seriesError ||
              `No chapters found for "${activeTitle}" on ${activeSourceName}.`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => handleSwitchSource(session.sourceId || 'weebcentral', true)}
              className={`px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
            >
              Auto-find Source
            </button>
            {[
              { id: 'weebcentral', label: 'WeebCentral' },
              { id: 'mangapill', label: 'MangaPill' },
              { id: 'mangadex', label: 'MangaDex' },
            ].map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => handleSwitchSource(src.id)}
                className={`px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
              >
                {src.label}
              </button>
            ))}
          </div>
        </div>
      ) : !session.chapterId ? (
        <div className="py-16 px-4 text-center space-y-3 max-w-md mx-auto">
          <p className="text-sm font-bold text-white">{activeTitle}</p>
          <p className="text-xs text-[#93ADC7] leading-relaxed">
            {currentEntry?.readStatus === 'completed'
              ? `Marked Completed (${chaptersAsc.length} chapters on ${activeSourceName}). Select any chapter below to read.`
              : !resumeChapterTarget && !nextUnreadTarget && chaptersAsc.length > 0
                ? `Caught up! All ${chaptersAsc.length} available chapters on ${activeSourceName} are already read.`
                : `${chaptersAsc.length} chapters loaded on ${activeSourceName}. Select a chapter below or jump right in.`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {resumeChapterTarget ? (
              <button
                type="button"
                onClick={() => openChapter(resumeChapterTarget, currentEntry?.resumePage || 0)}
                className={`px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
              >
                Resume {resumeChapterTarget.title}
              </button>
            ) : nextUnreadTarget ? (
              <button
                type="button"
                onClick={() => openChapter(nextUnreadTarget, 0)}
                className={`px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
              >
                Open {nextUnreadTarget.title}
              </button>
            ) : null}
            <button
              type="button"
              onClick={scrollToChapters}
              className={`px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
            >
              Browse Chapters Below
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
              className={`w-full flex justify-center ${needsHorizontalScroll ? 'overflow-x-auto' : ''}`}
            >
              <MangaPageTile
                url={p.url}
                pageNumber={idx + 1}
                eager={Math.abs(idx - currentPage) <= 2}
                fitClass={imgFitCls}
                filterClass={imgFilterCls}
              />
            </div>
          ))}

          <div className="mt-5 mb-2 w-full max-w-[680px] bg-[#131E2C] border border-[#2E4866] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={scrollToChapters}
              className={`px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
            >
              All Chapters
            </button>
            {nextChapter ? (
              <button
                type="button"
                onClick={() => void handleMarkReadAndNext()}
                className={`inline-flex items-center gap-1.5 px-4 py-2 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
              >
                Next: {nextChapter.title}
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : currentEntry && currentEntry.readStatus !== 'completed' ? (
              <button
                type="button"
                onClick={() => void handleSetReadStatus('completed')}
                className={`inline-flex items-center gap-1.5 px-4 py-2 ${TAP_BTN} text-xs font-bold ${BTN_GREEN}`}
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
        <div className={`w-full flex flex-col items-center ${isFullscreen ? '' : 'space-y-3'}`}>
          <div
            onClick={handlePagedCanvasClick}
            onTouchStart={(e) => {
              if (e.touches.length !== 1 || needsHorizontalScroll) return;
              swipeTouchRef.current = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY,
                time: performance.now(),
              };
            }}
            onTouchEnd={(e) => {
              const start = swipeTouchRef.current;
              swipeTouchRef.current = null;
              if (!start || needsHorizontalScroll || e.changedTouches.length !== 1) return;
              const dx = e.changedTouches[0].clientX - start.x;
              const dy = e.changedTouches[0].clientY - start.y;
              const dt = performance.now() - start.time;
              if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3 && dt < 700) {
                justSwipedAtRef.current = performance.now();
                goPaged(prefs.readingMode === 'rtl' ? (dx > 0 ? 1 : -1) : (dx < 0 ? 1 : -1));
              }
            }}
            onTouchCancel={() => {
              swipeTouchRef.current = null;
            }}
            className={`relative w-full flex justify-center cursor-pointer ${
              isFullscreen ? 'min-h-dvh items-center' : ''
            } ${needsHorizontalScroll ? 'overflow-auto' : ''}`}
          >
            {pages[currentPage] && (
              <MangaPageTile
                url={pages[currentPage].url}
                pageNumber={currentPage + 1}
                eager
                paged
                fitClass={imgFitCls}
                filterClass={imgFilterCls}
                onReloadChapter={handleReloadPages}
              />
            )}
          </div>

          {!isFullscreen && (
            <div className="w-full max-w-[680px] bg-[#131E2C] border border-[#2E4866] px-2.5 sm:px-4 py-2.5 flex items-center justify-between gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => goPaged(-1)}
                disabled={currentPage === 0 && !prevChapter}
                className={`px-2.5 sm:px-3 py-1.5 sm:py-1 ${TAP_BTN} text-xs font-bold disabled:opacity-40 whitespace-nowrap shrink-0 ${BTN_SILVER}`}
              >
                <span className="sm:hidden">Prev</span>
                <span className="hidden sm:inline">Prev Page</span>
              </button>
              <div className="flex-1 min-w-0 flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, pages.length - 1)}
                  value={currentPage}
                  onChange={(e) => setCurrentPage(Number(e.target.value))}
                  aria-label="Page scrubber"
                  className="w-full min-w-0 accent-[#F6A623]"
                />
                <span className="text-xs font-bold tabular-nums whitespace-nowrap shrink-0">
                  {currentPage + 1}/{pages.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => goPaged(1)}
                disabled={currentPage >= pages.length - 1 && !nextChapter}
                className={`px-2.5 sm:px-3 py-1.5 sm:py-1 ${TAP_BTN} text-xs font-bold disabled:opacity-40 whitespace-nowrap shrink-0 ${BTN_GOLD}`}
              >
                {currentPage >= pages.length - 1 && nextChapter ? (
                  'Next Ch.'
                ) : (
                  <>
                    <span className="sm:hidden">Next</span>
                    <span className="hidden sm:inline">Next Page</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const renderFullscreenPortal = () => {
    if (!isFullscreen || typeof document === 'undefined') return null;
    return createPortal(
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${activeTitle} fullscreen reader`}
        className="fixed inset-0 z-[100] bg-[#0B1017] text-[#E6EEF6] overflow-hidden"
      >
        <div ref={fullscreenScrollRef} className="w-full h-full overflow-y-auto overscroll-contain">
          {renderCanvasContent()}
        </div>

        {/* Viewport-locked Top HUD Bar */}
        <div
          aria-hidden={!fsHudVisible}
          className={`absolute top-0 inset-x-0 z-30 mhc-safe-top bg-[#121D2C]/95 border-b border-[#2E4866] px-2.5 sm:px-4 py-1.5 flex items-center justify-between gap-2 transition-all duration-200 shadow-lg ${
            fsHudVisible ? 'opacity-100 translate-y-0 pointer-events-auto' : 'opacity-0 -translate-y-full pointer-events-none'
          }`}
        >
          <button
            type="button"
            onClick={() => void exitFullscreen(false)}
            title="Exit fullscreen (F / Esc)"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] text-xs font-bold whitespace-nowrap shrink-0 ${BTN_GOLD}`}
          >
            <Minimize2 className="w-4 h-4" />
            <span>Exit</span>
          </button>

          <div className="min-w-0 flex-1 text-center px-1">
            <p className="text-xs font-bold text-white truncate">{activeTitle}</p>
            <p className="text-[11px] text-[#93ADC7] truncate tabular-nums">
              {activeChapterLabel}
              {pages.length > 0 ? ` · ${currentPage + 1}/${pages.length}` : ''}
              {readingOfflineMeta ? ' · Offline' : preloadStatus === 'ready' && nextChapter ? ' · Next Ch Ready' : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setFsOptionsOpen((o) => !o)}
            aria-expanded={fsOptionsOpen}
            title="Reader options & chapter navigation"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] text-xs font-bold whitespace-nowrap shrink-0 ${
              fsOptionsOpen ? BTN_GOLD : BTN_SILVER
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span className="hidden sm:inline">Options</span>
          </button>
        </div>

        {/* Brief non-blocking touch hint when entering fullscreen with controls hidden */}
        {showTouchHint && !fsHudVisible && (
          <div
            role="status"
            className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-30 mhc-safe-top px-3.5 py-2 bg-[#121D2C]/95 border border-[#3E5A7A] rounded-md text-xs font-bold text-white shadow-lg max-w-[calc(100vw-2rem)] text-center"
          >
            {prefs.readingMode === 'vertical'
              ? 'Tap anywhere to show menu & Exit'
              : 'Tap center for menu & Exit · Sides turn pages'}
          </div>
        )}

        {/* Viewport-locked Bottom Thumb Bar */}
        <div
          aria-hidden={!fsHudVisible}
          className={`absolute bottom-0 inset-x-0 z-30 mhc-safe-bottom bg-[#121D2C]/95 border-t border-[#2E4866] px-2.5 sm:px-4 py-1.5 flex items-center justify-between gap-2 transition-all duration-200 shadow-lg ${
            fsHudVisible ? 'opacity-100 translate-y-0 pointer-events-auto' : 'opacity-0 translate-y-full pointer-events-none'
          }`}
        >
          <button
            type="button"
            disabled={!prevChapter}
            onClick={() => prevChapter && openChapter(prevChapter, 0)}
            aria-label="Previous chapter (B)"
            title="Previous chapter (B)"
            className={`inline-flex items-center justify-center gap-1 px-2.5 sm:px-3 min-h-[44px] min-w-[44px] text-xs font-bold disabled:opacity-35 whitespace-nowrap shrink-0 ${BTN_SILVER}`}
          >
            <ChevronLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Prev Ch</span>
          </button>

          {pages.length > 0 ? (
            <div className="flex-1 min-w-0 flex items-center gap-2.5 px-1">
              <input
                type="range"
                min={0}
                max={Math.max(0, pages.length - 1)}
                value={currentPage}
                onChange={(e) => jumpToPageIndex(Number(e.target.value))}
                aria-label="Fullscreen page scrubber"
                className="w-full min-w-0 min-h-[32px] accent-[#F6A623] cursor-pointer"
              />
              <span className="text-xs font-bold tabular-nums text-white whitespace-nowrap shrink-0">
                {currentPage + 1}/{pages.length}
              </span>
            </div>
          ) : chaptersAsc.length > 0 ? (
            <div className="flex-1 min-w-0 flex justify-center">
              {renderChapterSelect('Active chapter', `w-full max-w-[220px] min-h-[44px] px-2.5 py-1.5 text-xs font-bold ${INPUT_CLS}`)}
            </div>
          ) : (
            <div className="flex-1" />
          )}

          {nextChapter ? (
            <button
              type="button"
              onClick={() => void handleMarkReadAndNext()}
              disabled={!session.chapterId}
              title={`Mark Ch ${clampChapterNum(activeChapterNumber)} Read & Next`}
              className={`inline-flex items-center justify-center gap-1 px-2.5 sm:px-3.5 min-h-[44px] text-xs font-bold whitespace-nowrap shrink-0 disabled:opacity-40 ${BTN_GOLD}`}
            >
              <span className="sm:hidden">Next</span>
              <span className="hidden sm:inline">Read &amp; Next</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleMarkReadAndNext()}
              disabled={!session.chapterId}
              className={`inline-flex items-center justify-center gap-1 px-3 min-h-[44px] text-xs font-bold whitespace-nowrap shrink-0 disabled:opacity-40 ${BTN_GREEN}`}
            >
              <Check className="w-4 h-4" />
              <span>Done</span>
            </button>
          )}
        </div>

        {/* Fullscreen Options Sheet */}
        {fsOptionsOpen && (
          <div
            className="absolute inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setFsOptionsOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Fullscreen reader options"
              className="w-full sm:max-w-md bg-[#121D2C] border-t sm:border border-[#34506E] rounded-t-xl sm:rounded-lg shadow-2xl text-[#E6EEF6] max-h-[85dvh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 border-b border-[#2A425C] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-white truncate">Reader Options</h2>
                  <p className="text-[11px] text-[#93ADC7] truncate">{activeTitle}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setFsOptionsOpen(false)}
                  aria-label="Close reader options"
                  className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center ${BTN_SILVER}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-4 mhc-safe-bottom">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#93ADC7]">Reading Mode</p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {READING_MODE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => updatePrefs({ readingMode: opt.value })}
                        className={`min-h-[44px] px-2.5 py-2 text-xs font-bold rounded-xs border transition-colors ${
                          prefs.readingMode === opt.value
                            ? 'mhc-seg-active border-[#5892CA]'
                            : 'bg-[#182536] border-[#2E4866] text-[#C7DAEE]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1.5">
                    <label htmlFor="fs-fit-select" className="block text-[11px] font-bold uppercase tracking-wider text-[#93ADC7]">
                      Page Fit
                    </label>
                    <select
                      id="fs-fit-select"
                      value={prefs.fitMode}
                      onChange={(e) => updatePrefs({ fitMode: e.target.value as MangaFitMode })}
                      className={`w-full min-h-[44px] px-2.5 py-2 text-xs font-bold ${INPUT_CLS}`}
                    >
                      <option value="width">Fit Width</option>
                      <option value="height">Fit Height</option>
                      <option value="original">Original</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="fs-zoom-select" className="block text-[11px] font-bold uppercase tracking-wider text-[#93ADC7]">
                      Zoom
                    </label>
                    <select
                      id="fs-zoom-select"
                      disabled={prefs.fitMode === 'original'}
                      value={zoomPreset}
                      onChange={(e) => updatePrefs({ zoomPercent: Number(e.target.value) as MangaZoomPreset })}
                      className={`w-full min-h-[44px] px-2.5 py-2 text-xs font-bold disabled:opacity-40 ${INPUT_CLS}`}
                    >
                      {MANGA_ZOOM_PRESETS.map((z) => (
                        <option key={z} value={z}>
                          {z}%
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {chaptersAsc.length > 0 && (
                  <div className="space-y-1.5">
                    <label htmlFor="fs-chapter-select" className="block text-[11px] font-bold uppercase tracking-wider text-[#93ADC7]">
                      Chapter
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        id="fs-chapter-select"
                        value={session.chapterId || ''}
                        onChange={(e) => {
                          const target = chaptersAsc.find((c) => c.id === e.target.value);
                          if (target) {
                            openChapter(target, 0);
                            setFsOptionsOpen(false);
                          }
                        }}
                        className={`flex-1 min-w-0 min-h-[44px] px-2.5 py-2 text-xs font-bold ${INPUT_CLS}`}
                      >
                        {chaptersAsc.map((ch) => (
                          <option key={ch.id} value={ch.id}>
                            {ch.title}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={scrollToChapters}
                        className={`min-h-[44px] px-3 py-2 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 ${BTN_SILVER}`}
                      >
                        <List className="w-4 h-4" />
                        All
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#93ADC7]">Display Comfort</p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {([100, 85, 70] as const).map((level) => (
                      <button
                        key={level}
                        type="button"
                        onClick={() => updateAppearance({ readerBrightness: level })}
                        className={`min-h-[44px] px-2 py-2 text-xs font-bold rounded-xs border tabular-nums ${
                          appearance.readerBrightness === level
                            ? 'mhc-seg-active border-[#5892CA]'
                            : 'bg-[#182536] border-[#2E4866] text-[#C7DAEE]'
                        }`}
                      >
                        {level}%
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => updateAppearance({ readerWarmTint: !appearance.readerWarmTint })}
                      className={`min-h-[44px] px-2 py-2 text-xs font-bold rounded-xs border ${
                        appearance.readerWarmTint
                          ? 'bg-[#3D2E14] border-[#D99B26] text-[#FFE27D]'
                          : 'bg-[#182536] border-[#2E4866] text-[#C7DAEE]'
                      }`}
                    >
                      Warm
                    </button>
                  </div>
                </div>

                {(currentEntry || activeChapterOrFallback) && (
                  <div className="space-y-2 pt-1 border-t border-[#2A425C]">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#93ADC7]">Progress &amp; Status</p>
                    <div className="flex flex-wrap items-center gap-2">
                      {currentEntry && (
                        <select
                          value={currentEntry.readStatus}
                          onChange={(e) => void handleSetReadStatus(e.target.value as MangaReadStatus)}
                          aria-label="Fullscreen read status"
                          className={`flex-1 min-w-[140px] min-h-[44px] px-2.5 py-2 text-xs font-bold ${INPUT_CLS}`}
                        >
                          {MANGA_STATUS_OPTIONS.map((s) => (
                            <option key={s} value={s}>
                              {MANGA_STATUS_LABELS[s]}
                            </option>
                          ))}
                        </select>
                      )}
                      {activeChapterOrFallback && (
                        <button
                          type="button"
                          onClick={() => void handleToggleSingleChapterRead(activeChapterOrFallback, !activeChapterIsRead)}
                          className={`min-h-[44px] px-3 py-2 text-xs font-bold inline-flex items-center gap-1.5 ${
                            activeChapterIsRead ? BTN_GREEN : BTN_SILVER
                          }`}
                        >
                          <Check className="w-4 h-4" />
                          {activeChapterIsRead ? 'Marked Read' : 'Mark Read'}
                        </button>
                      )}
                      {activeChapterOrFallback && (
                        <button
                          type="button"
                          onClick={() => void handleMarkPreviousRead(activeChapterOrFallback)}
                          className={`min-h-[44px] px-3 py-2 text-xs font-bold inline-flex items-center gap-1.5 ${BTN_SILVER}`}
                        >
                          <CheckCheck className="w-4 h-4" />
                          Up to Ch {clampChapterNum(activeChapterNumber)}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t border-[#2A425C]">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#93ADC7]">Offline &amp; Preload</p>
                    {preloadStatus === 'ready' && nextChapter && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-400">
                        <Zap className="w-3 h-3" />
                        Ch {clampChapterNum(preloadedChapterNum)} Ready
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateAppearance({ readerPreloadChapters: !appearance.readerPreloadChapters })
                      }
                      className={`flex-1 min-h-[44px] px-3 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 rounded-xs border ${
                        appearance.readerPreloadChapters && !appearance.dataSaverMode
                          ? 'bg-[#1E2E14] border-[#5D8C22] text-[#D9F99D]'
                          : 'bg-[#182536] border-[#2E4866] text-[#C7DAEE]'
                      }`}
                    >
                      <Zap className="w-3.5 h-3.5" />
                      {appearance.dataSaverMode
                        ? 'Preload Paused (Data Saver)'
                        : appearance.readerPreloadChapters
                          ? 'Preload Next Ch: On'
                          : 'Preload Next Ch: Off'}
                    </button>

                    {activeChapterOrFallback && (
                      currentDownloadTask ? (
                        <button
                          type="button"
                          onClick={() => cancelOfflineMangaDownload(currentDownloadTask.key)}
                          className={`min-h-[44px] px-3 py-2 text-xs font-bold inline-flex items-center gap-1.5 ${BTN_SILVER}`}
                        >
                          <X className="w-4 h-4 text-rose-400" />
                          Downloading {currentDownloadTask.completedPages}/{currentDownloadTask.totalPages || '?'}
                        </button>
                      ) : currentSavedOffline ? (
                        <button
                          type="button"
                          onClick={() => void deleteOfflineMangaChapter(currentSavedOffline.key)}
                          className="min-h-[44px] px-3 py-2 text-xs font-bold inline-flex items-center gap-1.5 bg-[#1E2E14] border border-[#5D8C22] text-[#D9F99D] rounded-xs"
                        >
                          <HardDrive className="w-4 h-4" />
                          Saved ({formatByteSize(currentSavedOffline.byteSize)})
                          <Trash2 className="w-3.5 h-3.5 ml-0.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleDownloadChapter(activeChapterOrFallback)}
                          disabled={!isOnline}
                          className={`min-h-[44px] px-3 py-2 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40 ${BTN_SILVER}`}
                        >
                          <Download className="w-4 h-4" />
                          Save Ch Offline
                        </button>
                      )
                    )}
                  </div>
                </div>

                <label className="flex items-center justify-between gap-3 pt-2 border-t border-[#2A425C] min-h-[44px] cursor-pointer">
                  <span className="text-xs font-bold text-[#DCE7F2]">Start fullscreen with controls hidden</span>
                  <input
                    type="checkbox"
                    checked={prefs.hideFullscreenOverlay}
                    onChange={(e) => updatePrefs({ hideFullscreenOverlay: e.target.checked })}
                    className="w-4 h-4 accent-[#F6A623]"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setFsOptionsOpen(false);
                      setReloadNonce((n) => n + 1);
                    }}
                    className={`min-h-[44px] px-3 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 ${BTN_SILVER}`}
                  >
                    <RotateCcw className="w-4 h-4" />
                    Reload Pages
                  </button>
                  <button
                    type="button"
                    onClick={() => void exitFullscreen(false)}
                    className={`min-h-[44px] px-3 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 ${BTN_GOLD}`}
                  >
                    <Minimize2 className="w-4 h-4" />
                    Exit Fullscreen
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>,
      document.body
    );
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* 1. Theater-Style Reader Header Controls */}
      <section className="border-b border-[#C5D5E5] dark:border-[#2A425C] pb-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onUpdateSession(null)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 sm:py-1 ${TAP_BTN} text-xs font-bold shadow-xs whitespace-nowrap ${BTN_SILVER}`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Reader Menu
            </button>
            {onBack && backLabel && backLabel !== 'Reader Menu' && backLabel !== 'Reader' && (
              <button
                type="button"
                onClick={onBack}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 sm:py-1 ${TAP_BTN} text-xs font-bold bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] text-[#004C99] dark:text-[#7CC4FA] rounded-xs hover:brightness-105 whitespace-nowrap`}
              >
                <ArrowLeft className="w-3 h-3" />
                Back to {backLabel}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-[#4C5F73] dark:text-[#93ADC7]">
            <span className="font-bold text-[#1E4770] dark:text-[#7CC4FA]">{activeSourceName}</span>
            {anilistId ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">AniList #{anilistId}</span>
              </>
            ) : null}
            {malId ? (
              <>
                <span aria-hidden="true">·</span>
                <a
                  href={`https://myanimelist.net/manga/${malId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono tabular-nums text-[#004C99] dark:text-[#7CC4FA] underline"
                >
                  MAL #{malId}
                </a>
              </>
            ) : null}
            <span aria-hidden="true">·</span>
            <span className="font-bold tabular-nums text-[#B45309] dark:text-amber-400">
              {activeChapterNumber > 0 ? `Chapter ${clampChapterNum(activeChapterNumber)}` : 'Chapters'}
              {effectiveTotalChapters > 0 ? ` / ${effectiveTotalChapters}` : ''}
            </span>
            {!isOnline && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-[#FEF2F2] dark:bg-rose-950/50 text-[#991B1B] dark:text-rose-300 border border-[#FCA5A5] dark:border-rose-700/60 rounded-xs">
                  <WifiOff className="w-2.5 h-2.5" />
                  Offline Mode
                </span>
              </>
            )}
            {readingOfflineMeta && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border border-[#79AC30] dark:border-[#5D8C22] rounded-xs">
                  <HardDrive className="w-2.5 h-2.5" />
                  Reading Offline
                </span>
              </>
            )}
            {currentEntry ? (
              <>
                <span aria-hidden="true">·</span>
                <select
                  value={currentEntry.readStatus}
                  onChange={(e) => void handleSetReadStatus(e.target.value as MangaReadStatus)}
                  aria-label="Manga read status"
                  className={`px-2 py-1 sm:py-0.5 ${TAP_BTN} text-[11px] font-bold text-[#1F6B2E] dark:text-emerald-400 ${INPUT_CLS}`}
                >
                  {MANGA_STATUS_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {MANGA_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
                {onEditEntry && (
                  <button
                    type="button"
                    onClick={() => onEditEntry(currentEntry)}
                    title="Edit status, chapters, score, shelves, or notes"
                    className={`inline-flex items-center gap-1 px-2.5 py-1 sm:px-2 sm:py-0.5 ${TAP_BTN} text-[11px] font-bold whitespace-nowrap ${BTN_SILVER}`}
                  >
                    <Pencil className="w-3 h-3 text-[#004C99] dark:text-[#7CC4FA]" />
                    Edit
                  </button>
                )}
              </>
            ) : (loadedMedia || seriesDetail) ? (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => void handleAddToLibrary('reading', activeChapterNumber > 0 ? clampChapterNum(activeChapterNumber) : 0)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 sm:px-2 sm:py-0.5 ${TAP_BTN} text-[11px] font-bold whitespace-nowrap ${BTN_GOLD}`}
                >
                  <Plus className="w-3 h-3" />
                  Track Reading
                </button>
              </>
            ) : null}
          </div>

          <h1 className="mt-1 text-xl sm:text-2xl font-bold text-[#111111] dark:text-white truncate">
            {loadingMedia && !activeTitle ? 'Loading title...' : activeTitle}
          </h1>
          <p className="mt-1 text-xs font-medium text-[#24374A] dark:text-[#C7DAEE] truncate max-w-xl tabular-nums">
            {activeChapterLabel}
            {pages.length > 0 ? ` · Page ${currentPage + 1} / ${pages.length}` : ''}
            {preloadStatus === 'ready' && nextChapter
              ? ` · Next Ch ${clampChapterNum(preloadedChapterNum)} Ready`
              : preloadStatus === 'preloading' && nextChapter
                ? ` · Preloading Ch ${clampChapterNum(preloadedChapterNum)}...`
                : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0 w-full lg:w-auto shrink-0">
          <select
            value={session.sourceId}
            onChange={(e) => handleSwitchSource(e.target.value)}
            aria-label="Manga source"
            className={`px-2 py-1.5 ${TAP_BTN} text-xs font-bold min-w-0 max-w-full sm:max-w-[165px] ${INPUT_CLS}`}
          >
            {installedSources.map((src) => {
              const val = src.adapterId === 'generic' ? src.sourceId : src.adapterId;
              return (
                <option key={getInstalledSourceKey(src)} value={val}>
                  {src.name}
                </option>
              );
            })}
          </select>

          <div className={SEG_GROUP} role="group" aria-label="Reading mode">
            {READING_MODE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => updatePrefs({ readingMode: opt.value })}
                className={segBtn(prefs.readingMode === opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {renderFitAndZoomSelects('Page fit mode', 'Page zoom', false)}

          {prefs.readingMode === 'vertical' && (
            <button
              type="button"
              onClick={() => updatePrefs({ pageGap: !prefs.pageGap })}
              className={`px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold border rounded-xs whitespace-nowrap shrink-0 ${
                prefs.pageGap
                  ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30] dark:border-[#5D8C22]'
                  : BTN_SILVER
              }`}
            >
              Gap: {prefs.pageGap ? 'On' : 'Off'}
            </button>
          )}

          {session.chapterId && (
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              title="Reload chapter pages"
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reload
            </button>
          )}

          <button
            type="button"
            onClick={() => updatePrefs({ hideFullscreenOverlay: !prefs.hideFullscreenOverlay })}
            title={
              prefs.hideFullscreenOverlay
                ? 'Start fullscreen with controls hidden (tap center to show)'
                : 'Start fullscreen with controls visible'
            }
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 ${
              prefs.hideFullscreenOverlay ? BTN_GOLD : BTN_SILVER
            }`}
          >
            {prefs.hideFullscreenOverlay ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span className="hidden xl:inline">{prefs.hideFullscreenOverlay ? 'FS Controls Hidden' : 'Hide FS Controls'}</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            title={isFullscreen ? 'Exit fullscreen (F / Esc)' : 'Fullscreen reader (F)'}
            className={`inline-flex items-center gap-1 px-3 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 ${
              isFullscreen ? BTN_GOLD : BTN_SILVER
            }`}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {isFullscreen ? 'Exit FS' : 'Fullscreen'}
          </button>
        </div>
      </section>

      {/* 2. Framed Theater-Style Manga Stage */}
      <section className="mhc-no-blur-trap border border-[#6D9BC7] dark:border-[#34506E] bg-[#D6E2EE] dark:bg-[#131E2C] overflow-hidden">
        <div className="p-1.5 sm:p-2 bg-[linear-gradient(180deg,#253447_0%,#141E2B_100%)] dark:bg-[linear-gradient(180deg,#15202E_0%,#0A1018_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),inset_0_-1px_0_rgba(0,0,0,0.45)]">
          <div
            ref={readerContainerRef}
            className="rounded-xl overflow-hidden bg-[#0B1017] text-[#E6EEF6] ring-1 ring-[#4B6B8F]/75 dark:ring-[#2E4968] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06),0_2px_10px_rgba(0,0,0,0.5)]"
          >
            {isFullscreen ? (
              <div className="py-20 px-4 flex flex-col items-center justify-center gap-3 text-center">
                <p className="text-sm font-bold text-white">Reading in fullscreen</p>
                <p className="text-xs text-[#93ADC7]">Tap the center of the page anytime to show controls &amp; Exit.</p>
                <button
                  type="button"
                  onClick={() => void exitFullscreen(false)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
                >
                  <Minimize2 className="w-4 h-4" />
                  Exit Fullscreen
                </button>
              </div>
            ) : (
              renderCanvasContent()
            )}
          </div>
        </div>

        {/* Reading Progress & Chapter Control Bar (mirrors TheaterView bottom bar) */}
        <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border-t border-[#9EB6CE] dark:border-[#2E4866] px-3 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => prevChapter && openChapter(prevChapter, 0)}
              disabled={!prevChapter}
              title="Previous chapter (B)"
              className={`inline-flex items-center gap-1 px-3 py-1.5 ${TAP_BTN} text-xs font-bold disabled:opacity-35 whitespace-nowrap shrink-0 ${BTN_SILVER}`}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev Ch
            </button>

            {chaptersAsc.length > 0 ? (
              renderChapterSelect('Active chapter', `px-2 py-1.5 ${TAP_BTN} text-xs font-bold min-w-0 max-w-full sm:max-w-[175px] ${INPUT_CLS}`)
            ) : (
              <span className="px-2 text-xs font-bold tabular-nums text-[#1A2430] dark:text-[#E6EEF6] whitespace-nowrap">
                {activeChapterNumber > 0 ? `Ch ${clampChapterNum(activeChapterNumber)}` : 'No Chapters'}
                {effectiveTotalChapters > 0 ? ` / ${effectiveTotalChapters}` : ''}
              </span>
            )}

            <button
              type="button"
              onClick={() => nextChapter && openChapter(nextChapter, 0)}
              disabled={!nextChapter}
              title="Next chapter (N)"
              className={`inline-flex items-center gap-1 px-3 py-1.5 ${TAP_BTN} text-xs font-bold disabled:opacity-35 whitespace-nowrap shrink-0 ${BTN_SILVER}`}
            >
              Next Ch
              <ChevronRight className="w-3.5 h-3.5" />
            </button>

            {activeChapterOrFallback && (
              <>
                {renderMarkReadButton(false)}

                <button
                  type="button"
                  onClick={() => void handleMarkPreviousRead(activeChapterOrFallback)}
                  title="Mark this chapter and all earlier chapters as read"
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  Up to Ch {clampChapterNum(activeChapterNumber)}
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {pages.length > 0 && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const targetNum = Math.max(1, Math.min(pages.length, Math.floor(Number(pageJumpInput) || 1)));
                  jumpToPageIndex(targetNum - 1);
                }}
                className="flex items-center gap-1.5"
              >
                <label htmlFor="manga-page-jump" className="text-xs font-bold text-[#355A82] dark:text-[#93ADC7] whitespace-nowrap">
                  Page:
                </label>
                <input
                  id="manga-page-jump"
                  type="number"
                  min={1}
                  max={pages.length}
                  value={pageJumpInput}
                  onChange={(e) => setPageJumpInput(e.target.value)}
                  className={`w-16 px-2 py-1 ${TAP_BTN} text-xs font-bold tabular-nums ${INPUT_CLS}`}
                />
                <span className="text-[11px] font-bold text-[#4C5F73] dark:text-[#93ADC7] tabular-nums">
                  / {pages.length}
                </span>
                <button type="submit" className={`px-3 py-1 ${TAP_ICON_BTN} text-xs font-bold ${BTN_SILVER}`}>
                  Go
                </button>
              </form>
            )}

            <button
              type="button"
              onClick={() => void handleMarkReadAndNext()}
              disabled={!session.chapterId}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 disabled:opacity-40 ${BTN_GOLD}`}
            >
              <Check className="w-3.5 h-3.5" />
              {nextChapter
                ? `Mark Ch ${clampChapterNum(activeChapterNumber)} Read & Next`
                : 'Mark Series Completed'}
            </button>

            {activeChapterOrFallback && (
              <div className="flex flex-wrap items-center gap-1.5">
                {currentDownloadTask ? (
                  <button
                    type="button"
                    onClick={() => cancelOfflineMangaDownload(currentDownloadTask.key)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap ${BTN_SILVER}`}
                  >
                    <X className="w-3.5 h-3.5 text-[#991B1B] dark:text-rose-400" />
                    Downloading {currentDownloadTask.completedPages}/{currentDownloadTask.totalPages || '?'}
                  </button>
                ) : currentDownloadQueueItem ? (
                  <button
                    type="button"
                    onClick={() => cancelOfflineMangaDownload(currentDownloadQueueItem.key)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap ${BTN_SILVER}`}
                  >
                    <X className="w-3.5 h-3.5" />
                    Queued Offline
                  </button>
                ) : currentSavedOffline ? (
                  <div className="inline-flex items-center gap-1">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border border-[#79AC30] dark:border-[#5D8C22] rounded-xs whitespace-nowrap tabular-nums">
                      <HardDrive className="w-3.5 h-3.5" />
                      Offline ({formatByteSize(currentSavedOffline.byteSize)})
                    </span>
                    <button
                      type="button"
                      onClick={() => void deleteOfflineMangaChapter(currentSavedOffline.key)}
                      title="Delete offline chapter"
                      aria-label="Delete offline chapter"
                      className={`p-1.5 ${TAP_ICON_BTN} text-[#991B1B] dark:text-rose-400 ${BTN_SILVER}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleDownloadChapter(activeChapterOrFallback)}
                    disabled={!isOnline}
                    title="Download this chapter for offline reading"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap disabled:opacity-40 ${BTN_SILVER}`}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Save Offline
                  </button>
                )}

                {chaptersAsc.length > 0 && activeChapterIdx >= 0 && isOnline && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleDownloadMultipleChapters(
                        chaptersAsc.slice(activeChapterIdx + 1, activeChapterIdx + 4)
                      )
                    }
                    disabled={activeChapterIdx + 1 >= chaptersAsc.length}
                    title="Queue the next 3 chapters for offline reading"
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap disabled:opacity-35 ${BTN_SILVER}`}
                  >
                    <Download className="w-3 h-3" />
                    +3 Next
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {(displayedDlError || batchNotice) && (
          <div
            className={`border-t px-4 py-2 flex items-center justify-between gap-3 text-xs ${
              displayedDlError
                ? 'bg-[#FEF2F2] dark:bg-rose-950/40 border-[#FCA5A5] dark:border-rose-700/60 text-[#991B1B] dark:text-rose-300'
                : 'bg-[#E8F3D4] dark:bg-[#1E2E14] border-[#79AC30] dark:border-[#5D8C22] text-[#1D3B06] dark:text-[#D9F99D]'
            }`}
          >
            <span className="font-bold">{displayedDlError || batchNotice}</span>
            <button
              type="button"
              onClick={() => {
                setLocalDlError(null);
                setBatchNotice(null);
                clearOfflineMangaError();
              }}
              className={`font-bold underline shrink-0 ${TAP_BTN} px-2`}
            >
              Dismiss
            </button>
          </div>
        )}

        <TheaterQuickTrackBar
          tracked={Boolean(currentEntry)}
          unitLabel="Ch"
          progressLabel="Read"
          activeNumber={activeChapterNumber > 0 ? clampChapterNum(activeChapterNumber) : 0}
          status={currentEntry?.readStatus ?? 'reading'}
          statusOptions={MANGA_STATUS_OPTIONS.map((s) => ({ value: s, label: MANGA_STATUS_LABELS[s] }))}
          onStatusChange={(next) => handleSetReadStatus(next as MangaReadStatus)}
          progressValue={currentEntry ? clampChapterNum(currentEntry.currentChapter) : 0}
          totalUnits={Math.max(currentEntry?.totalChapters ?? 0, effectiveTotalChapters)}
          allowDecimalProgress
          onCommitProgress={(nextCh) => handleMangaChapterCommit(nextCh)}
          rating={currentEntry?.rating ?? 0}
          onRatingChange={(rating) => (currentEntry ? onUpdateEntry({ ...currentEntry, rating }) : undefined)}
          collections={currentEntry?.collections}
          hasNotes={Boolean(currentEntry?.notes?.trim())}
          onEditDetails={currentEntry && onEditEntry ? () => onEditEntry(currentEntry) : undefined}
          quickTrackDisabled={!loadedMedia && !seriesDetail}
          quickTrackActions={[
            {
              label: activeChapterNumber > 0 ? `Reading (Ch ${clampChapterNum(activeChapterNumber)})` : 'Reading',
              status: 'reading',
              progress: activeChapterNumber > 0 ? clampChapterNum(activeChapterNumber) : 0,
              primary: true,
            },
            { label: 'Plan to Read', status: 'plan_to_read', progress: 0 },
            {
              label: 'Completed',
              status: 'completed',
              progress: effectiveTotalChapters > 0 ? effectiveTotalChapters : clampChapterNum(activeChapterNumber),
            },
          ]}
          onQuickTrack={(status, progress) =>
            handleAddToLibrary(status as MangaReadStatus, progress)
          }
        />
      </section>

      {/* 3. Chapter Picker / Guide Panel (mirrors EpisodeGuidePanel) */}
      <div ref={chaptersSectionRef}>
        <MangaChapterGuidePanel
          mangaKey={session.mangaKey}
          seriesTitle={activeTitle}
          activeChapterId={session.chapterId}
          chaptersAsc={chaptersAsc}
          totalChapters={effectiveTotalChapters}
          currentEntry={currentEntry}
          readSet={readSet}
          loading={seriesLoading}
          seriesError={seriesError}
          sourceId={session.sourceId}
          isOnline={isOnline}
          onSelectChapter={handleSelectChapter}
          onToggleChapterRead={handleToggleSingleChapterRead}
          onMarkPreviousRead={handleMarkPreviousRead}
          onMarkAllRead={handleMarkAllChaptersRead}
          onClearAllRead={handleClearAllChaptersRead}
          onSwitchSource={handleSwitchSource}
          onDownloadChapter={handleDownloadChapter}
          onDownloadChapters={handleDownloadMultipleChapters}
        />
      </div>

      {/* 4. Series Info, Connected Works, Source Matches & Notes (mirrors TheaterSeriesInfo) */}
      <MangaSeriesInfo
        activeTitle={activeTitle}
        posterUrl={posterUrl}
        loadedMedia={loadedMedia}
        seriesDetail={seriesDetail}
        tracked={currentEntry}
        sourceMatches={sourceMatches}
        activeSourceMangaId={session.sourceMangaId}
        connectedRelations={connectedRelations}
        mangaByAnilistMap={mangaByAnilistMap}
        onSelectSourceMatch={handleSelectSourceMatch}
        onOpenRelated={handleOpenRelated}
        onUpdateEntry={onUpdateEntry}
      />
      {renderFullscreenPortal()}
    </div>
  );
}
