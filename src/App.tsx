import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Download, Film, LogOut, Moon, Settings, Sun, Upload } from 'lucide-react';
import type { MangaBrowseSubTab } from './components/MangaBrowseView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { useMalSync } from './hooks/useMalSync';
import { useMangaLibrary } from './hooks/useMangaLibrary';
import { useWatchlist } from './hooks/useWatchlist';

const DiscoverView = lazy(() => import('./components/DiscoverView').then((m) => ({ default: m.DiscoverView })));
const EditEntryModal = lazy(() => import('./components/EditEntryModal').then((m) => ({ default: m.EditEntryModal })));
const EditMangaModal = lazy(() => import('./components/EditMangaModal').then((m) => ({ default: m.EditMangaModal })));
const MalSyncModal = lazy(() => import('./components/MalSyncModal').then((m) => ({ default: m.MalSyncModal })));
const MangaBrowseView = lazy(() =>
  import('./components/MangaBrowseView').then((m) => ({ default: m.MangaBrowseView }))
);
const MangaLibraryView = lazy(() =>
  import('./components/MangaLibraryView').then((m) => ({ default: m.MangaLibraryView }))
);
const MangaReaderView = lazy(() =>
  import('./components/MangaReaderView').then((m) => ({ default: m.MangaReaderView }))
);
const MangaUpdatesView = lazy(() =>
  import('./components/MangaUpdatesView').then((m) => ({ default: m.MangaUpdatesView }))
);
const TheaterView = lazy(() => import('./components/TheaterView').then((m) => ({ default: m.TheaterView })));
const WatchlistView = lazy(() => import('./components/WatchlistView').then((m) => ({ default: m.WatchlistView })));

function ViewLoadingFallback() {
  return (
    <div className="min-h-[260px] border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFC] dark:bg-[#131E2C] p-6 flex items-center justify-center text-xs font-bold text-[#355A82] dark:text-[#93ADC7]">
      Loading view...
    </div>
  );
}
import { fetchAnimeById, resolveAnimeFromReference } from './lib/anilist';
import { getMangaDisplayTitle, resolveMangaChapterCount } from './lib/mangaApi';
import {
  BUILTIN_MANGA_SOURCES,
  clampChapterNum,
  createMangaEntryFromAniList,
  createMangaEntryFromSearch,
  extensionToInstalledSources,
  loadInstalledMangaSources,
  loadMangaRepos,
  loadMediaMode,
  loadSavedMangaSession,
  makeMangaKey,
  resolveMangaStatusForChapter,
  sanitizeMangaEntry,
  saveActiveMangaSession,
  saveInstalledMangaSources,
  saveMangaRepos,
  saveMediaMode,
} from './lib/mangaStorage';
import { deleteOfflineEpisodeForShow, type OfflineEpisodeMeta } from './lib/offlineVideo';
import {
  clampInt,
  getNextEpisodeForEntry,
  getSavedEpisodeSeconds,
  loadSavedTheaterSession,
  recordRecentlyWatched,
  resolveStatusForEpisode,
  saveActiveTheaterSession,
} from './lib/storage';
import { BTN_GOLD, BTN_GREEN, BTN_SILVER, INPUT_CLS } from './lib/ui';
import type { AniListMedia, NavTab, TheaterSession, VideoQuality, WatchStatus, WatchlistEntry } from './types/anime';
import type {
  AniListMangaMedia,
  AppMediaMode,
  InstalledMangaSource,
  MangaChapterItem,
  MangaEntry,
  MangaNavTab,
  MangaReadStatus,
  MangaReaderSession,
  MangaRepoExtension,
  MangaRepoRecord,
  MangaSearchResult,
} from './types/manga';

const NAV_ITEMS: Array<{ id: NavTab; label: string }> = [
  { id: 'watchlist', label: 'Watchlist' },
  { id: 'discover', label: 'Discover' },
  { id: 'airing', label: 'Airing' },
  { id: 'theater', label: 'Theater' },
];

const MANGA_NAV_ITEMS: Array<{ id: MangaNavTab; label: string }> = [
  { id: 'library', label: 'Library' },
  { id: 'browse', label: 'Browse' },
  { id: 'reader', label: 'Reader' },
  { id: 'updates', label: 'Updates' },
];

type PortalTheme = 'light' | 'dark';
const THEME_STORAGE_KEY = 'kiroku_y2k_theme';

function MhcLogo() {
  return (
    <svg viewBox="0 0 40 36" className="w-7 h-6 shrink-0 drop-shadow-[0_1px_1px_rgba(0,0,0,0.35)] group-hover:brightness-110" aria-hidden="true">
      <defs>
        <linearGradient id="mhc-tv-shell" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#BFD6EC" />
        </linearGradient>
        <linearGradient id="mhc-tv-screen" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1B4D80" />
          <stop offset="100%" stopColor="#0D2847" />
        </linearGradient>
      </defs>
      <path d="M14 9L8 2M26 9L32 2" stroke="#FFE27D" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="8" cy="2" r="1.8" fill="#FFE27D" />
      <circle cx="32" cy="2" r="1.8" fill="#FFE27D" />
      <rect x="2" y="9" width="36" height="24" rx="4" fill="url(#mhc-tv-shell)" stroke="#2B5B8C" strokeWidth="1.5" />
      <rect x="5.5" y="12.5" width="24" height="17" rx="2.2" fill="url(#mhc-tv-screen)" />
      <circle cx="17.5" cy="21" r="6" fill="#F6A623" />
      <path d="M17.5 17.5v7M14 21h7" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="33.5" cy="16" r="1.8" fill="#3F73A6" />
      <circle cx="33.5" cy="21.5" r="1.8" fill="#79AC30" />
      <rect x="32" y="25.5" width="3" height="2.5" rx="0.6" fill="#5892CA" />
    </svg>
  );
}

export default function App() {
  const {
    user,
    authReady,
    authBusy,
    loadingCloud,
    entries,
    entryMap,
    preferences,
    toastError,
    clearToastError,
    upsertEntry,
    trackMedia,
    updateEpisodeProgress,
    updatePlaybackProgress,
    dismissContinueWatching,
    removeEntry,
    updatePreferences,
    importEntries,
    signInWithGoogle,
    signOutUser,
  } = useWatchlist();

  const {
    mangaEntries,
    mangaEntryMap,
    mangaByAnilistMap,
    mangaByMalMap,
    loadingMangaCloud,
    upsertMangaEntry,
    trackAniListManga,
    trackSourceManga,
    updateChapterProgress,
    updateMangaTotalChapters,
    updateReadingProgress,
    removeMangaEntry,
    importMangaEntries,
  } = useMangaLibrary(user, authReady);

  const handleSaveMalUsername = useCallback(
    (username: string) => updatePreferences({ malUsername: username }),
    [updatePreferences]
  );

  const mal = useMalSync({
    entries,
    entryMap,
    mangaEntries,
    mangaByMalMap,
    mangaByAnilistMap,
    readyForSync: authReady && !loadingCloud && !loadingMangaCloud,
    onImportEntries: importEntries,
    onImportMangaEntries: importMangaEntries,
    onSaveUsername: handleSaveMalUsername,
  });

  const [theme, setTheme] = useState<PortalTheme>(() => {
    try {
      return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage failures
    }
  }, [theme]);

  const [mediaMode, setMediaMode] = useState<AppMediaMode>(() => loadMediaMode());
  const [initialSavedManga] = useState(() => loadSavedMangaSession());
  const [mangaTab, setMangaTab] = useState<MangaNavTab>(() =>
    initialSavedManga?.mangaTab === 'reader' && initialSavedManga.session ? 'reader' : 'library'
  );
  const [browseInitialSubTab, setBrowseInitialSubTab] = useState<MangaBrowseSubTab>('discover');
  const [mangaSearch, setMangaSearch] = useState('');
  const [mangaSession, setMangaSession] = useState<MangaReaderSession | null>(() =>
    initialSavedManga?.mangaTab === 'reader' ? initialSavedManga.session : null
  );
  const [mangaOriginTab, setMangaOriginTab] = useState<MangaNavTab | null>(null);
  const [editingManga, setEditingManga] = useState<MangaEntry | null>(null);
  const [mangaRepos, setMangaRepos] = useState<MangaRepoRecord[]>(() => loadMangaRepos());
  const [installedSources, setInstalledSources] = useState<InstalledMangaSource[]>(() =>
    loadInstalledMangaSources()
  );
  const [syncingMangaTotals, setSyncingMangaTotals] = useState(false);
  const checkedTotalKeysRef = useRef<Set<string>>(new Set());

  const [initialSavedTheater] = useState(() => loadSavedTheaterSession());
  const [activeTab, setActiveTab] = useState<NavTab>(() =>
    initialSavedTheater?.activeTab === 'theater' && initialSavedTheater.session ? 'theater' : 'watchlist'
  );
  const [watchlistSearch, setWatchlistSearch] = useState('');
  const [theaterSession, setTheaterSession] = useState<TheaterSession | null>(() => {
    const s = initialSavedTheater?.session;
    if (!s || initialSavedTheater?.activeTab !== 'theater') return null;
    const savedSec = getSavedEpisodeSeconds(s.anilistId, s.episode);
    return { ...s, startSeconds: savedSec >= 5 ? savedSec : s.startSeconds || 0 };
  });
  const [streamOriginTab, setStreamOriginTab] = useState<NavTab | null>(null);
  const [editingEntry, setEditingEntry] = useState<WatchlistEntry | null>(null);
  const [malModalOpen, setMalModalOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [prefsMenuOpen, setPrefsMenuOpen] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const prefsMenuRef = useRef<HTMLDivElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const mangaTabRef = useRef(mangaTab);
  mangaTabRef.current = mangaTab;

  const entryMapRef = useRef(entryMap);
  entryMapRef.current = entryMap;
  const mangaEntryMapRef = useRef(mangaEntryMap);
  mangaEntryMapRef.current = mangaEntryMap;
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const malRef = useRef(mal);
  malRef.current = mal;

  useEffect(() => {
    if (!prefsMenuOpen && !accountMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (prefsMenuOpen && prefsMenuRef.current && !prefsMenuRef.current.contains(target)) {
        setPrefsMenuOpen(false);
      }
      if (accountMenuOpen && accountMenuRef.current && !accountMenuRef.current.contains(target)) {
        setAccountMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPrefsMenuOpen(false);
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [accountMenuOpen, prefsMenuOpen]);

  useEffect(() => {
    saveActiveTheaterSession(activeTab, theaterSession);
  }, [activeTab, theaterSession]);

  useEffect(() => {
    saveMediaMode(mediaMode);
  }, [mediaMode]);

  useEffect(() => {
    saveActiveMangaSession(mangaTab, mangaSession);
  }, [mangaSession, mangaTab]);

  useEffect(() => {
    if (mal.malOAuthRedirectEvent) {
      setMalModalOpen(true);
      mal.clearMalOAuthRedirectEvent();
    }
  }, [mal.clearMalOAuthRedirectEvent, mal.malOAuthRedirectEvent]);

  useEffect(() => {
    if (!theaterSession || theaterSession.startSeconds >= 5) return;
    const entry = entryMap.get(theaterSession.anilistId);
    if (!entry) return;
    const cloudSec = getSavedEpisodeSeconds(theaterSession.anilistId, theaterSession.episode, entry);
    if (cloudSec >= 5) {
      setTheaterSession((cur) =>
        cur && cur.anilistId === theaterSession.anilistId && cur.episode === theaterSession.episode && cur.startSeconds < 5
          ? { ...cur, startSeconds: cloudSec }
          : cur
      );
    }
  }, [entryMap, theaterSession]);

  const navigateToTab = useCallback(
    (nextTab: NavTab) => {
      if (nextTab === 'theater' && activeTab === 'theater' && theaterSession) {
        setTheaterSession(null);
        setStreamOriginTab(null);
        return;
      }
      if (nextTab !== activeTab) setActiveTab(nextTab);
    },
    [activeTab, theaterSession]
  );

  const handleUpdateTheaterSession = useCallback((next: TheaterSession | null) => {
    if (!next) setStreamOriginTab(null);
    setTheaterSession(next);
  }, []);

  const streamOriginLabel =
    streamOriginTab && streamOriginTab !== 'theater'
      ? NAV_ITEMS.find((n) => n.id === streamOriginTab)?.label || ''
      : '';

  const startStream = useCallback(
    (
      anilistId: number,
      episode: number,
      lang: 'sub' | 'dub',
      entry?: WatchlistEntry,
      media?: AniListMedia
    ) => {
      const targetEp = Math.max(1, episode);
      recordRecentlyWatched(anilistId, targetEp);
      setStreamOriginTab(activeTabRef.current !== 'theater' ? activeTabRef.current : null);
      setTheaterSession({
        anilistId,
        episode: targetEp,
        lang,
        autoplay: preferencesRef.current.autoplay,
        startSeconds: getSavedEpisodeSeconds(anilistId, targetEp, entry),
        ...(media ? { media } : {}),
      });
      setActiveTab('theater');
    },
    []
  );

  const handleWatchEntry = useCallback(
    (entry: WatchlistEntry, episode: number) =>
      startStream(entry.anilistId, episode, entry.preferredLang || preferencesRef.current.preferredLang, entry),
    [startStream]
  );

  const handleWatchOffline = useCallback((meta: OfflineEpisodeMeta) => {
    const tracked = entryMapRef.current.get(meta.anilistId);
    recordRecentlyWatched(meta.anilistId, meta.episode);
    setStreamOriginTab(activeTabRef.current !== 'theater' ? activeTabRef.current : null);
    setTheaterSession({
      anilistId: meta.anilistId,
      episode: meta.episode,
      lang: meta.lang,
      autoplay: preferencesRef.current.autoplay,
      startSeconds: getSavedEpisodeSeconds(meta.anilistId, meta.episode, tracked),
      preferOffline: true,
    });
    setActiveTab('theater');
  }, []);

  const handleWatchMedia = useCallback(
    (media: AniListMedia, episode = 1) => {
      const tracked = entryMapRef.current.get(media.id);
      startStream(media.id, episode, tracked?.preferredLang || preferencesRef.current.preferredLang, tracked, media);
    },
    [startStream]
  );

  const handleWatchRelation = useCallback(
    async (anilistId: number) => {
      const trackedRel = entryMapRef.current.get(anilistId);
      if (trackedRel) {
        handleWatchEntry(trackedRel, getNextEpisodeForEntry(trackedRel));
        return;
      }
      try {
        const media = await fetchAnimeById(anilistId);
        handleWatchMedia(media, 1);
      } catch {
        startStream(anilistId, 1, preferencesRef.current.preferredLang);
      }
    },
    [handleWatchEntry, handleWatchMedia, startStream]
  );

  const handleUpsertAndSync = useCallback(
    async (entry: WatchlistEntry) => {
      await upsertEntry(entry);
      if (malRef.current.malStatus.connected) void malRef.current.pushEntryToMal(entry);
    },
    [upsertEntry]
  );

  const handleStepEpisodeAndSync = useCallback(
    async (anilistId: number, nextEpisode: number) => {
      await updateEpisodeProgress(anilistId, nextEpisode);
      const existing = malRef.current.malStatus.connected ? entryMapRef.current.get(anilistId) : undefined;
      if (!existing) return;
      const clamped = clampInt(nextEpisode, 0, 5000);
      const maxKnown = existing.totalEpisodes > 0 ? Math.min(clamped, existing.totalEpisodes) : clamped;
      const watchStatus = resolveStatusForEpisode(existing.watchStatus, maxKnown, existing.totalEpisodes);
      void malRef.current.pushEntryToMal({ ...existing, currentEpisode: maxKnown, watchStatus });
    },
    [updateEpisodeProgress]
  );

  const handleRemoveAndSync = useCallback(
    async (anilistId: number) => {
      const existing = entryMapRef.current.get(anilistId);
      await removeEntry(anilistId);
      if (malRef.current.malStatus.connected && existing?.malId) {
        void malRef.current.deleteEntryFromMal(existing.malId);
      }
    },
    [removeEntry]
  );

  const handleTrackAndSync = useCallback(
    async (media: AniListMedia, options?: { watchStatus?: WatchStatus; currentEpisode?: number }) => {
      const saved = await trackMedia(media, options);
      if (malRef.current.malStatus.connected) void malRef.current.pushEntryToMal(saved);
    },
    [trackMedia]
  );

  const handleMarkEpisodeWatched = useCallback(
    async (anilistId: number, episode: number, media?: AniListMedia) => {
      recordRecentlyWatched(anilistId, episode);
      await updatePlaybackProgress(anilistId, episode, 0, 0, true);
      if (preferencesRef.current.autoCleanOffline) {
        void deleteOfflineEpisodeForShow(anilistId, episode);
      }
      const existing = entryMapRef.current.get(anilistId);
      if (existing) {
        await handleStepEpisodeAndSync(anilistId, Math.max(existing.currentEpisode, episode));
        return;
      }
      const targetMedia = media ?? (await fetchAnimeById(anilistId).catch(() => null));
      if (targetMedia) {
        await handleTrackAndSync(targetMedia, {
          watchStatus: targetMedia.episodes && episode >= targetMedia.episodes ? 'completed' : 'watching',
          currentEpisode: episode,
        });
      }
    },
    [handleStepEpisodeAndSync, handleTrackAndSync, updatePlaybackProgress]
  );

  const handleQuickAddByRef = useCallback(
    async (input: string) => {
      const media = await resolveAnimeFromReference(input);
      if (!media) throw new Error('Could not find that anime on AniList or MyAnimeList.');
      await handleTrackAndSync(media, { watchStatus: 'plan_to_watch', currentEpisode: 0 });
    },
    [handleTrackAndSync]
  );

  const handleGoDiscover = useCallback(() => navigateToTab('discover'), [navigateToTab]);
  const handleGoTheater = useCallback(() => navigateToTab('theater'), [navigateToTab]);
  const handleOpenMalSync = useCallback(() => setMalModalOpen(true), []);

  const navigateToMangaTab = useCallback(
    (nextTab: MangaNavTab, subTab?: MangaBrowseSubTab) => {
      if (nextTab === 'browse') {
        if (subTab) {
          setBrowseInitialSubTab(subTab);
        } else if (mangaTab !== 'browse') {
          setBrowseInitialSubTab('discover');
        }
      }
      if (nextTab === 'reader' && mangaTab === 'reader' && mangaSession) {
        setMangaSession(null);
        setMangaOriginTab(null);
        return;
      }
      if (nextTab !== mangaTab) setMangaTab(nextTab);
    },
    [mangaSession, mangaTab]
  );

  const handleAddOrUpdateRepo = useCallback((repo: MangaRepoRecord) => {
    setMangaRepos((prev) => {
      const next = prev.some((r) => r.id === repo.id || r.url === repo.url)
        ? prev.map((r) => (r.id === repo.id || r.url === repo.url ? repo : r))
        : [repo, ...prev];
      saveMangaRepos(next);
      return next;
    });
  }, []);

  const handleRemoveRepo = useCallback((repoId: string) => {
    setMangaRepos((prev) => {
      const next = prev.filter((r) => r.id !== repoId);
      saveMangaRepos(next);
      return next;
    });
  }, []);

  const handleInstallExtension = useCallback((ext: MangaRepoExtension, repoUrl: string) => {
    const added = extensionToInstalledSources(ext, repoUrl);
    if (added.length === 0) return;
    setInstalledSources((prev) => {
      const filtered = prev.filter((s) => s.pkg !== ext.pkg);
      const next = [...filtered, ...added];
      saveInstalledMangaSources(next);
      return next;
    });
  }, []);

  const handleUninstallExtension = useCallback((pkg: string) => {
    setInstalledSources((prev) => {
      const builtinFallback = BUILTIN_MANGA_SOURCES.find((b) => b.pkg === pkg);
      const next = builtinFallback
        ? prev.map((s) => (s.pkg === pkg ? builtinFallback : s))
        : prev.filter((s) => s.pkg !== pkg);
      saveInstalledMangaSources(next);
      return next;
    });
  }, []);

  const handleOpenMangaEntry = useCallback((entry: MangaEntry) => {
    setMangaOriginTab(mangaTabRef.current !== 'reader' ? mangaTabRef.current : null);
    setMangaSession({
      mangaKey: entry.mangaKey,
      title: entry.title,
      coverImage: entry.coverImage,
      anilistId: entry.anilistId || undefined,
      sourceId: entry.sourceId || 'weebcentral',
      sourceMangaId: entry.sourceMangaId || '',
      sourceUrl: entry.sourceUrl || '',
      chapterId: entry.resumeChapterId || undefined,
      chapterNumber: entry.resumeChapterNum || undefined,
      startPage: entry.resumePage || 0,
    });
    setMangaTab('reader');
  }, []);

  const handleOpenAniListManga = useCallback(
    (media: AniListMangaMedia) => {
      const tracked = mangaByAnilistMap.get(media.id);
      if (tracked) {
        handleOpenMangaEntry(tracked);
        return;
      }
      setMangaOriginTab(mangaTabRef.current !== 'reader' ? mangaTabRef.current : null);
      setMangaSession({
        mangaKey: makeMangaKey({ anilistId: media.id }),
        title: getMangaDisplayTitle(media),
        coverImage: media.coverImage.extraLarge || media.coverImage.large || media.coverImage.medium || '',
        anilistId: media.id,
        sourceId: 'weebcentral',
        sourceMangaId: '',
        anilistMedia: media,
      });
      setMangaTab('reader');
    },
    [handleOpenMangaEntry, mangaByAnilistMap]
  );

  const handleOpenSourceManga = useCallback((item: MangaSearchResult, source: InstalledMangaSource) => {
    setMangaOriginTab(mangaTabRef.current !== 'reader' ? mangaTabRef.current : null);
    setMangaSession({
      mangaKey: makeMangaKey({ sourceId: item.sourceId || source.sourceId, sourceMangaId: item.sourceMangaId }),
      title: item.title,
      coverImage: item.coverImage,
      sourceId: item.sourceId || (source.adapterId === 'generic' ? source.sourceId : source.adapterId),
      sourceMangaId: item.sourceMangaId,
      sourceUrl: item.sourceUrl,
      baseUrl: item.baseUrl || source.baseUrl,
    });
    setMangaTab('reader');
  }, []);

  const handleOpenUpdateChapter = useCallback(
    async (
      entry: MangaEntry,
      chapter: MangaChapterItem,
      resolved?: { sourceId: string; sourceMangaId: string; sourceUrl: string; totalChapters: number }
    ) => {
      if (resolved && (!entry.sourceMangaId || entry.sourceId !== resolved.sourceId)) {
        void upsertMangaEntry({
          ...entry,
          sourceId: resolved.sourceId,
          sourceMangaId: resolved.sourceMangaId,
          sourceUrl: resolved.sourceUrl,
          totalChapters: entry.totalChapters || resolved.totalChapters,
        });
      }
      setMangaOriginTab(mangaTabRef.current !== 'reader' ? mangaTabRef.current : null);
      setMangaSession({
        mangaKey: entry.mangaKey,
        title: entry.title,
        coverImage: entry.coverImage,
        anilistId: entry.anilistId || undefined,
        sourceId: resolved?.sourceId || entry.sourceId || 'weebcentral',
        sourceMangaId: resolved?.sourceMangaId || entry.sourceMangaId || '',
        sourceUrl: resolved?.sourceUrl || entry.sourceUrl || '',
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        chapterNumber: chapter.chapterNumber,
        startPage: entry.resumeChapterId === chapter.id ? entry.resumePage || 0 : 0,
      });
      setMangaTab('reader');
    },
    [upsertMangaEntry]
  );

  const handleTrackAndBindSource = useCallback(
    async (opts: {
      anilistMedia?: AniListMangaMedia;
      entry?: MangaEntry;
      sourceId: string;
      sourceMangaId: string;
      sourceUrl: string;
      title: string;
      coverImage?: string;
      totalChapters?: number;
    }) => {
      const ownerId = user ? user.uid : 'local';
      let baseEntry: MangaEntry;
      if (opts.entry) {
        baseEntry = {
          ...opts.entry,
          sourceId: opts.sourceId,
          sourceMangaId: opts.sourceMangaId,
          sourceUrl: opts.sourceUrl,
          totalChapters: opts.entry.totalChapters || opts.totalChapters || 0,
        };
      } else if (opts.anilistMedia) {
        baseEntry = createMangaEntryFromAniList(opts.anilistMedia, ownerId, {
          readStatus: 'reading',
          sourceId: opts.sourceId,
          sourceMangaId: opts.sourceMangaId,
          sourceUrl: opts.sourceUrl,
        });
      } else {
        baseEntry = createMangaEntryFromSearch(
          {
            sourceId: opts.sourceId,
            sourceName: opts.sourceId,
            sourceMangaId: opts.sourceMangaId,
            sourceUrl: opts.sourceUrl,
            title: opts.title,
            coverImage: opts.coverImage || '',
          },
          ownerId,
          { readStatus: 'reading' }
        );
        if (opts.totalChapters) baseEntry.totalChapters = opts.totalChapters;
      }
      return upsertMangaEntry(baseEntry);
    },
    [upsertMangaEntry, user]
  );

  const handleUpsertMangaAndSync = useCallback(
    async (entry: MangaEntry) => {
      const saved = await upsertMangaEntry(entry);
      if (malRef.current.malStatus.connected) void malRef.current.pushMangaEntryToMal(saved);
      return saved;
    },
    [upsertMangaEntry]
  );

  const handleStepChapterAndSync = useCallback(
    async (mangaKey: string, nextChapter: number) => {
      await updateChapterProgress(mangaKey, nextChapter);
      const existing = malRef.current.malStatus.connected ? mangaEntryMapRef.current.get(mangaKey) : undefined;
      if (!existing) return;
      const clamped = clampChapterNum(nextChapter);
      const maxKnown = existing.totalChapters > 0 ? Math.min(clamped, existing.totalChapters) : clamped;
      const readStatus = resolveMangaStatusForChapter(existing.readStatus, maxKnown, existing.totalChapters);
      void malRef.current.pushMangaEntryToMal({ ...existing, currentChapter: maxKnown, readStatus });
    },
    [updateChapterProgress]
  );

  const handleRemoveMangaAndSync = useCallback(
    async (mangaKey: string) => {
      const existing = mangaEntryMapRef.current.get(mangaKey);
      await removeMangaEntry(mangaKey);
      if (malRef.current.malStatus.connected && existing?.malId) {
        void malRef.current.deleteMangaFromMal(existing.malId);
      }
    },
    [removeMangaEntry]
  );

  const handleTrackAniListMangaAndSync = useCallback(
    async (media: AniListMangaMedia, options?: { readStatus?: MangaReadStatus; currentChapter?: number }) => {
      const saved = await trackAniListManga(media, options);
      if (malRef.current.malStatus.connected) void malRef.current.pushMangaEntryToMal(saved);
      return saved;
    },
    [trackAniListManga]
  );

  const handleTrackSourceMangaAndSync = useCallback(
    async (item: MangaSearchResult, options?: { readStatus?: MangaReadStatus; currentChapter?: number }) => {
      const saved = await trackSourceManga(item, options);
      if (malRef.current.malStatus.connected) void malRef.current.pushMangaEntryToMal(saved);
      return saved;
    },
    [trackSourceManga]
  );

  const handleTrackAndBindSourceAndSync = useCallback(
    async (opts: Parameters<typeof handleTrackAndBindSource>[0]) => {
      const saved = await handleTrackAndBindSource(opts);
      if (malRef.current.malStatus.connected) void malRef.current.pushMangaEntryToMal(saved);
      return saved;
    },
    [handleTrackAndBindSource]
  );

  const handleUpdateReadingProgressAndSync = useCallback(
    async (
      mangaKey: string,
      chapterId: string,
      chapterNumber: number,
      page: number,
      totalPages: number,
      flushNow = false
    ) => {
      const prev = mangaEntryMapRef.current.get(mangaKey);
      await updateReadingProgress(mangaKey, chapterId, chapterNumber, page, totalPages, flushNow);
      if (!malRef.current.malStatus.connected || !prev) return;
      const cleanCh = clampChapterNum(chapterNumber);
      const nextChapter = Math.max(
        prev.currentChapter,
        prev.totalChapters > 0 ? Math.min(cleanCh, prev.totalChapters) : cleanCh
      );
      if (Math.floor(nextChapter) <= Math.floor(prev.currentChapter)) return;
      const readStatus = resolveMangaStatusForChapter(prev.readStatus, nextChapter, prev.totalChapters);
      void malRef.current.pushMangaEntryToMal({ ...prev, currentChapter: nextChapter, readStatus });
    },
    [updateReadingProgress]
  );

  const handleUpdateMangaTotalChapters = useCallback(
    async (mangaKey: string, totalChapters: number) => {
      const prev = mangaEntryMapRef.current.get(mangaKey);
      await updateMangaTotalChapters(mangaKey, totalChapters);
      if (
        prev &&
        malRef.current.malStatus.connected &&
        prev.readStatus === 'completed' &&
        totalChapters > prev.currentChapter
      ) {
        void malRef.current.pushMangaEntryToMal({ ...prev, totalChapters, currentChapter: totalChapters });
      }
    },
    [updateMangaTotalChapters]
  );

  const syncMangaChapterTotals = useCallback(
    async (forceOngoing = false) => {
      const candidates = mangaEntries
        .filter((e) => {
          if (forceOngoing) return e.totalChapters === 0 || e.releaseStatus !== 'FINISHED';
          return e.totalChapters === 0 && !checkedTotalKeysRef.current.has(e.mangaKey);
        })
        .slice(0, forceOngoing ? 30 : 12);
      if (candidates.length === 0) return;

      for (const c of candidates) checkedTotalKeysRef.current.add(c.mangaKey);
      setSyncingMangaTotals(true);
      try {
        for (let i = 0; i < candidates.length; i += 2) {
          const chunk = candidates.slice(i, i + 2);
          await Promise.all(
            chunk.map(async (entry) => {
              const res = await resolveMangaChapterCount(entry).catch(() => ({ totalChapters: 0 }));
              if (res.totalChapters > 0 && (entry.totalChapters === 0 || res.totalChapters > entry.totalChapters)) {
                await handleUpdateMangaTotalChapters(entry.mangaKey, res.totalChapters);
              }
            })
          );
        }
      } finally {
        setSyncingMangaTotals(false);
      }
    },
    [handleUpdateMangaTotalChapters, mangaEntries]
  );

  useEffect(() => {
    if (mediaMode !== 'manga' || loadingMangaCloud) return;
    const hasUncheckedMissing = mangaEntries.some(
      (e) => e.totalChapters === 0 && !checkedTotalKeysRef.current.has(e.mangaKey)
    );
    if (hasUncheckedMissing) {
      void syncMangaChapterTotals(false);
    }
  }, [loadingMangaCloud, mangaEntries, mediaMode, syncMangaChapterTotals]);

  const handleExportJson = () => {
    const payload = mediaMode === 'manga' ? mangaEntries : entries;
    const prefix = mediaMode === 'manga' ? 'mhc-mangalist' : 'mhc-watchlist';
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${prefix}-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as Array<WatchlistEntry | MangaEntry>;
      if (!Array.isArray(parsed)) {
        setImportNotice('Invalid JSON format: expected an array of entries.');
        return;
      }
      const looksLikeManga = parsed.some((item) => item && typeof item === 'object' && 'mangaKey' in item);
      if (mediaMode === 'manga' || looksLikeManga) {
        let count = 0;
        for (const raw of parsed) {
          if (!raw || typeof raw !== 'object') continue;
          await upsertMangaEntry(sanitizeMangaEntry(raw as MangaEntry, user ? user.uid : 'local'));
          count += 1;
        }
        setImportNotice(`Imported ${count} manga entries into your library.`);
        return;
      }
      setImportNotice(`Imported ${await importEntries(parsed as WatchlistEntry[])} anime entries into your watchlist.`);
    } catch {
      setImportNotice('Could not parse JSON file.');
    }
  };

  const malLabel = mal.malStatus.connected
    ? `MAL Synced (@${mal.malStatus.username || preferences.malUsername})`
    : 'Link MyAnimeList';
  const isActiveMangaReader = mediaMode === 'manga' && mangaTab === 'reader' && Boolean(mangaSession);

  return (
    <div className="min-h-screen bg-[#E9EFF5] dark:bg-[#080D14] text-[#1A2430] dark:text-[#E6EEF6] pb-10">
      <div
        className={`${
          isActiveMangaReader ? 'max-w-[1760px]' : 'max-w-[1360px]'
        } mx-auto bg-white dark:bg-[#0F1722] border-x border-b border-[#98B2CD] dark:border-[#2A4365] shadow-sm min-h-screen flex flex-col`}
      >
        <header className="bg-[linear-gradient(180deg,#A8CEE9_0%,#72A8D8_48%,#5892CA_100%)] dark:bg-[linear-gradient(180deg,#2C5582_0%,#1A3657_50%,#122742_100%)] border-b border-[#3F73A6] dark:border-[#2A496B]">
          <div className="px-4 sm:px-5 pt-3 pb-2.5 flex flex-col md:flex-row md:items-center gap-3">
            <button
              type="button"
              onClick={() => (mediaMode === 'manga' ? setMangaTab('library') : setActiveTab('watchlist'))}
              className="flex items-center gap-2 shrink-0 text-left group"
            >
              <MhcLogo />
              <span className="text-[14px] sm:text-[15px] font-extrabold tracking-tight text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.38)] group-hover:brightness-110 leading-tight whitespace-nowrap">
                MHC
              </span>
            </button>

            <div className="flex-1 min-w-0 w-full">
              <div className="flex items-center gap-1.5 bg-[#D6EBAD] dark:bg-[#1E2E14] border border-[#79AC30] dark:border-[#5D8C22] p-1 rounded-xs shadow-inner">
                <input
                  type="search"
                  value={mediaMode === 'manga' ? mangaSearch : watchlistSearch}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (mediaMode === 'manga') {
                      setMangaSearch(val);
                      if (mangaTab !== 'library') setMangaTab('library');
                    } else {
                      setWatchlistSearch(val);
                      if (activeTab !== 'watchlist') setActiveTab('watchlist');
                    }
                  }}
                  placeholder={mediaMode === 'manga' ? 'Filter your manga library...' : 'Filter your anime list...'}
                  aria-label={mediaMode === 'manga' ? 'Filter your manga library' : 'Filter your anime list'}
                  className={`flex-1 min-w-0 px-2.5 py-1 text-xs ${INPUT_CLS}`}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (mediaMode === 'manga') {
                      if (mangaSearch) setMangaSearch('');
                      else navigateToMangaTab('browse', 'discover');
                    } else {
                      if (watchlistSearch) setWatchlistSearch('');
                      else navigateToTab('discover');
                    }
                  }}
                  className={`px-3 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${BTN_GREEN}`}
                >
                  {(mediaMode === 'manga' ? mangaSearch : watchlistSearch) ? 'Clear' : 'Browse All'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 shrink-0">
              <PWAInstallButton />

              <div className="relative" ref={prefsMenuRef}>
                <button
                  type="button"
                  onClick={() => {
                    setPrefsMenuOpen((o) => !o);
                    setAccountMenuOpen(false);
                  }}
                  aria-expanded={prefsMenuOpen}
                  aria-haspopup="menu"
                  aria-label="Player & offline preferences"
                  title="Player & offline preferences"
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold shadow-xs whitespace-nowrap shrink-0 ${BTN_SILVER}`}
                >
                  <Settings className="w-3.5 h-3.5 text-[#1E4770] dark:text-[#7CC4FA]" />
                  <span className="hidden sm:inline">Prefs</span>
                </button>
                {prefsMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-64 bg-white dark:bg-[#0F1722] border border-[#6D9BC7] dark:border-[#345982] rounded-xs p-2.5 shadow-xl z-40 space-y-2 text-[#1A2430] dark:text-[#E6EEF6]"
                  >
                    <p className="text-[11px] font-bold uppercase tracking-wide text-[#355A82] dark:text-[#93ADC7] border-b border-[#D7E1EC] dark:border-[#213347] pb-1">
                      Player &amp; Offline Settings
                    </p>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span>Default Audio</span>
                      <button
                        type="button"
                        onClick={() =>
                          void updatePreferences({ preferredLang: preferences.preferredLang === 'sub' ? 'dub' : 'sub' })
                        }
                        className={`px-2 py-0.5 text-xs font-bold ${BTN_SILVER}`}
                      >
                        {preferences.preferredLang.toUpperCase()}
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span>Default Quality</span>
                      <select
                        value={preferences.preferredQuality || 'auto'}
                        onChange={(e) => void updatePreferences({ preferredQuality: e.target.value as VideoQuality })}
                        aria-label="Default video quality"
                        className={`px-1.5 py-0.5 text-xs font-bold ${INPUT_CLS}`}
                      >
                        <option value="auto">Auto</option>
                        <option value="1080p">1080p</option>
                        <option value="720p">720p</option>
                        <option value="480p">480p</option>
                      </select>
                    </div>
                    {[
                      { key: 'autoSkipIntro' as const, label: 'Auto-skip intro' },
                      { key: 'autoCleanOffline' as const, label: 'Auto-remove watched offline' },
                      { key: 'autoPreloadNext' as const, label: 'Auto-preload next on Wi-Fi' },
                    ].map((opt) => {
                      const on = Boolean(preferences[opt.key]);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => void updatePreferences({ [opt.key]: !on })}
                          className="w-full flex items-center justify-between gap-2 py-1 text-left text-xs hover:bg-[#EDF4FB] dark:hover:bg-[#19283B] px-1 rounded-xs"
                        >
                          <span>{opt.label}</span>
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-bold border rounded-xs ${
                              on
                                ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30]'
                                : 'bg-[#F4F8FC] dark:bg-[#131E2C] text-[#5D738A] border-[#B8C9DA] dark:border-[#2E4866]'
                            }`}
                          >
                            {on ? 'ON' : 'OFF'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                aria-label={theme === 'light' ? 'Switch to Dark Y2K theme' : 'Switch to Light Y2K theme'}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold shadow-xs whitespace-nowrap shrink-0 ${BTN_SILVER}`}
              >
                {theme === 'light' ? <Moon className="w-3.5 h-3.5 text-[#1E4770]" /> : <Sun className="w-3.5 h-3.5 text-[#FBBF24]" />}
                {theme === 'light' ? 'Dark Mode' : 'Light Mode'}
              </button>

              <div className="relative" ref={accountMenuRef}>
                {!authReady ? (
                  <span className="text-xs text-white/90 whitespace-nowrap">Loading...</span>
                ) : user ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen((o) => !o);
                        setPrefsMenuOpen(false);
                      }}
                      aria-expanded={accountMenuOpen}
                      aria-haspopup="menu"
                      className={`px-3 py-1.5 text-xs font-bold shadow-xs whitespace-nowrap max-w-[160px] truncate ${BTN_GOLD}`}
                    >
                      {user.displayName || user.email || 'Account'}
                    </button>
                    {accountMenuOpen && (
                      <div
                        role="menu"
                        className="absolute right-0 mt-1.5 w-56 bg-white dark:bg-[#0F1722] border border-[#6D9BC7] dark:border-[#345982] rounded-xs p-2 shadow-xl z-40 space-y-1 text-[#1A2430] dark:text-[#E6EEF6]"
                      >
                        <div className="px-2.5 py-1.5 border-b border-[#D7E1EC] dark:border-[#213347]">
                          <p className="text-xs font-bold truncate">{user.displayName || 'Signed in'}</p>
                          <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7] truncate">{user.email}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void updatePreferences({ preferredLang: preferences.preferredLang === 'sub' ? 'dub' : 'sub' })
                          }
                          className="w-full text-left px-2.5 py-1.5 text-xs hover:bg-[#EDF4FB] dark:hover:bg-[#19283B]"
                        >
                          Default track: <strong>{preferences.preferredLang.toUpperCase()}</strong>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            setMalModalOpen(true);
                          }}
                          className="w-full text-left px-2.5 py-1.5 text-xs text-[#004C99] dark:text-[#7CC4FA] font-bold hover:bg-[#EDF4FB] dark:hover:bg-[#19283B]"
                        >
                          {mal.malStatus.connected
                            ? `MAL Sync: @${mal.malStatus.username || preferences.malUsername}`
                            : preferences.malUsername
                              ? `MyAnimeList: @${preferences.malUsername}`
                              : 'Link MyAnimeList'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            void signOutUser();
                          }}
                          disabled={authBusy}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs font-bold text-[#B91C1C] dark:text-rose-400 hover:bg-[#FEF2F2] dark:hover:bg-rose-950/40"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          Sign out
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => void signInWithGoogle()}
                    disabled={authBusy}
                    className={`px-3.5 py-1.5 text-xs font-bold disabled:opacity-50 whitespace-nowrap ${BTN_GOLD}`}
                  >
                    {authBusy ? 'Connecting...' : 'Sign in to Sync'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="px-4 sm:px-5 flex flex-wrap items-end justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-end gap-3">
              <div
                role="group"
                aria-label="Switch media mode"
                className="mb-1 flex items-center p-0.5 rounded-xs bg-[#1E4770]/50 dark:bg-[#0B1624] border border-[#3B6D9E] dark:border-[#2E4F75]"
              >
                <button
                  type="button"
                  onClick={() => setMediaMode('anime')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-xs transition-colors whitespace-nowrap shrink-0 ${
                    mediaMode === 'anime'
                      ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] shadow-xs'
                      : 'text-[#DCE7F2] hover:text-white'
                  }`}
                >
                  <Film className="w-3 h-3" />
                  Anime
                </button>
                <button
                  type="button"
                  onClick={() => setMediaMode('manga')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-xs transition-colors whitespace-nowrap shrink-0 ${
                    mediaMode === 'manga'
                      ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] shadow-xs'
                      : 'text-[#DCE7F2] hover:text-white'
                  }`}
                >
                  <BookOpen className="w-3 h-3" />
                  Manga
                </button>
              </div>

              <nav aria-label="Primary navigation" className="flex items-end gap-1.5 text-xs font-bold">
                {(mediaMode === 'manga' ? MANGA_NAV_ITEMS : NAV_ITEMS).map((item) => {
                  const active = mediaMode === 'manga' ? mangaTab === item.id : activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() =>
                        mediaMode === 'manga'
                          ? navigateToMangaTab(item.id as MangaNavTab)
                          : navigateToTab(item.id as NavTab)
                      }
                      className={`px-3.5 py-1.5 rounded-t-md transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-white dark:bg-[#0F1722] text-[#1E4770] dark:text-[#7CC4FA] border-t border-x border-[#497FB3] dark:border-[#345982] shadow-xs'
                          : 'text-white hover:underline'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>
            </div>

            {mediaMode === 'manga' ? (
              <div className="hidden sm:flex items-center gap-4 pb-1.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setMalModalOpen(true)}
                  className="text-[#FFE27D] hover:underline whitespace-nowrap"
                >
                  {malLabel}
                </button>
                <button
                  type="button"
                  onClick={() => navigateToMangaTab('browse', 'repos')}
                  className="text-[#FFE27D] hover:underline whitespace-nowrap"
                >
                  Repos &amp; Sources ({installedSources.length})
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setMalModalOpen(true)}
                className="hidden sm:inline pb-1.5 text-[11px] font-bold text-[#FFE27D] hover:underline whitespace-nowrap"
              >
                {malLabel}
              </button>
            )}
          </div>
        </header>

        <main className={`flex-1 ${isActiveMangaReader ? 'p-2.5 sm:p-3.5' : 'p-4 sm:p-5'}`}>
          {toastError && (
            <div className="mb-4 bg-[#FEF2F2] dark:bg-rose-950/40 border border-[#FCA5A5] dark:border-rose-700/60 px-4 py-2.5 flex items-center justify-between gap-4">
              <p className="text-xs text-[#991B1B] dark:text-rose-300">{toastError}</p>
              <button
                type="button"
                onClick={clearToastError}
                className="text-xs font-bold text-[#991B1B] dark:text-rose-300 underline whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {importNotice && (
            <div className="mb-4 bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#6D9BC7] dark:border-[#34506E] px-4 py-2.5 flex items-center justify-between gap-4">
              <p className="text-xs text-[#1E4770] dark:text-[#E6EEF6]">{importNotice}</p>
              <button
                type="button"
                onClick={() => setImportNotice(null)}
                className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] underline whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          <Suspense fallback={<ViewLoadingFallback />}>
            {mediaMode === 'anime' && activeTab === 'watchlist' && (
            <WatchlistView
              entries={entries}
              loading={loadingCloud}
              userName={user?.displayName || ''}
              searchQuery={watchlistSearch}
              onSearchQueryChange={setWatchlistSearch}
              linkedMalUsername={mal.malStatus.username || preferences.malUsername}
              malConnected={mal.malStatus.connected}
              malSyncing={mal.malSyncing}
              onWatch={handleWatchEntry}
              onStepEpisode={handleStepEpisodeAndSync}
              onEdit={setEditingEntry}
              onGoDiscover={handleGoDiscover}
              onGoTheater={handleGoTheater}
              onQuickAddByRef={handleQuickAddByRef}
              onOpenMalSync={handleOpenMalSync}
              onSyncMalNow={async () => {
                const res = await mal.reconcileWithMal(false);
                if (res) {
                  const detail =
                    res.mangaPulled > 0 || res.mangaPushed > 0
                      ? ` (${res.pulled} pulled / ${res.pushed} pushed anime, ${res.mangaPulled} pulled / ${res.mangaPushed} pushed manga)`
                      : ` (${res.pulled} pulled, ${res.pushed} pushed)`;
                  setImportNotice(`Synced with MyAnimeList${detail}.`);
                }
              }}
            />
          )}

          {mediaMode === 'anime' && (activeTab === 'discover' || activeTab === 'airing') && (
            <DiscoverView
              mode={activeTab}
              entries={entries}
              entryMap={entryMap}
              onWatchMedia={handleWatchMedia}
              onTrackMedia={(media) =>
                handleTrackAndSync(media, {
                  watchStatus: activeTab === 'airing' ? 'watching' : 'plan_to_watch',
                  currentEpisode: 0,
                })
              }
              onEditEntry={setEditingEntry}
            />
          )}

          {mediaMode === 'anime' && activeTab === 'theater' && (
            <TheaterView
              session={theaterSession}
              entries={entries}
              entryMap={entryMap}
              userName={user?.displayName || ''}
              defaultLang={preferences.preferredLang}
              defaultAutoplay={preferences.autoplay}
              preferences={preferences}
              onUpdatePreferences={updatePreferences}
              onUpdateSession={handleUpdateTheaterSession}
              onWatchEntry={handleWatchEntry}
              onWatchOffline={handleWatchOffline}
              onWatchMedia={handleWatchMedia}
              onMarkEpisodeWatched={handleMarkEpisodeWatched}
              onSavePlaybackProgress={updatePlaybackProgress}
              onDismissContinueWatching={dismissContinueWatching}
              onUpdateEntry={handleUpsertAndSync}
              onTrackMedia={(media, status) =>
                handleTrackAndSync(media, { watchStatus: status ?? 'watching', currentEpisode: 0 })
              }
              onGoDiscover={() => navigateToTab('discover')}
              onBack={
                streamOriginLabel
                  ? () => {
                      if (streamOriginTab && streamOriginTab !== 'theater') {
                        setActiveTab(streamOriginTab);
                        setStreamOriginTab(null);
                      }
                    }
                  : undefined
              }
              backLabel={streamOriginLabel}
            />
          )}

          {mediaMode === 'manga' && mangaTab === 'library' && (
            <MangaLibraryView
              entries={mangaEntries}
              loading={loadingMangaCloud}
              userName={user?.displayName || ''}
              searchQuery={mangaSearch}
              onSearchQueryChange={setMangaSearch}
              onReadEntry={handleOpenMangaEntry}
              onStepChapter={handleStepChapterAndSync}
              onEdit={setEditingManga}
              onRefreshChapterTotals={() => syncMangaChapterTotals(true)}
              syncingTotals={syncingMangaTotals}
              onGoBrowse={() => navigateToMangaTab('browse', 'discover')}
              onGoRepos={() => navigateToMangaTab('browse', 'repos')}
            />
          )}

          {mediaMode === 'manga' && mangaTab === 'updates' && (
            <MangaUpdatesView
              mangaEntries={mangaEntries}
              installedSources={installedSources}
              onOpenChapter={(entry, chapter, resolved) => void handleOpenUpdateChapter(entry, chapter, resolved)}
              onOpenEntry={handleOpenMangaEntry}
              onSyncTotalChapters={handleUpdateMangaTotalChapters}
              onGoBrowse={() => navigateToMangaTab('browse', 'discover')}
            />
          )}

          {mediaMode === 'manga' && mangaTab === 'browse' && (
            <MangaBrowseView
              initialSubTab={browseInitialSubTab}
              onSubTabChange={setBrowseInitialSubTab}
              mangaEntries={mangaEntries}
              mangaByAnilistMap={mangaByAnilistMap}
              repos={mangaRepos}
              installedSources={installedSources}
              onAddOrUpdateRepo={handleAddOrUpdateRepo}
              onRemoveRepo={handleRemoveRepo}
              onInstallExtension={handleInstallExtension}
              onUninstallExtension={handleUninstallExtension}
              onOpenAniListManga={handleOpenAniListManga}
              onTrackAniListManga={async (media) => {
                await handleTrackAniListMangaAndSync(media, { readStatus: 'plan_to_read', currentChapter: 0 });
              }}
              onOpenSourceManga={handleOpenSourceManga}
              onTrackSourceManga={async (item) => {
                await handleTrackSourceMangaAndSync(item, { readStatus: 'plan_to_read', currentChapter: 0 });
              }}
              onEditEntry={setEditingManga}
            />
          )}

          {mediaMode === 'manga' && mangaTab === 'reader' && (
            <MangaReaderView
              session={mangaSession}
              entries={mangaEntries}
              mangaEntryMap={mangaEntryMap}
              mangaByAnilistMap={mangaByAnilistMap}
              installedSources={installedSources}
              userName={user?.displayName || ''}
              onUpdateSession={(next) => {
                if (!next) setMangaOriginTab(null);
                setMangaSession(next);
              }}
              onOpenEntry={handleOpenMangaEntry}
              onOpenRelatedAnime={(animeId) => {
                setMediaMode('anime');
                const trackedAnime = entryMap.get(animeId);
                if (trackedAnime) {
                  handleWatchEntry(trackedAnime, getNextEpisodeForEntry(trackedAnime));
                } else {
                  setStreamOriginTab(null);
                  setTheaterSession({
                    anilistId: animeId,
                    episode: 1,
                    lang: preferences.preferredLang,
                    autoplay: preferences.autoplay,
                    startSeconds: 0,
                  });
                  setActiveTab('theater');
                }
              }}
              onTrackAndBindSource={handleTrackAndBindSourceAndSync}
              onUpdateReadingProgress={handleUpdateReadingProgressAndSync}
              onUpdateEntry={handleUpsertMangaAndSync}
              onStepChapter={handleStepChapterAndSync}
              onUpdateTotalChapters={handleUpdateMangaTotalChapters}
              onGoLibrary={() => navigateToMangaTab('library')}
              onGoBrowse={() => navigateToMangaTab('browse', 'discover')}
              onBack={
                mangaOriginTab && mangaOriginTab !== 'reader'
                  ? () => {
                      setMangaTab(mangaOriginTab);
                      setMangaOriginTab(null);
                    }
                  : undefined
              }
              backLabel={
                mangaOriginTab && mangaOriginTab !== 'reader'
                  ? MANGA_NAV_ITEMS.find((n) => n.id === mangaOriginTab)?.label || 'Back'
                  : undefined
              }
            />
          )}
          </Suspense>
        </main>

        <footer className="border-t border-[#C5D5E5] dark:border-[#2A425C] bg-[#F4F8FC] dark:bg-[#131E2C] px-4 sm:px-5 py-3.5">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#4C5F73] dark:text-[#93ADC7]">
            <div className="flex items-center gap-2">
              <strong className="text-[#1E4770] dark:text-[#E6EEF6]">MHC</strong>
              <span aria-hidden="true">·</span>
              <span>Catalog via AniList</span>
              <span aria-hidden="true">·</span>
              <span>
                {mediaMode === 'manga'
                  ? `Manga via ${installedSources.length} active sources`
                  : 'Streams via aniembed.se'}
              </span>
            </div>

            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={handleExportJson}
                disabled={(mediaMode === 'manga' ? mangaEntries.length : entries.length) === 0}
                className="inline-flex items-center gap-1.5 text-[#004C99] dark:text-[#7CC4FA] font-bold hover:underline disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Export JSON
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 text-[#004C99] dark:text-[#7CC4FA] font-bold hover:underline whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                Import JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
            </div>
          </div>
        </footer>
      </div>

      <Suspense fallback={null}>
        {editingEntry && (
          <EditEntryModal
            entry={editingEntry}
            onClose={() => setEditingEntry(null)}
            onSave={handleUpsertAndSync}
            onDelete={handleRemoveAndSync}
            onWatch={handleWatchEntry}
            onWatchRelation={(id) => void handleWatchRelation(id)}
          />
        )}

        {editingManga && (
          <EditMangaModal
            entry={editingManga}
            onClose={() => setEditingManga(null)}
            onSave={handleUpsertMangaAndSync}
            onDelete={handleRemoveMangaAndSync}
            onRead={handleOpenMangaEntry}
          />
        )}

        {malModalOpen && (
          <MalSyncModal
            open={malModalOpen}
            linkedUsername={mal.malStatus.username || preferences.malUsername || ''}
            malStatus={mal.malStatus}
            malBackendUnavailable={mal.malBackendUnavailable}
            malRedirectUriMismatch={mal.malRedirectUriMismatch}
            malConnecting={mal.malConnecting}
            malPendingAuthUrl={mal.malPendingAuthUrl}
            malSyncing={mal.malSyncing}
            lastSyncedAt={mal.lastSyncedAt}
            malSyncError={mal.malSyncError}
            onClose={() => setMalModalOpen(false)}
            onRefreshStatus={mal.refreshStatus}
            onCancelConnect={mal.cancelConnecting}
            onConnectOAuth={mal.connectWithOAuth}
            onGenerateManualAuthLink={mal.generateManualAuthLink}
            onCompleteManualOAuth={mal.completeManualOAuth}
            onConnectWithAccessToken={mal.connectWithAccessToken}
            onDisconnectOAuth={mal.disconnectOAuth}
            onReconcileNow={() => mal.reconcileWithMal(false)}
            onImportEntries={importEntries}
            onImportMangaEntries={importMangaEntries}
            onSaveUsername={handleSaveMalUsername}
          />
        )}
      </Suspense>

      <OfflineIndicator />
    </div>
  );
}
