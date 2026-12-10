export type AppMediaMode = 'anime' | 'manga';

export type MangaNavTab = 'library' | 'updates' | 'browse' | 'reader';

export type MangaReadStatus =
  | 'reading'
  | 'plan_to_read'
  | 'completed'
  | 'on_hold'
  | 'dropped';

export type MangaReadingMode = 'vertical' | 'ltr' | 'rtl';

export type MangaFitMode = 'width' | 'height' | 'original';

export interface MangaRepoSource {
  id: string;
  name: string;
  lang: string;
  baseUrl: string;
}

export interface MangaRepoExtension {
  name: string;
  pkg: string;
  apk?: string;
  lang: string;
  code: number;
  version: string;
  nsfw: number;
  icon?: string;
  sources: MangaRepoSource[];
}

export interface MangaRepoResponse {
  repoUrl: string;
  resolvedUrl: string;
  upgradedFromJson?: boolean;
  repoName?: string;
  repoIcon?: string;
  note?: string;
  extensions: MangaRepoExtension[];
}

export interface MangaRepoRecord {
  id: string;
  url: string;
  resolvedUrl: string;
  name: string;
  icon?: string;
  extensionCount: number;
  addedAtMs: number;
  lastSyncedAtMs: number;
  note?: string;
  extensions: MangaRepoExtension[];
}

export interface InstalledMangaSource {
  sourceId: string;
  adapterId: string;
  pkg: string;
  name: string;
  lang: string;
  baseUrl: string;
  icon?: string;
  version: string;
  nsfw: boolean;
  repoUrl: string;
  builtIn?: boolean;
  installedAtMs: number;
}

export interface MangaSearchResult {
  sourceId: string;
  sourceName: string;
  sourceMangaId: string;
  sourceUrl: string;
  title: string;
  coverImage: string;
  latestChapterLabel?: string;
  status?: string;
  year?: string;
  genres?: string[];
  baseUrl?: string;
}

export interface MangaChapterItem {
  id: string;
  title: string;
  chapterNumber: number;
  url: string;
  uploadedAt?: string;
}

export interface MangaSeriesDetail {
  sourceId: string;
  sourceName: string;
  sourceMangaId: string;
  sourceUrl: string;
  title: string;
  altTitles?: string[];
  author?: string;
  description?: string;
  coverImage: string;
  status?: string;
  genres: string[];
  chapters: MangaChapterItem[];
  totalChapters?: number;
  sourceBlocked?: boolean;
  warning?: string;
}

export interface MangaPageImage {
  index: number;
  url: string;
}

export interface MangaPagesResult {
  sourceId: string;
  chapterId: string;
  pages: MangaPageImage[];
  sourceBlocked?: boolean;
  warning?: string;
}

export interface MangaRelationEdge {
  relationType: string;
  node: {
    id: number;
    type: 'ANIME' | 'MANGA';
    title: {
      romaji: string;
      english: string | null;
      native: string | null;
    };
    format: string | null;
    chapters?: number | null;
    episodes?: number | null;
    coverImage: {
      extraLarge?: string | null;
      large: string | null;
      medium?: string | null;
    };
  };
}

export interface AniListMangaMedia {
  id: number;
  idMal?: number | null;
  title: {
    romaji: string;
    english: string | null;
    native: string | null;
  };
  coverImage: {
    extraLarge: string | null;
    large: string | null;
    medium: string | null;
    color: string | null;
  };
  bannerImage: string | null;
  format: string | null;
  status: string | null;
  chapters: number | null;
  volumes: number | null;
  countryOfOrigin?: string | null;
  averageScore: number | null;
  startDate?: {
    year?: number | null;
  } | null;
  genres: string[];
  description: string | null;
  staff?: {
    nodes: Array<{ name: { full: string } }>;
  };
  relations?: {
    edges: MangaRelationEdge[];
  } | null;
}

export interface MangaEntry {
  ownerId: string;
  mangaKey: string;
  anilistId: number;
  malId?: number;
  sourceId: string;
  sourceMangaId: string;
  sourceUrl: string;
  title: string;
  titleRomaji: string;
  coverImage: string;
  bannerImage: string;
  format: string;
  releaseStatus: string;
  readStatus: MangaReadStatus;
  currentChapter: number;
  totalChapters: number;
  rating: number;
  notes: string;
  genres: string[];
  collections?: string[];
  resumeChapterId?: string;
  resumeChapterNum?: number;
  resumePage?: number;
  resumeTotalPages?: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface MangaReaderSession {
  mangaKey: string;
  title: string;
  coverImage?: string;
  anilistId?: number;
  sourceId: string;
  sourceMangaId: string;
  sourceUrl?: string;
  baseUrl?: string;
  chapterId?: string;
  chapterTitle?: string;
  chapterNumber?: number;
  startPage?: number;
  anilistMedia?: AniListMangaMedia;
}
