import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  HardDrive,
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
  getDisplayTitle,
  stripHtmlTags,
} from '../lib/anilist';
import {
  cancelOfflineDownload,
  clearOfflineDownloadError,
  deleteOfflineEpisode,
  exportOfflineMp4File,
  formatByteSize,
  getOfflineEpisodeBlob,
  makeOfflineEpisodeKey,
  type OfflineEpisodeMeta,
  startOfflineEpisodeDownload,
  useOfflineLibrary,
} from '../lib/offlineVideo';
import {
  formatTimestamp,
  getSavedEpisodeSeconds,
  recordRecentlyWatched,
  WATCH_STATUS_LABELS,
} from '../lib/storage';
import { BTN_GOLD, BTN_GREEN, BTN_SILVER, INPUT_CLS, PANEL_HEADER } from '../lib/ui';
import type {
  AniEmbedCheckResult,
  AniListMedia,
  AudioTrack,
  TheaterSession,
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

export function TheaterView({
  session,
  entries,
  entryMap,
  userName,
  onUpdateSession,
  onWatchEntry,
  onWatchOffline,
  onMarkEpisodeWatched,
  onSavePlaybackProgress,
  onUpdateEntry,
  onTrackMedia,
  onGoDiscover,
  onBack,
  backLabel,
}: TheaterViewProps) {
  const isOnline = useOnlineStatus();
  const { episodes: offlineEpisodes, tasks: downloadTasks, downloadError } = useOfflineLibrary();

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
  const [playerMode, setPlayerMode] = useState<'online' | 'offline'>(session?.preferOffline ? 'offline' : 'online');
  const [offlineVideoUrl, setOfflineVideoUrl] = useState<string | null>(null);
  const [offlineVttUrl, setOfflineVttUrl] = useState<string | null>(null);
  const [localDlError, setLocalDlError] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const didInitialSeekRef = useRef(false);
  const playerReadyRef = useRef(false);
  const iframeLoadedOnceRef = useRef(false);
  const iframeMountMsRef = useRef(Date.now());
  const lastOfflineFlushMsRef = useRef(0);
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

  const streamIdentity = session
    ? `${session.anilistId}:${session.episode}:${session.lang}:${session.server || 'auto'}:${reloadNonce}`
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

  useEffect(() => {
    if (!session) {
      setLoadedMedia(null);
      setEmbedCheck(null);
      setAutoSavedSeconds(0);
      livePlaybackRef.current = null;
      playerReadyRef.current = false;
      setLocalDlError(null);
      return;
    }

    setStartAtInput(String(session.startSeconds || 0));
    setAutoSavedSeconds(session.startSeconds || 0);
    setJumpEpisodeInput(String(session.episode));
    setForceLoadIframe(false);
    setLocalDlError(null);
    clearOfflineDownloadError();
    setPlayerMode(session.preferOffline || !isOnline ? 'offline' : 'online');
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

    if (session.media?.id === session.anilistId) {
      setLoadedMedia(session.media);
    } else if (isOnline) {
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
  const maxAiredEpisode = loadedMedia?.nextAiringEpisode
    ? Math.max(1, loadedMedia.nextAiringEpisode.episode - 1)
    : tracked?.nextAiringEpisode
      ? Math.max(1, tracked.nextAiringEpisode - 1)
      : 0;

  const episodeList = useMemo(() => {
    if (!session) return [];
    const upper =
      totalEpisodes > 0 ? Math.min(totalEpisodes, 120) : Math.max(session.episode, maxAiredEpisode, 24);
    return Array.from({ length: upper }, (_, idx) => idx + 1);
  }, [maxAiredEpisode, session?.episode, totalEpisodes]);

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
    // Keep embedUrl locked to streamIdentity so in-stream seeks, resets, or hydration never destroy the iframe buffer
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

  const handleStartDownload = async () => {
    if (!isOnline) {
      setLocalDlError('Connect to the internet to download this episode.');
      return;
    }
    setLocalDlError(null);
    try {
      await startOfflineEpisodeDownload({
        anilistId: session.anilistId,
        episode: session.episode,
        lang: session.lang,
        server: session.server,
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

  const handleOfflineTimeUpdate = (flushNow = false) => {
    const vid = videoRef.current;
    if (!vid || !Number.isFinite(vid.currentTime)) return;
    const rawSec = Math.max(0, Math.floor(vid.currentTime));
    const dur = Number.isFinite(vid.duration) ? Math.max(0, Math.floor(vid.duration)) : 0;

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
      if (flushNow || now - lastOfflineFlushMsRef.current >= 4500) {
        lastOfflineFlushMsRef.current = now;
        void onSaveProgressRef.current?.(session.anilistId, session.episode, rawSec, dur, flushNow);
      }
    } else if (flushNow) {
      livePlaybackRef.current = null;
      setAutoSavedSeconds(0);
      void onSaveProgressRef.current?.(session.anilistId, session.episode, 0, dur, true);
    }
  };

  const handleSaveNotes = async () => {
    if (!tracked) return;
    await onUpdateEntry({ ...tracked, notes: notesDraft.slice(0, 1000) });
    setNotesSaved(true);
    setTimeout(() => setNotesSaved(false), 1800);
  };

  const showUnavailable =
    isOnline &&
    !usingOfflinePlayer &&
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
              {usingOfflinePlayer ? 'Offline Player' : 'AniEmbed Theater'}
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
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {activeOfflineMeta && isOnline && (
            <div className={SEG_GROUP} role="group" aria-label="Playback source">
              <button
                type="button"
                onClick={() => {
                  setPlayerMode('online');
                  onUpdateSession({ ...session, preferOffline: false, startSeconds: currentSeconds });
                }}
                className={segBtn(!usingOfflinePlayer)}
              >
                Stream
              </button>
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
            </div>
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
                  Channel {index + 1}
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
                onClick={() => setReloadNonce((n) => n + 1)}
                title="Reload embed stream"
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

      {/* Widescreen Player (Offline MP4 or Silent-Protected AniEmbed) */}
      <section className="border border-[#6D9BC7] dark:border-[#34506E] bg-[#D6E2EE] dark:bg-[#131E2C] overflow-hidden">
        <div className="p-2 sm:p-3 bg-[linear-gradient(180deg,#253447_0%,#141E2B_100%)] dark:bg-[linear-gradient(180deg,#15202E_0%,#0A1018_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),inset_0_-1px_0_rgba(0,0,0,0.45)]">
          {usingOfflinePlayer && activeOfflineMeta ? (
            <div className="aspect-video w-full relative rounded-xl overflow-hidden bg-black ring-1 ring-[#4B6B8F]/75 dark:ring-[#2E4968] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06),0_2px_10px_rgba(0,0,0,0.5)]">
              {offlineVideoUrl ? (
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
                  onTimeUpdate={() => handleOfflineTimeUpdate(false)}
                  onPause={() => handleOfflineTimeUpdate(true)}
                  onSeeked={() => handleOfflineTimeUpdate(true)}
                  onEnded={() => {
                    livePlaybackRef.current = null;
                    setAutoSavedSeconds(0);
                    const dur =
                      videoRef.current && Number.isFinite(videoRef.current.duration)
                        ? Math.floor(videoRef.current.duration)
                        : 0;
                    void onSaveProgressRef.current?.(session.anilistId, session.episode, 0, dur, true);
                  }}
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
            </div>
          )}
        </div>

        {displayedDlError && (
          <div className="bg-[#FEF2F2] dark:bg-rose-950/40 border-t border-[#FCA5A5] dark:border-rose-700/60 px-4 py-2 flex items-center justify-between gap-3 text-xs text-[#991B1B] dark:text-rose-300">
            <span className="font-bold">{displayedDlError}</span>
            <button
              type="button"
              onClick={() => {
                setLocalDlError(null);
                clearOfflineDownloadError();
              }}
              className="underline font-bold shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Watch Progress & Offline Download Bar */}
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
                  onClick={() =>
                    setPlayerMode((m) => (m === 'offline' && isOnline ? 'online' : 'offline'))
                  }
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
                    setPlayerMode('online');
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
            </p>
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

        <div className="p-4 bg-white dark:bg-[#0F1722] space-y-3">
          <div className="grid grid-cols-6 sm:grid-cols-10 md:grid-cols-12 gap-1.5 max-h-60 overflow-y-auto pr-1">
            {episodeList.map((ep) => {
              const isPlaying = ep === session.episode;
              const isWatched = tracked ? ep <= tracked.currentEpisode : false;
              const isSavedOffline = offlineEpNumbers.has(ep);
              return (
                <button
                  key={ep}
                  type="button"
                  onClick={() => handleSelectEpisode(ep)}
                  title={isSavedOffline ? `Episode ${ep} (Saved Offline)` : `Episode ${ep}`}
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
          {totalEpisodes > 120 && (
            <p className="text-xs text-[#4C5F73] dark:text-[#93ADC7]">
              Showing episodes 1–120. Use the Go to Ep input above for episodes up to{' '}
              <span className="font-bold tabular-nums">{totalEpisodes}</span>.
            </p>
          )}
        </div>
      </section>

      {/* Series Info & Notes */}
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
