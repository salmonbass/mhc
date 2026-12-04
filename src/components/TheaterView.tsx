import { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FastForward,
  Film,
  HardDrive,
  LayoutGrid,
  List,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import {
  buildAniEmbedUrl,
  checkAniEmbedAvailability,
  fetchAnimeById,
  fetchEpisodeGuide,
  getConnectedAnimeRelations,
  getDisplayTitle,
  stripHtmlTags,
} from '../lib/anilist';
import {
  cancelOfflineDownload,
  clearOfflineDownloadError,
  deleteOfflineEpisode,
  enqueueBatchOfflineDownloads,
  exportOfflineMp4File,
  fetchDirectStreamInfo,
  formatByteSize,
  getOfflineEpisodeBlob,
  isWifiFriendlyForPreload,
  makeOfflineEpisodeKey,
  type OfflineEpisodeMeta,
  startOfflineEpisodeDownload,
  type StreamSourcesResponse,
  useOfflineLibrary,
} from '../lib/offlineVideo';
import {
  formatTimestamp,
  getNextEpisodeForEntry,
  getSavedEpisodeSeconds,
  recordRecentlyWatched,
  WATCH_STATUS_LABELS,
} from '../lib/storage';
import { BTN_GOLD, BTN_GREEN, BTN_SILVER, INPUT_CLS, PANEL_HEADER } from '../lib/ui';
import type {
  AniEmbedCheckResult,
  AniListMedia,
  AudioTrack,
  EpisodeFillerType,
  EpisodeGuideResponse,
  StreamChapter,
  TheaterSession,
  UserPreferences,
  VideoQuality,
  WatchStatus,
  WatchlistEntry,
} from '../types/anime';
import { AnimePoster } from './AnimePoster';
import { ContinueWatchingView } from './ContinueWatchingView';

interface TheaterViewProps {
  session: TheaterSession | null;
  entries: WatchlistEntry[];
  entryMap: Map<number, WatchlistEntry>;
  userName?: string;
  defaultLang: AudioTrack;
  defaultAutoplay: boolean;
  preferences?: UserPreferences;
  onUpdatePreferences?: (patch: Partial<UserPreferences>) => Promise<void>;
  onUpdateSession: (next: TheaterSession | null) => void;
  onWatchEntry: (entry: WatchlistEntry, episode: number) => void;
  onWatchOffline?: (meta: OfflineEpisodeMeta) => void;
  onWatchMedia?: (media: AniListMedia, episode?: number) => void;
  onMarkEpisodeWatched: (anilistId: number, episode: number, media?: AniListMedia) => Promise<void>;
  onSavePlaybackProgress?: (
    anilistId: number,
    episode: number,
    seconds: number,
    duration: number,
    flushNow?: boolean
  ) => Promise<void>;
  onUpdateEntry: (entry: WatchlistEntry) => Promise<void>;
  onTrackMedia: (media: AniListMedia, status?: WatchStatus) => Promise<void>;
  onGoDiscover: () => void;
  onBack?: () => void;
  backLabel?: string;
}

const SEG_GROUP = 'flex items-center p-0.5 bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866]';
const segBtn = (active: boolean) =>
  `px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
    active
      ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] border border-[#B5720C]'
      : 'text-[#355A82] dark:text-[#93ADC7]'
  }`;

const QUALITY_OPTIONS: Array<{ value: VideoQuality; label: string }> = [
  { value: 'auto', label: 'Auto Quality' },
  { value: '1080p', label: '1080p' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
];

const FILLER_META: Record<EpisodeFillerType, { label: string; badgeCls: string }> = {
  canon: {
    label: 'Canon',
    badgeCls: 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30] dark:border-[#5D8C22]',
  },
  anime_canon: {
    label: 'Anime Canon',
    badgeCls: 'bg-[#E6F2FC] dark:bg-[#13293D] text-[#004C99] dark:text-[#7CC4FA] border-[#82B1DB] dark:border-[#2E5D8A]',
  },
  mixed: {
    label: 'Mixed',
    badgeCls: 'bg-[#FFF7E0] dark:bg-[#2A2008] text-[#92400E] dark:text-amber-300 border-[#D4911E] dark:border-amber-600/70',
  },
  filler: {
    label: 'Filler',
    badgeCls: 'bg-[#FEF2F2] dark:bg-rose-950/40 text-[#991B1B] dark:text-rose-300 border-[#FCA5A5] dark:border-rose-700/70',
  },
};

export function TheaterView({
  session,
  entries,
  entryMap,
  userName,
  preferences,
  onUpdatePreferences,
  onUpdateSession,
  onWatchEntry,
  onWatchOffline,
  onWatchMedia,
  onMarkEpisodeWatched,
  onSavePlaybackProgress,
  onUpdateEntry,
  onTrackMedia,
  onGoDiscover,
  onBack,
  backLabel,
}: TheaterViewProps) {
  const isOnline = useOnlineStatus();
  const { episodes: offlineEpisodes, tasks: downloadTasks, queue: downloadQueue, downloadError } = useOfflineLibrary();
  const preferredQuality: VideoQuality = preferences?.preferredQuality || 'auto';
  const autoSkipIntro = Boolean(preferences?.autoSkipIntro);
  const autoPreloadNext = Boolean(preferences?.autoPreloadNext);

  const [loadedMedia, setLoadedMedia] = useState<AniListMedia | null>(session?.media ?? null);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [embedCheck, setEmbedCheck] = useState<AniEmbedCheckResult | null>(null);
  const [checkingEmbed, setCheckingEmbed] = useState(false);
  const [forceLoadIframe, setForceLoadIframe] = useState(false);
  const [jumpEpisodeInput, setJumpEpisodeInput] = useState('');
  const [startAtInput, setStartAtInput] = useState('0');
  const [autoSavedSeconds, setAutoSavedSeconds] = useState(session?.startSeconds || 0);
  const [notesDraft, setNotesDraft] = useState('');
  const [notesSaved, setNotesSaved] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [playerMode, setPlayerMode] = useState<'direct' | 'embed' | 'offline'>(
    session?.preferOffline ? 'offline' : 'direct'
  );
  const [directStream, setDirectStream] = useState<StreamSourcesResponse | null>(null);
  const [loadingDirect, setLoadingDirect] = useState(false);
  const [directFailed, setDirectFailed] = useState(false);
  const [offlineVideoUrl, setOfflineVideoUrl] = useState<string | null>(null);
  const [offlineVttUrl, setOfflineVttUrl] = useState<string | null>(null);
  const [localDlError, setLocalDlError] = useState<string | null>(null);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [episodeGuide, setEpisodeGuide] = useState<EpisodeGuideResponse | null>(null);
  const [loadingGuide, setLoadingGuide] = useState(false);
  const [episodeViewMode, setEpisodeViewMode] = useState<'grid' | 'titles'>('grid');
  const [hideFiller, setHideFiller] = useState(false);
  const [upNextSeconds, setUpNextSeconds] = useState<number | null>(null);
  const [upNextCancelledForEp, setUpNextCancelledForEp] = useState<number | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const didInitialSeekRef = useRef(false);
  const playerReadyRef = useRef(false);
  const iframeLoadedOnceRef = useRef(false);
  const iframeMountMsRef = useRef(Date.now());
  const lastVideoFlushMsRef = useRef(0);
  const autoSkippedKeysRef = useRef<Set<string>>(new Set());
  const preloadedKeysRef = useRef<Set<string>>(new Set());
  const livePlaybackRef = useRef<{ anilistId: number; episode: number; seconds: number; duration: number } | null>(
    null
  );

  const tracked = session ? entryMap.get(session.anilistId) : undefined;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const trackedRef = useRef(tracked);
  trackedRef.current = tracked;
  const onUpdateSessionRef = useRef(onUpdateSession);
  onUpdateSessionRef.current = onUpdateSession;
  const onSaveProgressRef = useRef(onSavePlaybackProgress);
  onSaveProgressRef.current = onSavePlaybackProgress;
  const hasNextEpisodeRef = useRef(false);
  const upNextCancelledForEpRef = useRef<number | null>(null);
  upNextCancelledForEpRef.current = upNextCancelledForEp;
  const handleMarkWatchedAndNextRef = useRef<() => Promise<void>>(async () => {});

  const exactOfflineKey = session ? makeOfflineEpisodeKey(session.anilistId, session.episode, session.lang) : '';
  const exactOfflineMeta = useMemo(
    () => offlineEpisodes.find((ep) => ep.key === exactOfflineKey) || null,
    [offlineEpisodes, exactOfflineKey]
  );
  const fallbackOfflineMeta = useMemo(
    () =>
      !isOnline && session
        ? offlineEpisodes.find((ep) => ep.anilistId === session.anilistId && ep.episode === session.episode) || null
        : null,
    [isOnline, offlineEpisodes, session]
  );
  const activeOfflineMeta = exactOfflineMeta || fallbackOfflineMeta;

  const usingOfflinePlayer = Boolean(
    activeOfflineMeta && (playerMode === 'offline' || !isOnline || session?.preferOffline)
  );
  const usingDirectPlayer = !usingOfflinePlayer && isOnline && playerMode === 'direct' && !directFailed;

  const activeDownloadTask = useMemo(
    () =>
      session
        ? downloadTasks.find(
            (t) => t.anilistId === session.anilistId && t.episode === session.episode && t.lang === session.lang
          ) || null
        : null,
    [downloadTasks, session]
  );

  const offlineEpNumbers = useMemo(() => {
    const set = new Set<number>();
    if (!session) return set;
    for (const ep of offlineEpisodes) {
      if (ep.anilistId === session.anilistId) set.add(ep.episode);
    }
    return set;
  }, [offlineEpisodes, session?.anilistId]);

  const showOfflineMatches = useMemo(
    () => (session ? offlineEpisodes.filter((ep) => ep.anilistId === session.anilistId) : []),
    [offlineEpisodes, session?.anilistId]
  );

  const connectedRelations = useMemo(() => getConnectedAnimeRelations(loadedMedia), [loadedMedia]);

  const activeChapters: StreamChapter[] = useMemo(() => {
    if (usingOfflinePlayer) return activeOfflineMeta?.chapters || [];
    if (usingDirectPlayer) return directStream?.chapters || [];
    return [];
  }, [activeOfflineMeta?.chapters, directStream?.chapters, usingDirectPlayer, usingOfflinePlayer]);

  const currentChapter = useMemo(() => {
    if (activeChapters.length === 0) return null;
    return (
      activeChapters.find((ch) => videoCurrentTime >= ch.start && videoCurrentTime < ch.end - 1) || null
    );
  }, [activeChapters, videoCurrentTime]);

  const streamIdentity = session
    ? `${session.anilistId}:${session.episode}:${session.lang}:${session.server || 'auto'}:${preferredQuality}:${reloadNonce}`
    : '';

  const postBridgeCommand = (name: 'seek' | 'getState', requestId: string, data?: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage(
      { source: 'aniembed', version: 1, type: 'command', name, requestId, ...(data ? { data } : {}) },
      'https://aniembed.se'
    );
  };

  const sendSeekCommand = (seconds: number, requestId = 'mhc-seek') => {
    const clamped = Math.max(0, Math.floor(seconds));
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
      return;
    }
    postBridgeCommand('seek', requestId, { time: clamped });
  };

  // Load metadata & embed availability when session/episode changes
  useEffect(() => {
    if (!session) {
      setLoadedMedia(null);
      setEmbedCheck(null);
      setDirectStream(null);
      setDirectFailed(false);
      setAutoSavedSeconds(0);
      setVideoCurrentTime(0);
      livePlaybackRef.current = null;
      playerReadyRef.current = false;
      setLocalDlError(null);
      setBatchNotice(null);
      return;
    }

    setStartAtInput(String(session.startSeconds || 0));
    setAutoSavedSeconds(session.startSeconds || 0);
    setVideoCurrentTime(session.startSeconds || 0);
    setJumpEpisodeInput(String(session.episode));
    setForceLoadIframe(false);
    setLocalDlError(null);
    setBatchNotice(null);
    setUpNextSeconds(null);
    setUpNextCancelledForEp(null);
    clearOfflineDownloadError();
    setPlayerMode(session.preferOffline || !isOnline ? 'offline' : 'direct');
    setDirectStream(null);
    setDirectFailed(false);
    didInitialSeekRef.current = false;
    playerReadyRef.current = false;
    iframeLoadedOnceRef.current = false;
    iframeMountMsRef.current = Date.now();
    recordRecentlyWatched(session.anilistId, session.episode);
    livePlaybackRef.current =
      session.startSeconds >= 5
        ? { anilistId: session.anilistId, episode: session.episode, seconds: session.startSeconds, duration: 0 }
        : null;

    let cancelled = false;
    if (isOnline) {
      setCheckingEmbed(true);
      checkAniEmbedAvailability(session.anilistId, session.episode)
        .then((res) => { if (!cancelled) setEmbedCheck(res); })
        .catch(() => { if (!cancelled) setEmbedCheck(null); })
        .finally(() => { if (!cancelled) setCheckingEmbed(false); });
    } else {
      setCheckingEmbed(false);
      setEmbedCheck(null);
    }

    if (session.media?.id === session.anilistId && session.media.relations) {
      setLoadedMedia(session.media);
    } else if (isOnline) {
      if (session.media?.id === session.anilistId) setLoadedMedia(session.media);
      setLoadingMedia(true);
      fetchAnimeById(session.anilistId)
        .then((m) => { if (!cancelled) setLoadedMedia(m); })
        .catch(() => {})
        .finally(() => { if (!cancelled) setLoadingMedia(false); });
    }

    const warmupTimer = isOnline
      ? window.setTimeout(() => {
          if (!cancelled) void checkAniEmbedAvailability(session.anilistId, session.episode + 1).catch(() => {});
        }, 1500)
      : undefined;

    return () => {
      cancelled = true;
      if (warmupTimer) window.clearTimeout(warmupTimer);
    };
  }, [session?.anilistId, session?.episode, reloadNonce, isOnline]);

  // Reset episode guide & filter when switching series
  useEffect(() => {
    setEpisodeGuide(null);
    setHideFiller(false);
  }, [session?.anilistId]);

  const guideTitleHint =
    loadedMedia?.title.english || loadedMedia?.title.romaji || tracked?.title || activeOfflineMeta?.title || '';
  const guideRomajiHint = loadedMedia?.title.romaji || tracked?.titleRomaji || '';

  // Fetch episode titles & AnimeFillerList filler indicators
  useEffect(() => {
    if (!session?.anilistId || !isOnline) {
      setLoadingGuide(false);
      return;
    }
    let cancelled = false;
    setLoadingGuide(true);
    fetchEpisodeGuide(session.anilistId, guideTitleHint, guideRomajiHint)
      .then((res) => {
        if (!cancelled) setEpisodeGuide(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingGuide(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session?.anilistId, guideTitleHint, guideRomajiHint, isOnline]);

  // Up Next countdown tick & auto-advance
  const upNextActive = upNextSeconds !== null;
  useEffect(() => {
    if (!upNextActive) return;
    const timer = window.setInterval(() => {
      const vid = videoRef.current;
      if (vid && !vid.ended && vid.paused) return;
      setUpNextSeconds((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          window.setTimeout(() => {
            void handleMarkWatchedAndNextRef.current();
          }, 0);
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [upNextActive]);

  // Resolve Direct Ad-Free HLS stream URL whenever direct mode / lang / server / quality changes
  useEffect(() => {
    if (!session || !isOnline || usingOfflinePlayer || playerMode !== 'direct') {
      setLoadingDirect(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setLoadingDirect(true);
    setDirectFailed(false);
    setDirectStream(null);
    didInitialSeekRef.current = false;

    fetchDirectStreamInfo({
      anilistId: session.anilistId,
      episode: session.episode,
      lang: session.lang,
      server: session.server,
      quality: preferredQuality,
      signal: controller.signal,
    })
      .then((res) => {
        if (cancelled) return;
        setDirectStream(res);
      })
      .catch(() => {
        if (cancelled || controller.signal.aborted) return;
        setDirectFailed(true);
        setPlayerMode('embed');
      })
      .finally(() => {
        if (!cancelled) setLoadingDirect(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    isOnline,
    playerMode,
    preferredQuality,
    reloadNonce,
    session?.anilistId,
    session?.episode,
    session?.lang,
    session?.server,
    usingOfflinePlayer,
  ]);

  // Attach hls.js or native HLS src to <video> for Direct playback
  useEffect(() => {
    if (!usingDirectPlayer || !directStream?.hlsUrl || !videoRef.current) {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      return;
    }

    const video = videoRef.current;
    const hlsUrl = directStream.hlsUrl;
    let recoveredOnce = false;
    let destroyed = false;

    const tryInitialSeek = () => {
      const targetSec = sessionRef.current?.startSeconds || 0;
      if (!didInitialSeekRef.current && targetSec >= 5) {
        didInitialSeekRef.current = true;
        video.currentTime = Math.floor(targetSec);
      } else {
        didInitialSeekRef.current = true;
      }
      if (sessionRef.current?.autoplay) {
        void video.play().catch(() => {});
      }
    };

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 45,
      });
      hlsRef.current = hls;
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!destroyed) tryInitialSeek();
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal || destroyed) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredOnce) {
          recoveredOnce = true;
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        hlsRef.current = null;
        setDirectFailed(true);
        setPlayerMode('embed');
      });
      return () => {
        destroyed = true;
        hls.destroy();
        hlsRef.current = null;
      };
    }

    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = hlsUrl;
      const onLoadedMeta = () => {
        if (!destroyed) tryInitialSeek();
      };
      video.addEventListener('loadedmetadata', onLoadedMeta);
      return () => {
        destroyed = true;
        video.removeEventListener('loadedmetadata', onLoadedMeta);
        video.removeAttribute('src');
        video.load();
      };
    }

    setDirectFailed(true);
    setPlayerMode('embed');
    return undefined;
  }, [directStream?.hlsUrl, usingDirectPlayer]);

  // Load Offline MP4 blob URLs when playing an offline episode
  useEffect(() => {
    if (!usingOfflinePlayer || !activeOfflineMeta) {
      setOfflineVideoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setOfflineVttUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }

    let cancelled = false;
    let createdVideoUrl: string | null = null;
    let createdVttUrl: string | null = null;
    didInitialSeekRef.current = false;

    void getOfflineEpisodeBlob(activeOfflineMeta.key).then((blob) => {
      if (cancelled || !blob) return;
      createdVideoUrl = URL.createObjectURL(blob);
      setOfflineVideoUrl(createdVideoUrl);
      if (activeOfflineMeta.subtitleVtt) {
        createdVttUrl = URL.createObjectURL(new Blob([activeOfflineMeta.subtitleVtt], { type: 'text/vtt' }));
        setOfflineVttUrl(createdVttUrl);
      } else {
        setOfflineVttUrl(null);
      }
    });

    return () => {
      cancelled = true;
      if (createdVideoUrl) URL.revokeObjectURL(createdVideoUrl);
      if (createdVttUrl) URL.revokeObjectURL(createdVttUrl);
    };
  }, [usingOfflinePlayer, activeOfflineMeta?.key]);

  useEffect(() => {
    if (!session) return;
    setStartAtInput(String(session.startSeconds || 0));
    if (session.startSeconds >= 5) {
      setAutoSavedSeconds(session.startSeconds);
      if ((playerReadyRef.current || videoRef.current) && !didInitialSeekRef.current) {
        didInitialSeekRef.current = true;
        sendSeekCommand(session.startSeconds, 'mhc-hydrated-resume');
      }
    }
  }, [session?.startSeconds]);

  // Auto-skip Intro once per episode chapter when enabled
  useEffect(() => {
    if (!autoSkipIntro || !currentChapter || !session || !videoRef.current) return;
    const isIntro = /intro|opening|\bop\b/i.test(currentChapter.title) || currentChapter.start <= 180;
    if (!isIntro) return;
    const skipKey = `${session.anilistId}:${session.episode}:${currentChapter.start}`;
    if (autoSkippedKeysRef.current.has(skipKey)) return;
    autoSkippedKeysRef.current.add(skipKey);
    videoRef.current.currentTime = currentChapter.end;
    setVideoCurrentTime(currentChapter.end);
  }, [autoSkipIntro, currentChapter, session]);

  // Auto-preload next episode on Wi-Fi when enabled
  useEffect(() => {
    if (!autoPreloadNext || !session || !isOnline || !isWifiFriendlyForPreload()) return;
    const totalEps = loadedMedia?.episodes ?? tracked?.totalEpisodes ?? activeOfflineMeta?.totalEpisodes ?? 0;
    const nextEp = session.episode + 1;
    if (totalEps > 0 && nextEp > totalEps) return;
    const preloadKey = `${session.anilistId}:${nextEp}:${session.lang}`;
    if (preloadedKeysRef.current.has(preloadKey)) return;

    const timer = window.setTimeout(() => {
      if (!isWifiFriendlyForPreload()) return;
      preloadedKeysRef.current.add(preloadKey);
      const title =
        (loadedMedia && getDisplayTitle(loadedMedia)) ||
        tracked?.title ||
        activeOfflineMeta?.title ||
        `Anime #${session.anilistId}`;
      void enqueueBatchOfflineDownloads([
        {
          anilistId: session.anilistId,
          episode: nextEp,
          lang: session.lang,
          server: session.server,
          quality: preferredQuality,
          title,
          coverImage: loadedMedia?.coverImage.extraLarge || loadedMedia?.coverImage.large || tracked?.coverImage || '',
          bannerImage: loadedMedia?.bannerImage || tracked?.bannerImage || '',
          totalEpisodes: totalEps,
        },
      ]);
    }, 35_000);

    return () => window.clearTimeout(timer);
  }, [
    activeOfflineMeta?.totalEpisodes,
    autoPreloadNext,
    isOnline,
    loadedMedia,
    preferredQuality,
    session?.anilistId,
    session?.episode,
    session?.lang,
    session?.server,
    tracked,
  ]);

  // AniEmbed iframe postMessage bridge + page lifecycle flush
  useEffect(() => {
    if (!session) return;
    const flushPlayback = () => {
      const active = sessionRef.current;
      const cur = livePlaybackRef.current;
      if (active && cur && cur.anilistId === active.anilistId && cur.seconds >= 5) {
        void onSaveProgressRef.current?.(cur.anilistId, cur.episode, cur.seconds, cur.duration, true);
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://aniembed.se') return;
      const active = sessionRef.current;
      const msg = event.data as {
        source?: string;
        type?: string;
        name?: string;
        data?: {
          currentTime?: number;
          duration?: number;
          episode?: number;
          state?: { currentTime?: number; duration?: number; episode?: number };
        };
      } | null;
      if (!active || !msg || msg.source !== 'aniembed' || msg.type !== 'event') return;

      const payload = msg.name === 'command-result' ? msg.data?.state : msg.data;
      if (msg.name === 'ready') {
        playerReadyRef.current = true;
        const current = typeof payload?.currentTime === 'number' ? payload.currentTime : 0;
        if (!didInitialSeekRef.current && (active.startSeconds || 0) >= 5 && current < 2) {
          didInitialSeekRef.current = true;
          sendSeekCommand(active.startSeconds, 'mhc-auto-resume');
        } else {
          didInitialSeekRef.current = true;
        }
        return;
      }

      if (msg.name === 'ended') {
        livePlaybackRef.current = null;
        setAutoSavedSeconds(0);
        void onSaveProgressRef.current?.(active.anilistId, active.episode, 0, 0, true);
        if (
          active.autoplay &&
          hasNextEpisodeRef.current &&
          upNextCancelledForEpRef.current !== active.episode
        ) {
          setUpNextSeconds((prev) => (prev !== null && prev > 0 && prev <= 5 ? prev : 5));
        }
        return;
      }

      if (msg.name === 'next' && typeof payload?.episode === 'number' && payload.episode > 0) {
        const nextEp = Math.floor(payload.episode);
        if (nextEp !== active.episode) {
          livePlaybackRef.current = null;
          void onSaveProgressRef.current?.(active.anilistId, active.episode, 0, 0, true);
          onUpdateSessionRef.current({
            ...active,
            episode: nextEp,
            preferOffline: false,
            startSeconds: getSavedEpisodeSeconds(active.anilistId, nextEp, trackedRef.current),
          });
        }
        return;
      }

      if (msg.name === 'progress' || msg.name === 'pause' || msg.name === 'seeked' || msg.name === 'command-result') {
        if (!payload || typeof payload.currentTime !== 'number' || !Number.isFinite(payload.currentTime)) return;
        const evtEp =
          typeof payload.episode === 'number' && payload.episode > 0 ? Math.floor(payload.episode) : active.episode;
        const rawSec = Math.max(0, Math.floor(payload.currentTime));
        const dur =
          typeof payload.duration === 'number' && Number.isFinite(payload.duration)
            ? Math.max(0, Math.floor(payload.duration))
            : 0;

        if (dur > 60 && rawSec >= dur - 10) {
          livePlaybackRef.current = null;
          setAutoSavedSeconds(0);
          void onSaveProgressRef.current?.(active.anilistId, evtEp, 0, dur, true);
          return;
        }
        if (rawSec >= 5) {
          livePlaybackRef.current = { anilistId: active.anilistId, episode: evtEp, seconds: rawSec, duration: dur };
          setAutoSavedSeconds(rawSec);
          void onSaveProgressRef.current?.(
            active.anilistId,
            evtEp,
            rawSec,
            dur,
            msg.name === 'pause' || msg.name === 'seeked'
          );
        } else if (msg.name === 'seeked') {
          livePlaybackRef.current = null;
          setAutoSavedSeconds(0);
          void onSaveProgressRef.current?.(active.anilistId, evtEp, 0, dur, true);
        }
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (!videoRef.current) postBridgeCommand('getState', 'mhc-vis-flush');
        flushPlayback();
      }
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('pagehide', flushPlayback);
    window.addEventListener('beforeunload', flushPlayback);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('pagehide', flushPlayback);
      window.removeEventListener('beforeunload', flushPlayback);
      document.removeEventListener('visibilitychange', onVisibility);
      flushPlayback();
    };
  }, [session?.anilistId, session?.episode]);

  useEffect(() => {
    setNotesDraft(tracked?.notes || '');
  }, [tracked?.anilistId, tracked?.notes]);

  const activeTitle =
    (loadedMedia && getDisplayTitle(loadedMedia)) ||
    tracked?.title ||
    activeOfflineMeta?.title ||
    (session ? `Anime #${session.anilistId}` : '');
  const totalEpisodes = loadedMedia?.episodes ?? tracked?.totalEpisodes ?? activeOfflineMeta?.totalEpisodes ?? 0;
  const hasNextEpisode = Boolean(session && (totalEpisodes === 0 || session.episode < totalEpisodes));
  hasNextEpisodeRef.current = hasNextEpisode;
  const maxAiredEpisode = loadedMedia?.nextAiringEpisode
    ? Math.max(1, loadedMedia.nextAiringEpisode.episode - 1)
    : tracked?.nextAiringEpisode
      ? Math.max(1, tracked.nextAiringEpisode - 1)
      : 0;

  const episodeList = useMemo(() => {
    if (!session) return [];
    const upper =
      totalEpisodes > 0
        ? Math.min(totalEpisodes, Math.max(120, session.episode + 24))
        : Math.max(session.episode, maxAiredEpisode, 24);
    return Array.from({ length: upper }, (_, idx) => idx + 1);
  }, [maxAiredEpisode, session?.episode, totalEpisodes]);

  const displayedEpisodeList = useMemo(() => {
    if (!hideFiller || !episodeGuide?.hasFillerData || !session) return episodeList;
    return episodeList.filter(
      (ep) => ep === session.episode || episodeGuide.episodes?.[ep]?.fillerType !== 'filler'
    );
  }, [episodeGuide, episodeList, hideFiller, session?.episode]);

  const activeEpisodeMeta = session ? episodeGuide?.episodes?.[session.episode] : undefined;
  const nextEpNum = session ? session.episode + 1 : 0;
  const nextEpisodeMeta = session ? episodeGuide?.episodes?.[nextEpNum] : undefined;

  const providers = useMemo(
    () => (session && embedCheck ? (session.lang === 'dub' ? embedCheck.dubProviders : embedCheck.subProviders) || [] : []),
    [embedCheck, session?.lang]
  );

  const embedUrl = useMemo(() => {
    if (!session) return '';
    return buildAniEmbedUrl(
      session.anilistId,
      session.episode,
      session.lang,
      session.autoplay,
      session.startSeconds,
      session.server
    );
    // Keep embedUrl locked to streamIdentity so in-stream seeks never tear down the iframe
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamIdentity]);

  if (!session) {
    return (
      <ContinueWatchingView
        entries={entries}
        userName={userName}
        onWatchEntry={onWatchEntry}
        onWatchOffline={onWatchOffline}
        onGoDiscover={onGoDiscover}
      />
    );
  }

  const handleSelectEpisode = (ep: number) => {
    const bounded = totalEpisodes > 0 ? Math.max(1, Math.min(totalEpisodes, ep)) : Math.max(1, ep);
    recordRecentlyWatched(session.anilistId, bounded);
    onUpdateSession({
      ...session,
      episode: bounded,
      preferOffline: false,
      startSeconds: getSavedEpisodeSeconds(session.anilistId, bounded, tracked),
    });
  };

  const handleMarkWatchedAndNext = async () => {
    setUpNextSeconds(null);
    await onMarkEpisodeWatched(session.anilistId, session.episode, loadedMedia ?? undefined);
    if (totalEpisodes === 0 || session.episode < totalEpisodes) {
      const nextEp = session.episode + 1;
      onUpdateSession({
        ...session,
        episode: nextEp,
        preferOffline: false,
        startSeconds: getSavedEpisodeSeconds(session.anilistId, nextEp, tracked),
      });
    }
  };
  handleMarkWatchedAndNextRef.current = handleMarkWatchedAndNext;

  const handleStartDownload = async () => {
    if (!isOnline) {
      setLocalDlError('Connect to the internet to download this episode.');
      return;
    }
    setLocalDlError(null);
    setBatchNotice(null);
    try {
      await startOfflineEpisodeDownload({
        anilistId: session.anilistId,
        episode: session.episode,
        lang: session.lang,
        server: session.server,
        quality: preferredQuality,
        title: activeTitle,
        coverImage: loadedMedia?.coverImage.extraLarge || loadedMedia?.coverImage.large || tracked?.coverImage || '',
        bannerImage: loadedMedia?.bannerImage || tracked?.bannerImage || '',
        totalEpisodes,
      });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setLocalDlError(err instanceof Error ? err.message : 'Download failed. Please try again.');
      }
    }
  };

  const handleBatchDownload = async (count: number) => {
    if (!isOnline) {
      setLocalDlError('Connect to the internet to queue offline episodes.');
      return;
    }
    setLocalDlError(null);
    const startEp = session.episode;
    const upperBound = totalEpisodes > 0 ? Math.min(totalEpisodes, startEp + count - 1) : startEp + count - 1;
    const batchItems = [];
    for (let ep = startEp; ep <= upperBound; ep += 1) {
      batchItems.push({
        anilistId: session.anilistId,
        episode: ep,
        lang: session.lang,
        server: session.server,
        quality: preferredQuality,
        title: activeTitle,
        coverImage: loadedMedia?.coverImage.extraLarge || loadedMedia?.coverImage.large || tracked?.coverImage || '',
        bannerImage: loadedMedia?.bannerImage || tracked?.bannerImage || '',
        totalEpisodes,
      });
    }
    const added = await enqueueBatchOfflineDownloads(batchItems);
    setBatchNotice(
      added > 0
        ? `Queued ${added} ${added === 1 ? 'episode' : 'episodes'} for offline download.`
        : 'Those episodes are already downloaded or queued.'
    );
  };

  const handleVideoTimeUpdate = (flushNow = false) => {
    const vid = videoRef.current;
    if (!vid || !Number.isFinite(vid.currentTime)) return;
    const rawSec = Math.max(0, Math.floor(vid.currentTime));
    setVideoCurrentTime(rawSec);
    const dur = Number.isFinite(vid.duration) ? Math.max(0, Math.floor(vid.duration)) : 0;

    if (
      session.autoplay &&
      hasNextEpisode &&
      upNextCancelledForEp !== session.episode &&
      dur > 60 &&
      dur - rawSec > 0 &&
      dur - rawSec <= 10
    ) {
      const remaining = Math.max(1, Math.min(10, Math.ceil(dur - rawSec)));
      setUpNextSeconds((prev) => (prev === null ? remaining : Math.min(prev, remaining)));
    } else if (dur > 60 && dur - rawSec > 12) {
      setUpNextSeconds(null);
    }

    if (dur > 60 && rawSec >= dur - 10) {
      livePlaybackRef.current = null;
      setAutoSavedSeconds(0);
      void onSaveProgressRef.current?.(session.anilistId, session.episode, 0, dur, true);
      return;
    }
    if (rawSec >= 5) {
      livePlaybackRef.current = { anilistId: session.anilistId, episode: session.episode, seconds: rawSec, duration: dur };
      setAutoSavedSeconds(rawSec);
      const now = Date.now();
      if (flushNow || now - lastVideoFlushMsRef.current >= 4500) {
        lastVideoFlushMsRef.current = now;
        void onSaveProgressRef.current?.(session.anilistId, session.episode, rawSec, dur, flushNow);
      }
    } else if (flushNow) {
      livePlaybackRef.current = null;
      setAutoSavedSeconds(0);
      void onSaveProgressRef.current?.(session.anilistId, session.episode, 0, dur, true);
    }
  };

  const handleSkipChapter = () => {
    if (!currentChapter || !videoRef.current) return;
    const target = Math.max(0, currentChapter.end);
    videoRef.current.currentTime = target;
    setVideoCurrentTime(target);
  };

  const handleSaveNotes = async () => {
    if (!tracked) return;
    await onUpdateEntry({ ...tracked, notes: notesDraft.slice(0, 1000) });
    setNotesSaved(true);
    setTimeout(() => setNotesSaved(false), 1800);
  };

  const handleOpenRelated = async (targetId: number) => {
    const trackedRel = entryMap.get(targetId);
    if (trackedRel) {
      onWatchEntry(trackedRel, getNextEpisodeForEntry(trackedRel));
      return;
    }
    try {
      const relMedia = await fetchAnimeById(targetId);
      if (onWatchMedia) {
        onWatchMedia(relMedia, 1);
      } else {
        onUpdateSession({
          anilistId: relMedia.id,
          episode: 1,
          lang: session.lang,
          autoplay: session.autoplay,
          startSeconds: 0,
          media: relMedia,
        });
      }
    } catch {
      onUpdateSession({
        anilistId: targetId,
        episode: 1,
        lang: session.lang,
        autoplay: session.autoplay,
        startSeconds: 0,
      });
    }
  };

  const showUnavailable =
    isOnline &&
    !usingOfflinePlayer &&
    !usingDirectPlayer &&
    !loadingDirect &&
    !checkingEmbed &&
    embedCheck &&
    !embedCheck.available &&
    !forceLoadIframe &&
    !embedCheck.error?.includes('403');
  const currentSeconds = livePlaybackRef.current?.seconds || session.startSeconds || 0;
  const malId = loadedMedia?.idMal || tracked?.malId;
  const displayedDlError =
    localDlError || (downloadError && downloadError.key === exactOfflineKey ? downloadError.message : null);
  const downloadPct =
    activeDownloadTask && activeDownloadTask.totalSegments > 0
      ? Math.min(99, Math.round((activeDownloadTask.completedSegments / activeDownloadTask.totalSegments) * 100))
      : 0;
  const remainingCount = totalEpisodes > 0 ? Math.max(0, totalEpisodes - session.episode + 1) : 10;

  const showUpNextOverlay =
    upNextSeconds !== null &&
    session.autoplay &&
    hasNextEpisode &&
    upNextCancelledForEp !== session.episode;

  const upNextOverlay = showUpNextOverlay ? (
    <div className="absolute bottom-14 right-4 z-30 w-72 max-w-[calc(100%-2rem)] bg-[#0F1722]/95 border border-[#79AC30] dark:border-[#D4911E] rounded-lg p-3 shadow-xl text-white space-y-2 backdrop-blur-xs">
      <div className="flex items-start gap-2.5">
        <div className="w-10 h-14 shrink-0 border border-[#34506E] overflow-hidden bg-[#131E2C]">
          <AnimePoster
            src={
              loadedMedia?.coverImage.large ||
              loadedMedia?.coverImage.extraLarge ||
              tracked?.coverImage ||
              activeOfflineMeta?.coverImage ||
              ''
            }
            alt={activeTitle}
            className="w-full h-full"
          />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#FFE27D] tabular-nums">
            Up Next in {upNextSeconds}s
          </p>
          <p className="text-xs font-bold text-white truncate">
            Episode {nextEpNum}
            {nextEpisodeMeta?.title ? ` · ${nextEpisodeMeta.title}` : ''}
          </p>
          {nextEpisodeMeta?.fillerType && nextEpisodeMeta.fillerType !== 'canon' && (
            <span
              className={`mt-1 inline-block px-1.5 py-0.5 text-[10px] font-bold border rounded-xs ${
                FILLER_META[nextEpisodeMeta.fillerType].badgeCls
              }`}
            >
              {FILLER_META[nextEpisodeMeta.fillerType].label}
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void handleMarkWatchedAndNext()}
          className={`flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-bold ${BTN_GOLD}`}
        >
          <Play className="w-3 h-3 fill-current" />
          Play Now
        </button>
        <button
          type="button"
          onClick={() => {
            setUpNextCancelledForEp(session.episode);
            setUpNextSeconds(null);
          }}
          className={`px-2.5 py-1.5 text-xs font-bold ${BTN_SILVER}`}
        >
          Cancel
        </button>
      </div>
    </div>
  ) : null;

  const handleVideoEnded = () => {
    livePlaybackRef.current = null;
    setAutoSavedSeconds(0);
    const dur =
      videoRef.current && Number.isFinite(videoRef.current.duration)
        ? Math.floor(videoRef.current.duration)
        : 0;
    void onSaveProgressRef.current?.(session.anilistId, session.episode, 0, dur, true);
    if (session.autoplay && hasNextEpisode && upNextCancelledForEp !== session.episode) {
      setUpNextSeconds((prev) => (prev !== null && prev > 0 && prev <= 5 ? prev : 5));
    }
  };

  return (
    <div className="space-y-5">
      {/* Player Header Controls */}
      <section className="border-b border-[#C5D5E5] dark:border-[#2A425C] pb-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onUpdateSession(null)}
              className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold shadow-xs whitespace-nowrap ${BTN_SILVER}`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Theater Menu
            </button>
            {onBack && backLabel && backLabel !== 'Theater Menu' && backLabel !== 'Theater Stream' && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] text-[#004C99] dark:text-[#7CC4FA] rounded-xs hover:brightness-105 whitespace-nowrap"
              >
                <ArrowLeft className="w-3 h-3" />
                Back to {backLabel}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-[#4C5F73] dark:text-[#93ADC7]">
            <span className="font-bold text-[#1E4770] dark:text-[#7CC4FA]">
              {usingOfflinePlayer
                ? 'Offline Player'
                : usingDirectPlayer
                  ? `Direct Stream${directStream?.quality ? ` (${directStream.quality})` : ''}`
                  : 'AniEmbed Fallback'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">AniList #{session.anilistId}</span>
            {malId ? (
              <>
                <span aria-hidden="true">·</span>
                <a
                  href={`https://myanimelist.net/anime/${malId}`}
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
              Episode {session.episode}
              {totalEpisodes > 0 ? ` / ${totalEpisodes}` : ''}
            </span>
            {tracked && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-bold text-[#1F6B2E] dark:text-emerald-400">
                  {WATCH_STATUS_LABELS[tracked.watchStatus]}
                </span>
              </>
            )}
          </div>
          <h1 className="mt-1 text-xl sm:text-2xl font-bold text-[#111111] dark:text-white truncate">
            {loadingMedia && !activeTitle ? 'Loading title...' : activeTitle}
          </h1>
          {(activeEpisodeMeta?.title || activeEpisodeMeta?.fillerType) && (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
              {activeEpisodeMeta.title && (
                <span className="font-medium text-[#24374A] dark:text-[#C7DAEE] truncate max-w-xl">
                  Ep {session.episode}: {activeEpisodeMeta.title}
                </span>
              )}
              {activeEpisodeMeta.fillerType && (
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-bold border rounded-xs uppercase tracking-wide ${
                    FILLER_META[activeEpisodeMeta.fillerType].badgeCls
                  }`}
                >
                  {FILLER_META[activeEpisodeMeta.fillerType].label}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isOnline && (
            <div className={SEG_GROUP} role="group" aria-label="Playback mode">
              <button
                type="button"
                onClick={() => {
                  setDirectFailed(false);
                  setPlayerMode('direct');
                  onUpdateSession({ ...session, preferOffline: false, startSeconds: currentSeconds });
                }}
                className={segBtn(!usingOfflinePlayer && playerMode === 'direct' && !directFailed)}
              >
                Direct
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlayerMode('embed');
                  onUpdateSession({ ...session, preferOffline: false, startSeconds: currentSeconds });
                }}
                className={segBtn(!usingOfflinePlayer && (playerMode === 'embed' || directFailed))}
              >
                Embed
              </button>
              {activeOfflineMeta && (
                <button
                  type="button"
                  onClick={() => {
                    setPlayerMode('offline');
                    onUpdateSession({ ...session, preferOffline: true, startSeconds: currentSeconds });
                  }}
                  className={segBtn(usingOfflinePlayer)}
                >
                  Offline
                </button>
              )}
            </div>
          )}

          {!usingOfflinePlayer && isOnline && (
            <select
              value={preferredQuality}
              onChange={(e) => {
                const nextQuality = e.target.value as VideoQuality;
                void onUpdatePreferences?.({ preferredQuality: nextQuality });
              }}
              aria-label="Preferred stream and download quality"
              className={`px-2 py-1.5 text-xs font-bold ${INPUT_CLS}`}
            >
              {QUALITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          {!usingOfflinePlayer && providers.length > 0 && (
            <div className={SEG_GROUP} role="group" aria-label="Stream server">
              <button
                type="button"
                onClick={() => onUpdateSession({ ...session, server: undefined, startSeconds: currentSeconds })}
                className={segBtn(!session.server || session.server === 'auto')}
              >
                Auto
              </button>
              {providers.map((prov, index) => (
                <button
                  key={prov.id}
                  type="button"
                  title={prov.tip || `Channel ${index + 1}`}
                  onClick={() => onUpdateSession({ ...session, server: prov.id, startSeconds: currentSeconds })}
                  className={segBtn(session.server === prov.id)}
                >
                  Ch {index + 1}
                </button>
              ))}
            </div>
          )}

          <div className={SEG_GROUP}>
            {(['sub', 'dub'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() =>
                  onUpdateSession({
                    ...session,
                    lang,
                    preferOffline: false,
                    startSeconds: currentSeconds,
                  })
                }
                className={segBtn(session.lang === lang)}
              >
                {lang === 'sub' ? 'Sub' : 'Dub'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onUpdateSession({ ...session, autoplay: !session.autoplay })}
            className={`px-3 py-1.5 text-xs font-bold border rounded-xs whitespace-nowrap shrink-0 ${
              session.autoplay
                ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30] dark:border-[#5D8C22]'
                : BTN_SILVER
            }`}
          >
            Autoplay: {session.autoplay ? 'On' : 'Off'}
          </button>

          {!usingOfflinePlayer && (
            <>
              <button
                type="button"
                onClick={() => {
                  setDirectFailed(false);
                  setReloadNonce((n) => n + 1);
                }}
                title="Reload stream"
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reload
              </button>

              <a
                href={`https://aniembed.se/e/${session.anilistId}/${session.episode}`}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 text-[#004C99] dark:text-[#7CC4FA] ${BTN_SILVER}`}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                aniembed.se
              </a>
            </>
          )}
        </div>
      </section>

      {/* Widescreen Player (Ad-Free Direct HLS, Offline MP4, or Embed Fallback) */}
      <section className="border border-[#6D9BC7] dark:border-[#34506E] bg-[#D6E2EE] dark:bg-[#131E2C] overflow-hidden">
        <div className="p-2 sm:p-3 bg-[linear-gradient(180deg,#253447_0%,#141E2B_100%)] dark:bg-[linear-gradient(180deg,#15202E_0%,#0A1018_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),inset_0_-1px_0_rgba(0,0,0,0.45)]">
          {usingOfflinePlayer && activeOfflineMeta ? (
            <div className="aspect-video w-full relative rounded-xl overflow-hidden bg-black ring-1 ring-[#4B6B8F]/75 dark:ring-[#2E4968] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06),0_2px_10px_rgba(0,0,0,0.5)]">
              {offlineVideoUrl ? (
                <>
                  <video
                    ref={videoRef}
                    key={activeOfflineMeta.key}
                    src={offlineVideoUrl}
                    controls
                    playsInline
                    autoPlay={session.autoplay}
                    onLoadedMetadata={() => {
                      if (!didInitialSeekRef.current && (session.startSeconds || 0) >= 5 && videoRef.current) {
                        didInitialSeekRef.current = true;
                        videoRef.current.currentTime = Math.floor(session.startSeconds);
                      }
                    }}
                    onTimeUpdate={() => handleVideoTimeUpdate(false)}
                    onPause={() => handleVideoTimeUpdate(true)}
                    onSeeked={() => handleVideoTimeUpdate(true)}
                    onEnded={handleVideoEnded}
                    className="w-full h-full bg-black"
                  >
                    {offlineVttUrl && (
                      <track
                        kind="subtitles"
                        src={offlineVttUrl}
                        srcLang="en"
                        label={activeOfflineMeta.subtitleLabel || 'English'}
                        default
                      />
                    )}
                  </video>
                  {currentChapter && !showUpNextOverlay && (
                    <button
                      type="button"
                      onClick={handleSkipChapter}
                      className={`absolute bottom-14 right-4 z-20 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold shadow-lg ${BTN_GOLD}`}
                    >
                      <FastForward className="w-3.5 h-3.5" />
                      Skip {currentChapter.title}
                    </button>
                  )}
                  {upNextOverlay}
                </>
              ) : (
                <div className="w-full h-full flex items-center justify-center text-xs text-white/80">
                  Loading offline video...
                </div>
              )}
            </div>
          ) : !isOnline ? (
            <div className="aspect-video w-full rounded-xl overflow-hidden ring-1 ring-[#5B7D9E]/60 dark:ring-[#2E4866] bg-[#EEF4FA] dark:bg-[#131E2C] flex flex-col items-center justify-center p-6 sm:p-10 text-center">
              <WifiOff className="w-8 h-8 text-[#B45309] dark:text-amber-400 mb-3" />
              <h2 className="text-lg sm:text-xl font-bold text-[#1E4770] dark:text-white">
                You are currently offline
              </h2>
              <p className="mt-2 text-xs sm:text-sm text-[#4C5F73] dark:text-[#93ADC7] max-w-md leading-relaxed">
                Episode {session.episode} ({session.lang.toUpperCase()}) has not been downloaded to this device yet.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                {showOfflineMatches.map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => onWatchOffline?.(m)}
                    className={`px-4 py-2 text-xs font-bold ${BTN_GOLD}`}
                  >
                    Play Downloaded Ep {m.episode} ({m.lang.toUpperCase()})
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => onUpdateSession(null)}
                  className={`px-4 py-2 text-xs font-bold ${BTN_SILVER}`}
                >
                  Back to Offline Library
                </button>
              </div>
            </div>
          ) : usingDirectPlayer ? (
            <div className="aspect-video w-full relative rounded-xl overflow-hidden bg-black ring-1 ring-[#4B6B8F]/75 dark:ring-[#2E4968] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06),0_2px_10px_rgba(0,0,0,0.5)]">
              {loadingDirect || !directStream?.hlsUrl ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-center p-6">
                  <div className="w-7 h-7 border-2 border-[#7CC4FA] border-t-transparent rounded-full animate-spin" />
                  <p className="text-xs font-bold text-white/85">
                    Loading ad-free direct stream ({preferredQuality === 'auto' ? 'Auto' : preferredQuality})...
                  </p>
                  <button
                    type="button"
                    onClick={() => setPlayerMode('embed')}
                    className="text-xs font-bold text-[#FFE27D] underline"
                  >
                    Switch to Embed player instead
                  </button>
                </div>
              ) : (
                <>
                  <video
                    ref={videoRef}
                    key={`${streamIdentity}:${directStream.provider}`}
                    controls
                    playsInline
                    onTimeUpdate={() => handleVideoTimeUpdate(false)}
                    onPause={() => handleVideoTimeUpdate(true)}
                    onSeeked={() => handleVideoTimeUpdate(true)}
                    onEnded={handleVideoEnded}
                    className="w-full h-full bg-black"
                  >
                    {directStream.subtitle?.url && (
                      <track
                        kind="subtitles"
                        src={directStream.subtitle.url}
                        srcLang={directStream.subtitle.lang || 'en'}
                        label={directStream.subtitle.label || 'English'}
                        default
                      />
                    )}
                  </video>
                  {currentChapter && !showUpNextOverlay && (
                    <button
                      type="button"
                      onClick={handleSkipChapter}
                      className={`absolute bottom-14 right-4 z-20 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold shadow-lg ${BTN_GOLD}`}
                    >
                      <FastForward className="w-3.5 h-3.5" />
                      Skip {currentChapter.title}
                    </button>
                  )}
                  {upNextOverlay}
                </>
              )}
            </div>
          ) : showUnavailable ? (
            <div className="aspect-video w-full rounded-xl overflow-hidden ring-1 ring-[#5B7D9E]/60 dark:ring-[#2E4866] bg-[#EEF4FA] dark:bg-[#131E2C] flex flex-col items-center justify-center p-6 sm:p-10 text-center">
              <AlertCircle className="w-8 h-8 text-[#B45309] dark:text-amber-400 mb-3" />
              <h2 className="text-lg sm:text-xl font-bold text-[#1E4770] dark:text-white">
                Episode {session.episode} is unavailable on AniEmbed
              </h2>
              <p className="mt-2 text-xs sm:text-sm text-[#4C5F73] dark:text-[#93ADC7] max-w-md leading-relaxed">
                {embedCheck?.error === 'API responded with 404'
                  ? `AniEmbed does not currently have Episode ${session.episode} indexed for AniList #${session.anilistId}. This happens when an episode has not aired yet or the title is not in AniEmbed's catalog.`
                  : embedCheck?.error || 'AniEmbed could not resolve a stream for this episode.'}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                {session.episode > 1 && (
                  <button
                    type="button"
                    onClick={() => handleSelectEpisode(session.episode - 1)}
                    className={`px-4 py-2 text-xs font-bold ${BTN_GOLD}`}
                  >
                    Try Episode {session.episode - 1}
                  </button>
                )}
                {session.episode > 2 && (
                  <button
                    type="button"
                    onClick={() => handleSelectEpisode(1)}
                    className={`px-4 py-2 text-xs font-bold ${BTN_SILVER}`}
                  >
                    Try Episode 1
                  </button>
                )}
                <button type="button" onClick={onGoDiscover} className={`px-4 py-2 text-xs font-bold ${BTN_SILVER}`}>
                  Browse Live on AniEmbed
                </button>
                <button
                  type="button"
                  onClick={() => setForceLoadIframe(true)}
                  className="px-4 py-2 text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] underline"
                >
                  Load player anyway
                </button>
              </div>
            </div>
          ) : (
            <div className="aspect-video w-full relative rounded-xl overflow-hidden bg-black ring-1 ring-[#4B6B8F]/75 dark:ring-[#2E4968] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06),0_2px_10px_rgba(0,0,0,0.5)]">
              <iframe
                ref={iframeRef}
                key={streamIdentity}
                src={embedUrl}
                title={`${activeTitle} Episode ${session.episode}`}
                className="w-full h-full border-0"
                allowFullScreen
                allow="autoplay; fullscreen; picture-in-picture"
                referrerPolicy="origin"
                onLoad={() => {
                  if (!iframeLoadedOnceRef.current) {
                    iframeLoadedOnceRef.current = true;
                    return;
                  }
                  if (playerReadyRef.current || Date.now() - iframeMountMsRef.current > 3500) {
                    setReloadNonce((n) => n + 1);
                  }
                }}
                sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
              />
              {upNextOverlay}
            </div>
          )}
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
                clearOfflineDownloadError();
              }}
              className="underline font-bold shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Watch Progress & Batch Offline Bar */}
        <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border-t border-[#9EB6CE] dark:border-[#2E4866] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleSelectEpisode(session.episode - 1)}
              disabled={session.episode <= 1}
              className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold disabled:opacity-35 whitespace-nowrap shrink-0 ${BTN_SILVER}`}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev Ep
            </button>
            <span className="px-2 text-xs font-bold tabular-nums text-[#1A2430] dark:text-[#E6EEF6] whitespace-nowrap">
              Ep {session.episode}
              {totalEpisodes > 0 ? ` / ${totalEpisodes}` : ''}
            </span>
            <button
              type="button"
              onClick={() => handleSelectEpisode(session.episode + 1)}
              disabled={totalEpisodes > 0 && session.episode >= totalEpisodes}
              className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold disabled:opacity-35 whitespace-nowrap shrink-0 ${BTN_SILVER}`}
            >
              Next Ep
              <ChevronRight className="w-3.5 h-3.5" />
            </button>

            {activeDownloadTask ? (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold bg-[#FFF7E0] dark:bg-[#2A2008] border border-[#D4911E] text-[#2F1D00] dark:text-[#FFE27D] rounded-xs whitespace-nowrap">
                <span className="tabular-nums">
                  {activeDownloadTask.phase === 'resolving'
                    ? 'Preparing...'
                    : activeDownloadTask.phase === 'packing'
                      ? 'Building MP4...'
                      : activeDownloadTask.phase === 'saving'
                        ? 'Saving...'
                        : `Downloading ${downloadPct}% (${formatByteSize(activeDownloadTask.bytesDownloaded)})`}
                </span>
                <button
                  type="button"
                  onClick={() => cancelOfflineDownload(activeDownloadTask.key)}
                  aria-label="Cancel download"
                  title="Cancel download"
                  className="p-0.5 hover:text-[#B91C1C]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : activeOfflineMeta ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPlayerMode((m) => (m === 'offline' && isOnline ? 'direct' : 'offline'))}
                  title={
                    usingOfflinePlayer
                      ? `Playing saved offline MP4 (${formatByteSize(activeOfflineMeta.byteSize)})`
                      : `Switch to saved offline MP4 (${formatByteSize(activeOfflineMeta.byteSize)})`
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 ${
                    usingOfflinePlayer ? BTN_GREEN : BTN_SILVER
                  }`}
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  {usingOfflinePlayer ? `Offline (${formatByteSize(activeOfflineMeta.byteSize)})` : 'Play Offline'}
                </button>
                <button
                  type="button"
                  onClick={() => void exportOfflineMp4File(activeOfflineMeta)}
                  title="Save MP4 video file to your device"
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
                >
                  <Download className="w-3.5 h-3.5" />
                  Save .mp4
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void deleteOfflineEpisode(activeOfflineMeta.key);
                    setPlayerMode('direct');
                  }}
                  title="Delete offline copy from device"
                  aria-label="Delete offline episode"
                  className={`p-1.5 text-[#991B1B] dark:text-rose-400 whitespace-nowrap shrink-0 ${BTN_SILVER}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartDownload()}
                disabled={!isOnline}
                title="Download episode to watch offline without internet or ads"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold disabled:opacity-40 whitespace-nowrap shrink-0 ${BTN_SILVER}`}
              >
                <Download className="w-3.5 h-3.5 text-[#004C99] dark:text-[#7CC4FA]" />
                Download Ep
              </button>
            )}

            {isOnline && remainingCount > 1 && (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleBatchDownload(3)}
                  title="Queue current and next 2 episodes for offline download"
                  className={`px-2 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
                >
                  + Next 3
                </button>
                {remainingCount >= 5 && (
                  <button
                    type="button"
                    onClick={() => void handleBatchDownload(5)}
                    title="Queue current and next 4 episodes for offline download"
                    className={`px-2 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
                  >
                    + Next 5
                  </button>
                )}
              </div>
            )}

            {downloadQueue.length > 0 && (
              <span className="text-[11px] font-bold text-[#1E4770] dark:text-[#7CC4FA] tabular-nums whitespace-nowrap">
                ({downloadQueue.length} queued)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {autoSavedSeconds >= 5 && (
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold tabular-nums text-[#1F6B2E] dark:text-emerald-400">
                <span>Saved {formatTimestamp(autoSavedSeconds)}</span>
                <button
                  type="button"
                  onClick={() => {
                    livePlaybackRef.current = null;
                    setAutoSavedSeconds(0);
                    setStartAtInput('0');
                    sendSeekCommand(0, 'mhc-reset');
                    void onSavePlaybackProgress?.(session.anilistId, session.episode, 0, 0, true);
                    onUpdateSession({ ...session, startSeconds: 0 });
                  }}
                  title="Reset episode progress to 0:00"
                  className="text-[#004C99] dark:text-[#7CC4FA] underline"
                >
                  Reset
                </button>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const secs = Math.max(0, Math.floor(Number(startAtInput) || 0));
                didInitialSeekRef.current = true;
                setAutoSavedSeconds(secs);
                if (videoRef.current || playerReadyRef.current) sendSeekCommand(secs, 'mhc-manual-seek');
                else setReloadNonce((n) => n + 1);
                void onSavePlaybackProgress?.(session.anilistId, session.episode, secs, 0, true);
                onUpdateSession({ ...session, startSeconds: secs });
              }}
              className="flex items-center gap-1.5"
            >
              <label htmlFor="start-sec" className="text-xs font-bold text-[#355A82] dark:text-[#93ADC7] whitespace-nowrap">
                Start (s):
              </label>
              <input
                id="start-sec"
                type="number"
                min={0}
                value={startAtInput}
                onChange={(e) => setStartAtInput(e.target.value)}
                className={`w-20 px-2 py-1 text-xs font-bold tabular-nums ${INPUT_CLS}`}
              />
              <button type="submit" className={`px-2.5 py-1 text-xs font-bold ${BTN_SILVER}`}>
                Seek
              </button>
            </form>

            {!tracked && loadedMedia && (
              <button
                type="button"
                onClick={() => void onTrackMedia(loadedMedia, 'plan_to_watch')}
                className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
              >
                <Plus className="w-3.5 h-3.5" />
                Save to Watchlist
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleMarkWatchedAndNext()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold whitespace-nowrap shrink-0 ${BTN_GOLD}`}
            >
              <Check className="w-3.5 h-3.5" />
              {totalEpisodes > 0 && session.episode >= totalEpisodes
                ? `Mark Ep ${session.episode} Completed`
                : `Mark Ep ${session.episode} Watched & Next`}
            </button>
          </div>
        </div>
      </section>

      {/* Episode Picker */}
      <section className="border border-[#9AB0C6] dark:border-[#2E4866]">
        <div className={`${PANEL_HEADER} px-4 py-2 flex flex-wrap items-center justify-between gap-3`}>
          <div>
            <h2 className="text-sm font-bold">Episodes</h2>
            <p className="text-[11px] text-[#DCE7F2] dark:text-[#93ADC7]">
              {tracked ? `Logged through episode ${tracked.currentEpisode}` : 'Select an episode to stream or play offline'}
              {episodeGuide?.hasFillerData && episodeGuide.fillerCount > 0
                ? ` · ${episodeGuide.fillerCount} filler${episodeGuide.mixedCount > 0 ? `, ${episodeGuide.mixedCount} mixed` : ''}`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {episodeGuide?.hasFillerData && episodeGuide.fillerCount > 0 && (
              <button
                type="button"
                onClick={() => setHideFiller((v) => !v)}
                aria-pressed={hideFiller}
                className={`px-2.5 py-1 text-xs font-bold border rounded-xs whitespace-nowrap ${
                  hideFiller
                    ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] border-[#B5720C]'
                    : 'bg-[#EEF4FA] dark:bg-[#131E2C] text-[#1E4770] dark:text-[#C7DAEE] border-[#9FB4C9] dark:border-[#2E4866]'
                }`}
              >
                {hideFiller ? 'Showing Canon Only' : `Hide Filler (${episodeGuide.fillerCount})`}
              </button>
            )}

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
                handleSelectEpisode(Math.max(1, Number(jumpEpisodeInput) || 1));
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
          {episodeGuide?.hasFillerData && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#4C5F73] dark:text-[#93ADC7]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#15803D] dark:bg-emerald-400" />
                Offline
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#DC2626] dark:bg-rose-400" />
                Filler
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#D97706] dark:bg-amber-400" />
                Mixed Canon/Filler
              </span>
            </div>
          )}

          {episodeViewMode === 'titles' ? (
            <div className="max-h-72 overflow-y-auto border border-[#C5D5E5] dark:border-[#2E4866] divide-y divide-[#D7E1EC] dark:divide-[#213347]">
              {displayedEpisodeList.map((ep) => {
                const isPlaying = ep === session.episode;
                const isWatched = tracked ? ep <= tracked.currentEpisode : false;
                const isSavedOffline = offlineEpNumbers.has(ep);
                const guideItem = episodeGuide?.episodes?.[ep];
                const fType = guideItem?.fillerType;
                return (
                  <button
                    key={ep}
                    type="button"
                    onClick={() => handleSelectEpisode(ep)}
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
                      {fType && (
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-bold border rounded-xs ${FILLER_META[fType].badgeCls}`}
                        >
                          {FILLER_META[fType].label}
                        </span>
                      )}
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
              {displayedEpisodeList.map((ep) => {
                const isPlaying = ep === session.episode;
                const isWatched = tracked ? ep <= tracked.currentEpisode : false;
                const isSavedOffline = offlineEpNumbers.has(ep);
                const guideItem = episodeGuide?.episodes?.[ep];
                const fType = guideItem?.fillerType;
                const tooltipParts = [`Episode ${ep}`];
                if (guideItem?.title) tooltipParts.push(guideItem.title);
                if (fType) tooltipParts.push(`[${FILLER_META[fType].label}]`);
                if (isSavedOffline) tooltipParts.push('(Saved Offline)');

                return (
                  <button
                    key={ep}
                    type="button"
                    onClick={() => handleSelectEpisode(ep)}
                    title={tooltipParts.join(' · ')}
                    className={`relative py-1.5 text-xs font-bold tabular-nums border rounded-xs transition-colors ${
                      isPlaying
                        ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] border-[#B5720C] text-[#2F1D00]'
                        : isWatched
                          ? fType === 'filler'
                            ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#FCA5A5] dark:border-rose-700/70'
                            : 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30] dark:border-[#5D8C22]'
                          : fType === 'filler'
                            ? 'bg-[#FEF2F2] dark:bg-rose-950/35 text-[#991B1B] dark:text-rose-300 border-[#FCA5A5] dark:border-rose-700/70 hover:border-[#EF4444]'
                            : fType === 'mixed'
                              ? 'bg-[#FFF7E0] dark:bg-[#2A2008] text-[#92400E] dark:text-amber-300 border-[#D4911E] dark:border-amber-600/70 hover:border-[#B5720C]'
                              : 'bg-[#F4F8FC] dark:bg-[#131E2C] text-[#1E4770] dark:text-[#C7DAEE] border-[#B8C9DA] dark:border-[#2E4866] hover:border-[#4982B8]'
                    }`}
                  >
                    {ep}
                    {(fType === 'filler' || fType === 'mixed') && (
                      <span
                        aria-label={FILLER_META[fType].label}
                        className={`absolute top-0.5 left-0.5 w-1.5 h-1.5 rounded-full ${
                          fType === 'filler'
                            ? 'bg-[#DC2626] dark:bg-rose-400'
                            : 'bg-[#D97706] dark:bg-amber-400'
                        }`}
                      />
                    )}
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

      {/* Series Info, Franchise Navigator & Notes */}
      <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFD] dark:bg-[#131E2C] p-4 space-y-4">
        <div className="flex items-start gap-4">
          <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
            <AnimePoster
              src={loadedMedia?.coverImage.extraLarge || loadedMedia?.coverImage.large || tracked?.coverImage || activeOfflineMeta?.coverImage || ''}
              alt={activeTitle}
              className="w-16 h-24"
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <h2 className="text-base font-bold text-[#004C99] dark:text-[#7CC4FA]">{activeTitle}</h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#4C5F73] dark:text-[#93ADC7]">
              <span>{loadedMedia?.format || tracked?.format || 'TV'}</span>
              {loadedMedia?.seasonYear && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{loadedMedia.seasonYear}</span>
                </>
              )}
              {loadedMedia?.averageScore && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums font-bold text-[#B45309] dark:text-amber-400">
                    {loadedMedia.averageScore}%
                  </span>
                </>
              )}
              {loadedMedia?.studios?.nodes?.[0]?.name && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{loadedMedia.studios.nodes[0].name}</span>
                </>
              )}
            </div>
            {(loadedMedia?.genres?.length || tracked?.genres?.length) ? (
              <p className="text-[11px] text-[#5D738A] dark:text-[#7A96B3]">
                {(loadedMedia?.genres || tracked?.genres || []).slice(0, 6).join(' · ')}
              </p>
            ) : null}
            {loadedMedia?.description && (
              <p className="text-xs text-[#24374A] dark:text-[#C7DAEE] line-clamp-3 leading-relaxed pt-1">
                {stripHtmlTags(loadedMedia.description)}
              </p>
            )}
          </div>
        </div>

        {connectedRelations.length > 0 && (
          <div className="pt-3 border-t border-[#C5D5E5] dark:border-[#2A425C] space-y-2.5">
            <div className="flex items-center gap-1.5">
              <Film className="w-3.5 h-3.5 text-[#1E4770] dark:text-[#7CC4FA]" />
              <h3 className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA]">
                Connected Seasons &amp; Movies ({connectedRelations.length})
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {connectedRelations.slice(0, 9).map((rel) => {
                const relTitle = rel.node.title.english || rel.node.title.romaji || rel.node.title.native || `Anime #${rel.node.id}`;
                const relTracked = entryMap.get(rel.node.id);
                return (
                  <button
                    key={rel.node.id}
                    type="button"
                    onClick={() => void handleOpenRelated(rel.node.id)}
                    className="bg-white dark:bg-[#0F1722] border border-[#B8C9DA] dark:border-[#2B435F] hover:border-[#4982B8] dark:hover:border-[#5D9AD4] p-2 flex items-center gap-2.5 text-left transition-colors"
                  >
                    <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
                      <AnimePoster
                        src={rel.node.coverImage.large || rel.node.coverImage.extraLarge || ''}
                        alt={relTitle}
                        className="w-10 h-14"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <span className="inline-block text-[10px] font-bold uppercase tracking-wide text-[#B45309] dark:text-amber-400">
                        {rel.label}
                      </span>
                      <p className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] line-clamp-1">
                        {relTitle}
                      </p>
                      <p className="text-[11px] text-[#4C5F73] dark:text-[#93ADC7] truncate tabular-nums">
                        {rel.node.format || 'TV'}
                        {rel.node.episodes ? ` · ${rel.node.episodes} eps` : ''}
                        {relTracked ? ` · ${WATCH_STATUS_LABELS[relTracked.watchStatus]}` : ''}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {tracked && (
          <div className="pt-3 border-t border-[#C5D5E5] dark:border-[#2A425C] flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-bold text-[#355A82] dark:text-[#93ADC7]">Score:</span>
              <select
                value={tracked.rating}
                onChange={(e) => void onUpdateEntry({ ...tracked, rating: Number(e.target.value) })}
                aria-label="Personal rating"
                className={`px-2.5 py-1 text-xs font-bold tabular-nums text-[#B45309] dark:text-amber-400 ${INPUT_CLS}`}
              >
                <option value={0}>Unrated</option>
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>{n} / 10</option>
                ))}
              </select>
            </div>
            <div className="flex flex-1 gap-2">
              <input
                type="text"
                maxLength={1000}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Add episode notes or timestamp..."
                aria-label="Personal episode notes"
                className={`flex-1 px-2.5 py-1 text-xs ${INPUT_CLS}`}
              />
              <button
                type="button"
                onClick={() => void handleSaveNotes()}
                className={`px-3 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
              >
                {notesSaved ? 'Saved' : 'Save Notes'}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
