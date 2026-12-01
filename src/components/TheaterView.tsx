import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Play,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  buildAniEmbedUrl,
  checkAniEmbedAvailability,
  fetchAnimeById,
  getDisplayTitle,
  stripHtmlTags,
} from '../lib/anilist';
import {
  dismissFromRecentlyWatched,
  formatTimestamp,
  getSavedEpisodeSeconds,
  loadDismissedRecentMap,
  loadEpisodeProgressMap,
  loadRecentlyWatchedMap,
  recordRecentlyWatched,
  WATCH_STATUS_LABELS,
} from '../lib/storage';
import type {
  AniEmbedCheckResult,
  AniListMedia,
  AudioTrack,
  EpisodeProgressRecord,
  TheaterSession,
  WatchStatus,
  WatchlistEntry,
} from '../types/anime';
import { AnimePoster } from './AnimePoster';

interface TheaterViewProps {
  session: TheaterSession | null;
  entries: WatchlistEntry[];
  entryMap: Map<number, WatchlistEntry>;
  userName?: string;
  defaultLang: AudioTrack;
  defaultAutoplay: boolean;
  onUpdateSession: (next: TheaterSession | null) => void;
  onWatchEntry: (entry: WatchlistEntry, episode: number) => void;
  onWatchMedia?: (media: AniListMedia, episode?: number) => void;
  onMarkEpisodeWatched: (
    anilistId: number,
    episode: number,
    media?: AniListMedia
  ) => Promise<void>;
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

export function TheaterView({
  session,
  entries,
  entryMap,
  userName,
  onUpdateSession,
  onWatchEntry,
  onMarkEpisodeWatched,
  onSavePlaybackProgress,
  onUpdateEntry,
  onTrackMedia,
  onGoDiscover,
  onBack,
  backLabel,
}: TheaterViewProps) {
  const [loadedMedia, setLoadedMedia] = useState<AniListMedia | null>(session?.media ?? null);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [embedCheck, setEmbedCheck] = useState<AniEmbedCheckResult | null>(null);
  const [checkingEmbed, setCheckingEmbed] = useState(false);
  const [forceLoadIframe, setForceLoadIframe] = useState(false);

  const [expandContinue, setExpandContinue] = useState(false);
  const [jumpEpisodeInput, setJumpEpisodeInput] = useState('');
  const [startAtInput, setStartAtInput] = useState('0');
  const [autoSavedSeconds, setAutoSavedSeconds] = useState<number>(session?.startSeconds || 0);
  const [notesDraft, setNotesDraft] = useState('');
  const [notesSaved, setNotesSaved] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [dismissedTick, setDismissedTick] = useState(0);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const recentRowRef = useRef<HTMLDivElement | null>(null);
  const didInitialSeekRef = useRef(false);
  const playerReadyRef = useRef(false);
  const livePlaybackRef = useRef<{
    anilistId: number;
    episode: number;
    seconds: number;
    duration: number;
  } | null>(null);

  const tracked = session ? entryMap.get(session.anilistId) : undefined;

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const trackedRef = useRef(tracked);
  trackedRef.current = tracked;
  const onUpdateSessionRef = useRef(onUpdateSession);
  onUpdateSessionRef.current = onUpdateSession;
  const onSavePlaybackProgressRef = useRef(onSavePlaybackProgress);
  onSavePlaybackProgressRef.current = onSavePlaybackProgress;

  const streamIdentity = session
    ? `${session.anilistId}:${session.episode}:${session.lang}:${session.server || 'auto'}:${reloadNonce}`
    : '';

  const sendSeekCommand = (seconds: number, requestId = 'mhc-seek') => {
    iframeRef.current?.contentWindow?.postMessage(
      {
        source: 'aniembed',
        version: 1,
        type: 'command',
        name: 'seek',
        requestId,
        data: { time: Math.max(0, Math.floor(seconds)) },
      },
      'https://aniembed.se'
    );
  };

  useEffect(() => {
    if (!session) {
      setLoadedMedia(null);
      setEmbedCheck(null);
      setAutoSavedSeconds(0);
      livePlaybackRef.current = null;
      playerReadyRef.current = false;
      return;
    }

    setStartAtInput(String(session.startSeconds || 0));
    setAutoSavedSeconds(session.startSeconds || 0);
    setJumpEpisodeInput(String(session.episode));
    setForceLoadIframe(false);
    didInitialSeekRef.current = false;
    playerReadyRef.current = false;
    recordRecentlyWatched(session.anilistId, session.episode);
    livePlaybackRef.current =
      session.startSeconds >= 5
        ? {
            anilistId: session.anilistId,
            episode: session.episode,
            seconds: session.startSeconds,
            duration: 0,
          }
        : null;

    let cancelled = false;
    setCheckingEmbed(true);
    checkAniEmbedAvailability(session.anilistId, session.episode)
      .then((result) => {
        if (!cancelled) {
          setEmbedCheck(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEmbedCheck(null);
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingEmbed(false);
      });

    if (session.media && session.media.id === session.anilistId) {
      setLoadedMedia(session.media);
    } else {
      setLoadingMedia(true);
      fetchAnimeById(session.anilistId)
        .then((media) => {
          if (!cancelled) setLoadedMedia(media);
        })
        .catch(() => {
          // Fallback to tracked entry metadata if offline
        })
        .finally(() => {
          if (!cancelled) setLoadingMedia(false);
        });
    }

    // Quietly warm next-episode embed availability after active player starts buffering
    const warmupTimer = window.setTimeout(() => {
      if (!cancelled) {
        void checkAniEmbedAvailability(session.anilistId, session.episode + 1).catch(() => {});
      }
    }, 1500);

    return () => {
      cancelled = true;
      window.clearTimeout(warmupTimer);
    };
  }, [session?.anilistId, session?.episode, reloadNonce]);

  useEffect(() => {
    if (!session) return;
    setStartAtInput(String(session.startSeconds || 0));
    if (session.startSeconds >= 5) {
      setAutoSavedSeconds(session.startSeconds);
      if (playerReadyRef.current && !didInitialSeekRef.current) {
        didInitialSeekRef.current = true;
        sendSeekCommand(session.startSeconds, 'mhc-hydrated-resume');
      }
    }
  }, [session?.startSeconds]);

  // Listen to AniEmbed EmbedBridge postMessage events for automatic mid-episode timestamp tracking
  useEffect(() => {
    if (!session) return;

    const flushCurrentPlayback = () => {
      const activeSession = sessionRef.current;
      const cur = livePlaybackRef.current;
      if (activeSession && cur && cur.anilistId === activeSession.anilistId && cur.seconds >= 5) {
        void onSavePlaybackProgressRef.current?.(
          cur.anilistId,
          cur.episode,
          cur.seconds,
          cur.duration,
          true
        );
      }
    };

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== 'https://aniembed.se') return;
      const activeSession = sessionRef.current;
      if (!activeSession) return;

      const msg = event.data as {
        source?: string;
        version?: number;
        type?: string;
        name?: string;
        data?: {
          currentTime?: number;
          duration?: number;
          episode?: number;
          state?: {
            currentTime?: number;
            duration?: number;
            episode?: number;
          };
        };
      } | null;

      if (!msg || msg.source !== 'aniembed' || msg.type !== 'event') return;

      const eventName = msg.name;
      const payload = eventName === 'command-result' ? msg.data?.state : msg.data;

      if (eventName === 'ready') {
        playerReadyRef.current = true;
        const current = typeof payload?.currentTime === 'number' ? payload.currentTime : 0;
        const targetStart = activeSession.startSeconds || 0;
        if (!didInitialSeekRef.current && targetStart >= 5 && current < 2) {
          didInitialSeekRef.current = true;
          sendSeekCommand(targetStart, 'mhc-auto-resume');
        } else {
          didInitialSeekRef.current = true;
        }
        return;
      }

      if (eventName === 'ended') {
        livePlaybackRef.current = null;
        setAutoSavedSeconds(0);
        void onSavePlaybackProgressRef.current?.(
          activeSession.anilistId,
          activeSession.episode,
          0,
          0,
          true
        );
        return;
      }

      if (
        eventName === 'next' &&
        typeof payload?.episode === 'number' &&
        payload.episode > 0 &&
        Math.floor(payload.episode) !== activeSession.episode
      ) {
        const nextEp = Math.floor(payload.episode);
        livePlaybackRef.current = null;
        void onSavePlaybackProgressRef.current?.(
          activeSession.anilistId,
          activeSession.episode,
          0,
          0,
          true
        );
        onUpdateSessionRef.current({
          ...activeSession,
          episode: nextEp,
          startSeconds: getSavedEpisodeSeconds(
            activeSession.anilistId,
            nextEp,
            trackedRef.current
          ),
        });
        return;
      }

      if (
        eventName === 'progress' ||
        eventName === 'pause' ||
        eventName === 'seeked' ||
        eventName === 'command-result'
      ) {
        if (!payload || typeof payload.currentTime !== 'number' || !Number.isFinite(payload.currentTime)) {
          return;
        }
        const evtEp =
          typeof payload.episode === 'number' && payload.episode > 0
            ? Math.floor(payload.episode)
            : activeSession.episode;
        const rawSec = Math.max(0, Math.floor(payload.currentTime));
        const dur =
          typeof payload.duration === 'number' && Number.isFinite(payload.duration)
            ? Math.max(0, Math.floor(payload.duration))
            : 0;

        // If within last 10 seconds of a known-length episode, treat as finished
        if (dur > 60 && rawSec >= dur - 10) {
          livePlaybackRef.current = null;
          setAutoSavedSeconds(0);
          void onSavePlaybackProgressRef.current?.(activeSession.anilistId, evtEp, 0, dur, true);
          return;
        }

        if (rawSec >= 5) {
          livePlaybackRef.current = {
            anilistId: activeSession.anilistId,
            episode: evtEp,
            seconds: rawSec,
            duration: dur,
          };
          setAutoSavedSeconds(rawSec);
          void onSavePlaybackProgressRef.current?.(
            activeSession.anilistId,
            evtEp,
            rawSec,
            dur,
            eventName === 'pause' || eventName === 'seeked'
          );
        } else if (eventName === 'seeked' && rawSec < 5) {
          livePlaybackRef.current = null;
          setAutoSavedSeconds(0);
          void onSavePlaybackProgressRef.current?.(activeSession.anilistId, evtEp, 0, dur, true);
        }
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        iframeRef.current?.contentWindow?.postMessage(
          {
            source: 'aniembed',
            version: 1,
            type: 'command',
            name: 'getState',
            requestId: 'mhc-vis-flush',
          },
          'https://aniembed.se'
        );
        flushCurrentPlayback();
      }
    };

    window.addEventListener('message', handleMessage);
    window.addEventListener('pagehide', flushCurrentPlayback);
    window.addEventListener('beforeunload', flushCurrentPlayback);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('pagehide', flushCurrentPlayback);
      window.removeEventListener('beforeunload', flushCurrentPlayback);
      document.removeEventListener('visibilitychange', handleVisibility);
      flushCurrentPlayback();
    };
  }, [session?.anilistId, session?.episode]);

  useEffect(() => {
    setNotesDraft(tracked?.notes || '');
  }, [tracked?.anilistId, tracked?.notes]);

  const activeTitle =
    (loadedMedia && getDisplayTitle(loadedMedia)) ||
    tracked?.title ||
    (session ? `Anime #${session.anilistId}` : '');

  const totalEpisodes = loadedMedia?.episodes ?? tracked?.totalEpisodes ?? 0;
  const maxAiredEpisode = loadedMedia?.nextAiringEpisode
    ? Math.max(1, loadedMedia.nextAiringEpisode.episode - 1)
    : tracked?.nextAiringEpisode
    ? Math.max(1, tracked.nextAiringEpisode - 1)
    : 0;

  const episodeList = useMemo(() => {
    if (!session) return [];
    const upper =
      totalEpisodes > 0
        ? Math.min(totalEpisodes, 120)
        : Math.max(session.episode, maxAiredEpisode, 24);
    return Array.from({ length: upper }, (_, idx) => idx + 1);
  }, [maxAiredEpisode, session?.episode, totalEpisodes]);

  const providers = useMemo(() => {
    if (!session || !embedCheck) return [];
    const list =
      session.lang === 'dub' ? embedCheck.dubProviders : embedCheck.subProviders;
    return list || [];
  }, [embedCheck, session?.lang]);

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

  const directAniEmbedPageUrl = session
    ? `https://aniembed.se/e/${session.anilistId}/${session.episode}`
    : 'https://aniembed.se';

  const handleSelectEpisode = (ep: number) => {
    if (!session) return;
    const bounded =
      totalEpisodes > 0 ? Math.max(1, Math.min(totalEpisodes, ep)) : Math.max(1, ep);
    const savedSec = getSavedEpisodeSeconds(session.anilistId, bounded, tracked);
    recordRecentlyWatched(session.anilistId, bounded);
    onUpdateSession({
      ...session,
      episode: bounded,
      startSeconds: savedSec,
    });
  };

  const handleMarkWatchedAndNext = async () => {
    if (!session) return;
    await onMarkEpisodeWatched(
      session.anilistId,
      session.episode,
      loadedMedia ?? undefined
    );
    const hasNext = totalEpisodes === 0 || session.episode < totalEpisodes;
    if (hasNext) {
      const nextEp = session.episode + 1;
      onUpdateSession({
        ...session,
        episode: nextEp,
        startSeconds: getSavedEpisodeSeconds(session.anilistId, nextEp, tracked),
      });
    }
  };

  const handleSaveNotes = async () => {
    if (!tracked) return;
    await onUpdateEntry({
      ...tracked,
      notes: notesDraft.slice(0, 1000),
    });
    setNotesSaved(true);
    setTimeout(() => setNotesSaved(false), 1800);
  };

  const recentlyWatchedCards = useMemo(() => {
    if (session) return [];
    const recentMap = loadRecentlyWatchedMap();
    const epProgressMap = loadEpisodeProgressMap();
    const dismissedMap = loadDismissedRecentMap();

    const latestEpProgByShow = new Map<number, EpisodeProgressRecord>();
    for (const rec of Object.values(epProgressMap)) {
      const prev = latestEpProgByShow.get(rec.anilistId);
      if (!prev || rec.updatedAtMs > prev.updatedAtMs) {
        latestEpProgByShow.set(rec.anilistId, rec);
      }
    }

    return entries
      .map((item) => {
        const recent = recentMap[item.anilistId];
        const epProg = latestEpProgByShow.get(item.anilistId);
        const hasCloudResume = (item.resumeSeconds ?? 0) >= 5 && (item.resumeEpisode ?? 0) > 0;
        const hasWatchedOnSite =
          Boolean(recent) ||
          Boolean(epProg) ||
          hasCloudResume;

        if (!hasWatchedOnSite) return null;

        const recencyMs = Math.max(
          recent?.watchedAtMs || 0,
          epProg?.updatedAtMs || 0,
          hasCloudResume ? item.updatedAtMs : 0
        );

        const dismissedAt = dismissedMap[item.anilistId] || 0;
        if (dismissedAt >= recencyMs) return null;

        const maxAired =
          item.nextAiringEpisode > 1
            ? item.nextAiringEpisode - 1
            : item.totalEpisodes;

        const midEp = epProg?.episode || (hasCloudResume ? item.resumeEpisode || 0 : 0);
        const nextEp =
          midEp > 0
            ? midEp
            : item.totalEpisodes > 0 && item.currentEpisode >= item.totalEpisodes
            ? item.totalEpisodes
            : maxAired > 0
            ? Math.min(maxAired, Math.max(1, item.currentEpisode + 1))
            : Math.max(1, item.currentEpisode + 1);

        const savedSec = getSavedEpisodeSeconds(item.anilistId, nextEp, item);
        const savedDur =
          epProg?.episode === nextEp && epProg.duration > 0
            ? epProg.duration
            : item.resumeEpisode === nextEp && (item.resumeDuration ?? 0) > 0
            ? item.resumeDuration || 0
            : 0;

        let progressPct = 0;
        if (savedSec >= 5) {
          const estDur = savedDur > 0 ? savedDur : 1440;
          progressPct = Math.min(98, Math.max(6, Math.round((savedSec / estDur) * 100)));
        } else if (item.totalEpisodes > 0 && item.currentEpisode > 0) {
          progressPct = Math.min(
            100,
            Math.max(6, Math.round((item.currentEpisode / item.totalEpisodes) * 100))
          );
        } else if (item.currentEpisode > 0) {
          progressPct = 35;
        }

        return {
          item,
          nextEp,
          savedSec,
          savedDur,
          progressPct,
          recencyMs,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.recencyMs - a.recencyMs)
      .slice(0, 12);
  }, [entries, session, dismissedTick]);

  if (!session) {
    const firstName = userName?.trim().split(/\s+/)[0] || '';
    const allContinue = entries.filter(
      (e) => e.watchStatus === 'watching' || e.watchStatus === 'plan_to_watch'
    );
    const INITIAL_LIMIT = 6;
    const canExpand = allContinue.length > INITIAL_LIMIT;
    const continueList = expandContinue ? allContinue : allContinue.slice(0, INITIAL_LIMIT);

    return (
      <div className="space-y-4">
        <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-white dark:bg-[#0F1722]">
          <div className="bg-[linear-gradient(180deg,#89A1B8_0%,#6A8299_100%)] dark:bg-[linear-gradient(180deg,#263950_0%,#1B293B_100%)] px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-white border-b border-[#7B94AD] dark:border-[#2E4866]">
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
                <button
                  type="button"
                  aria-label="Scroll recently watched left"
                  onClick={() =>
                    recentRowRef.current?.scrollBy({ left: -520, behavior: 'smooth' })
                  }
                  className="p-1 bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#6E8EA8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs hover:brightness-105"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Scroll recently watched right"
                  onClick={() =>
                    recentRowRef.current?.scrollBy({ left: 520, behavior: 'smooth' })
                  }
                  className="p-1 bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#6E8EA8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs hover:brightness-105"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="p-4">
            {recentlyWatchedCards.length > 0 ? (
              <div
                ref={recentRowRef}
                className="flex gap-3.5 overflow-x-auto pb-1 scroll-smooth"
              >
                {recentlyWatchedCards.map(
                  ({ item, nextEp, savedSec, savedDur, progressPct }) => (
                    <div
                      key={item.anilistId}
                      className="relative w-[224px] sm:w-[252px] shrink-0 group"
                    >
                      <button
                        type="button"
                        aria-label={`Remove ${item.title} from Continue Watching`}
                        title="Clear from Continue Watching (keeps episode progress)"
                        onClick={(e) => {
                          e.stopPropagation();
                          dismissFromRecentlyWatched(item.anilistId);
                          setDismissedTick((t) => t + 1);
                        }}
                        className="absolute top-1.5 right-1.5 z-10 w-6 h-6 flex items-center justify-center bg-black/75 hover:bg-[#B91C1C] text-white border border-white/40 rounded-xs opacity-90 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all shadow-xs"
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
                            <span className="w-7 h-7 shrink-0 flex items-center justify-center bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] border border-[#B5720C] text-[#2F1D00] rounded-xs shadow-xs group-hover:brightness-110">
                              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                            </span>
                          </div>
                        </div>

                        {/* Thin progress bar centered underneath card */}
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
                            <span className="font-bold text-[#1E4770] dark:text-[#7CC4FA] shrink-0">
                              {progressPct}%
                            </span>
                          )}
                        </div>
                      </button>
                    </div>
                  )
                )}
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
            <div className="bg-[linear-gradient(180deg,#89A1B8_0%,#6A8299_100%)] dark:bg-[linear-gradient(180deg,#263950_0%,#1B293B_100%)] px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-white border-b border-[#7B94AD] dark:border-[#2E4866]">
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#6E8EA8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs hover:brightness-105 whitespace-nowrap"
                  >
                    {expandContinue ? (
                      <>
                        <ChevronUp className="w-3.5 h-3.5" />
                        Collapse
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3.5 h-3.5" />
                        Expand ({allContinue.length})
                      </>
                    )}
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
                const maxAired =
                  item.nextAiringEpisode > 1
                    ? item.nextAiringEpisode - 1
                    : item.totalEpisodes;
                const rawNext = Math.max(1, item.currentEpisode + 1);
                const nextEp = maxAired > 0 ? Math.min(maxAired, rawNext) : rawNext;
                const savedSec = getSavedEpisodeSeconds(item.anilistId, nextEp, item);

                return (
                  <button
                    key={item.anilistId}
                    type="button"
                    onClick={() => onWatchEntry(item, nextEp)}
                    className="bg-[#F6FAFE] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] p-3.5 flex items-center gap-3.5 text-left hover:border-[#4982B8] dark:hover:border-[#5D9AD4] hover:bg-[#EAF3FC] dark:hover:bg-[#182638] transition-colors"
                  >
                    <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
                      <AnimePoster
                        src={item.coverImage}
                        alt={item.title}
                        className="w-14 h-20"
                      />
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
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs hover:brightness-105"
                >
                  {expandContinue ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      Show fewer ({INITIAL_LIMIT})
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      Expand Continue Watching ({allContinue.length} total)
                    </>
                  )}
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
              Add an anime as Watching or Plan to Watch from Discover or your Watchlist to queue it
              here.
            </p>
            <button
              type="button"
              onClick={onGoDiscover}
              className="px-4 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] border border-[#B5720C] text-[#2F1D00] rounded-xs hover:brightness-105"
            >
              Browse Catalog
            </button>
          </section>
        )}
      </div>
    );
  }

  const showUnavailablePanel =
    !checkingEmbed && embedCheck && !embedCheck.available && !forceLoadIframe && !embedCheck.error?.includes('403');
  return (
    <div className="space-y-5">
      {/* Player Header Controls */}
      <section className="border-b border-[#C5D5E5] dark:border-[#2A425C] pb-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onUpdateSession(null)}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#E6EEF6] rounded-xs shadow-xs hover:brightness-105 whitespace-nowrap"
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
            <span className="font-bold text-[#1E4770] dark:text-[#7CC4FA]">AniEmbed Theater</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">AniList #{session.anilistId}</span>
            {(loadedMedia?.idMal || tracked?.malId) ? (
              <>
                <span aria-hidden="true">·</span>
                <a
                  href={`https://myanimelist.net/anime/${loadedMedia?.idMal || tracked?.malId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono tabular-nums text-[#004C99] dark:text-[#7CC4FA] underline"
                >
                  MAL #{loadedMedia?.idMal || tracked?.malId}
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
          {providers.length > 0 && (
            <div
              className="flex items-center p-0.5 bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866]"
              role="group"
              aria-label="Stream server"
            >
              <button
                type="button"
                onClick={() =>
                  onUpdateSession({
                    ...session,
                    server: undefined,
                    startSeconds: livePlaybackRef.current?.seconds || session.startSeconds || 0,
                  })
                }
                className={`px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  !session.server || session.server === 'auto'
                    ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] border border-[#B5720C]'
                    : 'text-[#355A82] dark:text-[#93ADC7]'
                }`}
              >
                Auto
              </button>
              {providers.map((prov, index) => (
                <button
                  key={prov.id}
                  type="button"
                  title={prov.tip || `Channel ${index + 1}`}
                  onClick={() =>
                    onUpdateSession({
                      ...session,
                      server: prov.id,
                      startSeconds: livePlaybackRef.current?.seconds || session.startSeconds || 0,
                    })
                  }
                  className={`px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    session.server === prov.id
                      ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] border border-[#B5720C]'
                      : 'text-[#355A82] dark:text-[#93ADC7]'
                  }`}
                >
                  Channel {index + 1}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center p-0.5 bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866]">
            <button
              type="button"
              onClick={() =>
                onUpdateSession({
                  ...session,
                  lang: 'sub',
                  startSeconds: livePlaybackRef.current?.seconds || session.startSeconds || 0,
                })
              }
              className={`px-2.5 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${
                session.lang === 'sub'
                  ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] border border-[#B5720C]'
                  : 'text-[#355A82] dark:text-[#93ADC7]'
              }`}
            >
              Sub
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateSession({
                  ...session,
                  lang: 'dub',
                  startSeconds: livePlaybackRef.current?.seconds || session.startSeconds || 0,
                })
              }
              className={`px-2.5 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${
                session.lang === 'dub'
                  ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] border border-[#B5720C]'
                  : 'text-[#355A82] dark:text-[#93ADC7]'
              }`}
            >
              Dub
            </button>
          </div>

          <button
            type="button"
            onClick={() => onUpdateSession({ ...session, autoplay: !session.autoplay })}
            className={`px-3 py-1.5 text-xs font-bold border rounded-xs whitespace-nowrap shrink-0 ${
              session.autoplay
                ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30] dark:border-[#5D8C22]'
                : 'bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] text-[#1E3A56] dark:text-[#D8E6F5] border-[#8CA2B8] dark:border-[#3E5571]'
            }`}
          >
            Autoplay: {session.autoplay ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            title="Reload embed stream"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reload
          </button>

          <a
            href={directAniEmbedPageUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#004C99] dark:text-[#7CC4FA] rounded-xs whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            aniembed.se
          </a>
        </div>
      </section>

      {/* Widescreen AniEmbed.se Player or 404 Recovery Panel */}
      <section className="border border-[#6D9BC7] dark:border-[#34506E] bg-[#D6E2EE] dark:bg-[#131E2C] overflow-hidden">
        <div className="p-2 sm:p-3 bg-[linear-gradient(180deg,#253447_0%,#141E2B_100%)] dark:bg-[linear-gradient(180deg,#15202E_0%,#0A1018_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),inset_0_-1px_0_rgba(0,0,0,0.45)]">
          {showUnavailablePanel ? (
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
                    className="px-4 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] border border-[#B5720C] text-[#2F1D00] rounded-xs"
                  >
                    Try Episode {session.episode - 1}
                  </button>
                )}
                {session.episode > 2 && (
                  <button
                    type="button"
                    onClick={() => handleSelectEpisode(1)}
                    className="px-4 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] text-[#1E3A56] dark:text-[#D8E6F5] border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs"
                  >
                    Try Episode 1
                  </button>
                )}
                <button
                  type="button"
                  onClick={onGoDiscover}
                  className="px-4 py-2 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] text-[#1E3A56] dark:text-[#D8E6F5] border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs"
                >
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
              />
            </div>
          )}
        </div>

        {/* Integrated Watch Progress Bar */}
        <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border-t border-[#9EB6CE] dark:border-[#2E4866] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSelectEpisode(session.episode - 1)}
              disabled={session.episode <= 1}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs disabled:opacity-35 whitespace-nowrap shrink-0"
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
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs disabled:opacity-35 whitespace-nowrap shrink-0"
            >
              Next Ep
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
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
                if (playerReadyRef.current) {
                  sendSeekCommand(secs, 'mhc-manual-seek');
                } else {
                  setReloadNonce((n) => n + 1);
                }
                void onSavePlaybackProgress?.(session.anilistId, session.episode, secs, 0, true);
                onUpdateSession({ ...session, startSeconds: secs });
              }}
              className="flex items-center gap-1.5"
            >
              <label
                htmlFor="start-sec"
                className="text-xs font-bold text-[#355A82] dark:text-[#93ADC7] whitespace-nowrap"
              >
                Start (s):
              </label>
              <input
                id="start-sec"
                type="number"
                min={0}
                value={startAtInput}
                onChange={(e) => setStartAtInput(e.target.value)}
                className="w-20 px-2 py-1 text-xs font-bold tabular-nums bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
              />
              <button
                type="submit"
                className="px-2.5 py-1 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs"
              >
                Seek
              </button>
            </form>

            {!tracked && loadedMedia && (
              <button
                type="button"
                onClick={() => void onTrackMedia(loadedMedia, 'plan_to_watch')}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Save to Watchlist
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleMarkWatchedAndNext()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] text-[#2F1D00] dark:text-[#1C0F00] rounded-xs hover:brightness-105 whitespace-nowrap shrink-0"
            >
              <Check className="w-3.5 h-3.5" />
              {totalEpisodes > 0 && session.episode >= totalEpisodes
                ? `Mark Ep ${session.episode} Completed`
                : `Mark Ep ${session.episode} Watched & Next`}
            </button>
          </div>
        </div>
      </section>

      {/* Episode Picker + Series Log (Stacked cleanly in full-width portal modules) */}
      <section className="border border-[#9AB0C6] dark:border-[#2E4866]">
        <div className="bg-[linear-gradient(180deg,#89A1B8_0%,#6A8299_100%)] dark:bg-[linear-gradient(180deg,#263950_0%,#1B293B_100%)] px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-white border-b border-[#7B94AD] dark:border-[#2E4866]">
          <div>
            <h2 className="text-sm font-bold">Episodes</h2>
            <p className="text-[11px] text-[#DCE7F2] dark:text-[#93ADC7]">
              {tracked
                ? `Logged through episode ${tracked.currentEpisode}`
                : 'Select an episode to stream on AniEmbed'}
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const target = Math.max(1, Number(jumpEpisodeInput) || 1);
              handleSelectEpisode(target);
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
              className="w-20 px-2 py-1 text-xs font-bold tabular-nums bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
            />
            <button
              type="submit"
              className="px-3 py-1 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs whitespace-nowrap"
            >
              Go to Ep
            </button>
          </form>
        </div>

        <div className="p-4 bg-white dark:bg-[#0F1722] space-y-3">
          <div className="grid grid-cols-6 sm:grid-cols-10 md:grid-cols-12 gap-1.5 max-h-60 overflow-y-auto pr-1">
            {episodeList.map((ep) => {
              const isPlaying = ep === session.episode;
              const isWatched = tracked ? ep <= tracked.currentEpisode : false;
              return (
                <button
                  key={ep}
                  type="button"
                  onClick={() => handleSelectEpisode(ep)}
                  className={`py-1.5 text-xs font-bold tabular-nums border rounded-xs transition-colors ${
                    isPlaying
                      ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] border-[#B5720C] text-[#2F1D00]'
                      : isWatched
                      ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30] dark:border-[#5D8C22]'
                      : 'bg-[#F4F8FC] dark:bg-[#131E2C] text-[#1E4770] dark:text-[#C7DAEE] border-[#B8C9DA] dark:border-[#2E4866] hover:border-[#4982B8]'
                  }`}
                >
                  {ep}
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

      {/* Series Info & Personal Notes Box */}
      <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFD] dark:bg-[#131E2C] p-4 space-y-4">
        <div className="flex items-start gap-4">
          <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
            <AnimePoster
              src={
                loadedMedia?.coverImage.extraLarge ||
                loadedMedia?.coverImage.large ||
                tracked?.coverImage ||
                ''
              }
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

        {tracked ? (
          <div className="pt-3 border-t border-[#C5D5E5] dark:border-[#2A425C] flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-bold text-[#355A82] dark:text-[#93ADC7]">Score:</span>
              <select
                value={tracked.rating}
                onChange={(e) =>
                  void onUpdateEntry({
                    ...tracked,
                    rating: Number(e.target.value),
                  })
                }
                aria-label="Personal rating"
                className="px-2.5 py-1 text-xs font-bold tabular-nums bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#B45309] dark:text-amber-400 focus:outline-none"
              >
                <option value={0}>Unrated</option>
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {n} / 10
                  </option>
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
                className="flex-1 px-2.5 py-1 text-xs bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] placeholder:text-[#6E849C] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleSaveNotes()}
                className="px-3 py-1 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] text-[#1E3A56] dark:text-[#D8E6F5] rounded-xs whitespace-nowrap shrink-0"
              >
                {notesSaved ? 'Saved' : 'Save Notes'}
              </button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
