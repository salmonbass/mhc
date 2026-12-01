import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Play,
  Plus,
  RotateCcw,
} from 'lucide-react';
import {
  buildAniEmbedUrl,
  checkAniEmbedAvailability,
  fetchAnimeById,
  getDisplayTitle,
  parseAnimeReference,
  resolveAnimeFromReference,
  stripHtmlTags,
} from '../lib/anilist';
import { WATCH_STATUS_LABELS } from '../lib/storage';
import type {
  AniEmbedCheckResult,
  AniListMedia,
  AudioTrack,
  TheaterSession,
  WatchStatus,
  WatchlistEntry,
} from '../types/anime';
import { AnimePoster } from './AnimePoster';

const THEATER_LOBBY_ART = '/src/assets/images/cinema_screening_backdrop_1796098682619.jpg';

interface TheaterViewProps {
  session: TheaterSession | null;
  entries: WatchlistEntry[];
  entryMap: Map<number, WatchlistEntry>;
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
  defaultLang,
  defaultAutoplay,
  onUpdateSession,
  onWatchEntry,
  onMarkEpisodeWatched,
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

  const [manualIdInput, setManualIdInput] = useState('');
  const [manualEpInput, setManualEpInput] = useState('1');
  const [manualError, setManualError] = useState<string | null>(null);
  const [jumpEpisodeInput, setJumpEpisodeInput] = useState('');
  const [startAtInput, setStartAtInput] = useState('0');
  const [notesDraft, setNotesDraft] = useState('');
  const [notesSaved, setNotesSaved] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const tracked = session ? entryMap.get(session.anilistId) : undefined;

  useEffect(() => {
    if (!session) {
      setLoadedMedia(null);
      setEmbedCheck(null);
      return;
    }

    setStartAtInput(String(session.startSeconds || 0));
    setJumpEpisodeInput(String(session.episode));
    setForceLoadIframe(false);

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

    return () => {
      cancelled = true;
    };
  }, [session?.anilistId, session?.episode, session?.media, reloadNonce]);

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
  }, [maxAiredEpisode, session, totalEpisodes]);

  const providers = useMemo(() => {
    if (!session || !embedCheck) return [];
    const list =
      session.lang === 'dub' ? embedCheck.dubProviders : embedCheck.subProviders;
    return list || [];
  }, [embedCheck, session]);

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
  }, [session]);

  const directAniEmbedPageUrl = session
    ? `https://aniembed.se/e/${session.anilistId}/${session.episode}`
    : 'https://aniembed.se';

  const handleManualLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    const ref = parseAnimeReference(manualIdInput);
    if (!ref) {
      setManualError('Enter an AniList ID, AniList URL, or MyAnimeList anime URL.');
      return;
    }
    const ep = Math.max(1, Number(manualEpInput) || 1);
    let media: AniListMedia | undefined;
    let targetAniListId = ref.kind === 'anilist' ? ref.id : 0;
    try {
      const resolved = await resolveAnimeFromReference(manualIdInput);
      if (resolved) {
        media = resolved;
        targetAniListId = resolved.id;
      }
    } catch {
      // Fallback below
    }
    if (!targetAniListId) {
      setManualError('Could not resolve that MyAnimeList ID to an AniList stream.');
      return;
    }
    onUpdateSession({
      anilistId: targetAniListId,
      episode: ep,
      lang: defaultLang,
      autoplay: defaultAutoplay,
      startSeconds: 0,
      media,
    });
  };

  const handleSelectEpisode = (ep: number) => {
    if (!session) return;
    const bounded =
      totalEpisodes > 0 ? Math.max(1, Math.min(totalEpisodes, ep)) : Math.max(1, ep);
    onUpdateSession({
      ...session,
      episode: bounded,
      startSeconds: 0,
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
      onUpdateSession({
        ...session,
        episode: session.episode + 1,
        startSeconds: 0,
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

  if (!session) {
    const continueList = entries
      .filter((e) => e.watchStatus === 'watching' || e.watchStatus === 'plan_to_watch')
      .slice(0, 6);

    return (
      <div className="space-y-5">
        <section className="relative overflow-hidden border border-[#8FA8C2] dark:border-[#34506E] bg-[#132235] min-h-[280px] flex items-end">
          <img
            src={THEATER_LOBBY_ART}
            alt="Screening room theater backdrop"
            className="absolute inset-0 w-full h-full object-cover opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#09121E] via-[#09121E]/75 to-black/30" />

          <div className="relative z-10 w-full p-5 sm:p-7 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="max-w-xl space-y-2">
              <p className="text-xs font-bold text-[#FFE27D]">AniEmbed.se Screening Room</p>
              <h1 className="text-2xl sm:text-3xl font-bold text-white drop-shadow-xs">
                Stream any anime episode directly
              </h1>
              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                Pick a show from your Continue Watching queue below, or enter any AniList ID or
                MyAnimeList URL to start watching right away.
              </p>
            </div>

            <form
              onSubmit={handleManualLaunch}
              className="bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#6D9BC7] dark:border-[#34506E] p-3.5 flex flex-wrap sm:flex-nowrap items-end gap-2"
            >
              <div>
                <label
                  htmlFor="manual-anilist-id"
                  className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1"
                >
                  AniList ID or URL
                </label>
                <input
                  id="manual-anilist-id"
                  type="text"
                  value={manualIdInput}
                  onChange={(e) => setManualIdInput(e.target.value)}
                  placeholder="AniList ID or MAL URL"
                  className="w-40 px-2.5 py-1.5 text-xs bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="manual-ep"
                  className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1"
                >
                  Episode
                </label>
                <input
                  id="manual-ep"
                  type="number"
                  min={1}
                  max={5000}
                  value={manualEpInput}
                  onChange={(e) => setManualEpInput(e.target.value)}
                  className="w-20 px-2.5 py-1.5 text-xs font-bold tabular-nums bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] border border-[#B5720C] text-[#2F1D00] rounded-xs hover:brightness-105 whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Launch Stream
              </button>
            </form>
          </div>
        </section>

        {manualError && (
          <p className="text-xs text-[#B91C1C] dark:text-rose-400 font-bold" role="alert">
            {manualError}
          </p>
        )}

        {continueList.length > 0 && (
          <section className="border border-[#9AB0C6] dark:border-[#2E4866]">
            <div className="bg-[linear-gradient(180deg,#89A1B8_0%,#6A8299_100%)] dark:bg-[linear-gradient(180deg,#263950_0%,#1B293B_100%)] px-4 py-1.5 flex items-center justify-between text-white border-b border-[#7B94AD] dark:border-[#2E4866]">
              <h2 className="text-sm font-bold">Continue Watching</h2>
              <button
                type="button"
                onClick={onGoDiscover}
                className="text-[11px] font-bold text-[#FFE27D] underline"
              >
                Browse catalog
              </button>
            </div>

            <div className="p-3 bg-white dark:bg-[#0F1722] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {continueList.map((item) => {
                const maxAired =
                  item.nextAiringEpisode > 1
                    ? item.nextAiringEpisode - 1
                    : item.totalEpisodes;
                const rawNext = Math.max(1, item.currentEpisode + 1);
                const nextEp = maxAired > 0 ? Math.min(maxAired, rawNext) : rawNext;

                return (
                  <button
                    key={item.anilistId}
                    type="button"
                    onClick={() => onWatchEntry(item, nextEp)}
                    className="bg-[#F6FAFE] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866] p-3 flex items-center gap-3 text-left hover:border-[#4982B8] dark:hover:border-[#5D9AD4] transition-colors"
                  >
                    <AnimePoster
                      src={item.coverImage}
                      alt={item.title}
                      className="w-12 h-16 border border-[#8FA8C2] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <h3 className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] truncate">
                        {item.title}
                      </h3>
                      <p className="mt-1 text-[11px] text-[#4C5F73] dark:text-[#93ADC7] tabular-nums">
                        Watched {item.currentEpisode}
                        {item.totalEpisodes > 0 ? ` / ${item.totalEpisodes}` : ''}
                      </p>
                      <span className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-[#B45309] dark:text-amber-400">
                        <Play className="w-3 h-3 fill-current" />
                        Resume Ep {nextEp}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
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
                  onUpdateSession({ ...session, server: undefined, startSeconds: 0 })
                }
                className={`px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                  !session.server || session.server === 'auto'
                    ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] border border-[#B5720C]'
                    : 'text-[#355A82] dark:text-[#93ADC7]'
                }`}
              >
                Auto
              </button>
              {providers.map((prov) => (
                <button
                  key={prov.id}
                  type="button"
                  title={prov.tip || prov.id}
                  onClick={() =>
                    onUpdateSession({ ...session, server: prov.id, startSeconds: 0 })
                  }
                  className={`px-2.5 py-1 text-xs font-bold capitalize transition-colors whitespace-nowrap shrink-0 ${
                    session.server === prov.id
                      ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] border border-[#B5720C]'
                      : 'text-[#355A82] dark:text-[#93ADC7]'
                  }`}
                >
                  {prov.id}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center p-0.5 bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866]">
            <button
              type="button"
              onClick={() => onUpdateSession({ ...session, lang: 'sub', startSeconds: 0 })}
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
              onClick={() => onUpdateSession({ ...session, lang: 'dub', startSeconds: 0 })}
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
                key={`${embedUrl}:${reloadNonce}`}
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
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const secs = Math.max(0, Math.floor(Number(startAtInput) || 0));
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
