import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Plus,
  RotateCcw,
} from 'lucide-react';
import {
  buildAniEmbedUrl,
  checkAniEmbedAvailability,
  fetchAnimeById,
  getDisplayTitle,
  stripHtmlTags,
} from '../lib/anilist';
import {
  formatTimestamp,
  getSavedEpisodeSeconds,
  recordRecentlyWatched,
  WATCH_STATUS_LABELS,
} from '../lib/storage';
import { BTN_GOLD, BTN_SILVER, INPUT_CLS, PANEL_HEADER } from '../lib/ui';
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
  const [jumpEpisodeInput, setJumpEpisodeInput] = useState('');
  const [startAtInput, setStartAtInput] = useState('0');
  const [autoSavedSeconds, setAutoSavedSeconds] = useState(session?.startSeconds || 0);
  const [notesDraft, setNotesDraft] = useState('');
  const [notesSaved, setNotesSaved] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const didInitialSeekRef = useRef(false);
  const playerReadyRef = useRef(false);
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

  const streamIdentity = session
    ? `${session.anilistId}:${session.episode}:${session.lang}:${session.server || 'auto'}:${reloadNonce}`
    : '';

  const postBridgeCommand = (name: 'seek' | 'getState', requestId: string, data?: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage(
      { source: 'aniembed', version: 1, type: 'command', name, requestId, ...(data ? { data } : {}) },
      'https://aniembed.se'
    );
  };

  const sendSeekCommand = (seconds: number, requestId = 'mhc-seek') =>
    postBridgeCommand('seek', requestId, { time: Math.max(0, Math.floor(seconds)) });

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
        ? { anilistId: session.anilistId, episode: session.episode, seconds: session.startSeconds, duration: 0 }
        : null;

    let cancelled = false;
    setCheckingEmbed(true);
    checkAniEmbedAvailability(session.anilistId, session.episode)
      .then((res) => { if (!cancelled) setEmbedCheck(res); })
      .catch(() => { if (!cancelled) setEmbedCheck(null); })
      .finally(() => { if (!cancelled) setCheckingEmbed(false); });

    if (session.media?.id === session.anilistId) {
      setLoadedMedia(session.media);
    } else {
      setLoadingMedia(true);
      fetchAnimeById(session.anilistId)
        .then((m) => { if (!cancelled) setLoadedMedia(m); })
        .catch(() => {})
        .finally(() => { if (!cancelled) setLoadingMedia(false); });
    }

    const warmupTimer = window.setTimeout(() => {
      if (!cancelled) void checkAniEmbedAvailability(session.anilistId, session.episode + 1).catch(() => {});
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
        postBridgeCommand('getState', 'mhc-vis-flush');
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
    (loadedMedia && getDisplayTitle(loadedMedia)) || tracked?.title || (session ? `Anime #${session.anilistId}` : '');
  const totalEpisodes = loadedMedia?.episodes ?? tracked?.totalEpisodes ?? 0;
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
        startSeconds: getSavedEpisodeSeconds(session.anilistId, nextEp, tracked),
      });
    }
  };

  const handleSaveNotes = async () => {
    if (!tracked) return;
    await onUpdateEntry({ ...tracked, notes: notesDraft.slice(0, 1000) });
    setNotesSaved(true);
    setTimeout(() => setNotesSaved(false), 1800);
  };

  const showUnavailable =
    !checkingEmbed && embedCheck && !embedCheck.available && !forceLoadIframe && !embedCheck.error?.includes('403');
  const currentSeconds = livePlaybackRef.current?.seconds || session.startSeconds || 0;
  const malId = loadedMedia?.idMal || tracked?.malId;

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
            <span className="font-bold text-[#1E4770] dark:text-[#7CC4FA]">AniEmbed Theater</span>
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
          {providers.length > 0 && (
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
                onClick={() => onUpdateSession({ ...session, lang, startSeconds: currentSeconds })}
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
        </div>
      </section>

      {/* Widescreen AniEmbed.se Player or 404 Recovery Panel */}
      <section className="border border-[#6D9BC7] dark:border-[#34506E] bg-[#D6E2EE] dark:bg-[#131E2C] overflow-hidden">
        <div className="p-2 sm:p-3 bg-[linear-gradient(180deg,#253447_0%,#141E2B_100%)] dark:bg-[linear-gradient(180deg,#15202E_0%,#0A1018_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),inset_0_-1px_0_rgba(0,0,0,0.45)]">
          {showUnavailable ? (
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
              />
            </div>
          )}
        </div>

        {/* Watch Progress Bar */}
        <div className="bg-[#EEF4FA] dark:bg-[#131E2C] border-t border-[#9EB6CE] dark:border-[#2E4866] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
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
                if (playerReadyRef.current) sendSeekCommand(secs, 'mhc-manual-seek');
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
              {tracked ? `Logged through episode ${tracked.currentEpisode}` : 'Select an episode to stream on AniEmbed'}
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

      {/* Series Info & Notes */}
      <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFD] dark:bg-[#131E2C] p-4 space-y-4">
        <div className="flex items-start gap-4">
          <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
            <AnimePoster
              src={loadedMedia?.coverImage.extraLarge || loadedMedia?.coverImage.large || tracked?.coverImage || ''}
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
