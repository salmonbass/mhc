import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { AppMediaMode, MangaNavTab } from '../types/manga';
import type { NavTab } from '../types/anime';

import {
  blobToDataUrl,
  getImportedImageAsset,
  saveImportedImageDataUrl,
} from './customMediaStorage';

export type AccentPalette =
  | 'portal'
  | 'ocean'
  | 'sakura'
  | 'cyber'
  | 'emerald'
  | 'crimson'
  | 'violet'
  | 'amber'
  | 'slate'
  | 'custom';
export type BackgroundThemePreset =
  | 'default'
  | 'theme_match'
  | 'gradient_mesh'
  | 'grid_blueprint'
  | 'dots_paper'
  | 'diagonal_weave'
  | 'sunset_aurora'
  | 'midnight_cosmos'
  | 'custom_color'
  | 'custom_image';
export type ImageSourceMode = 'none' | 'asset' | 'url';
export type BackgroundFitMode = 'cover' | 'contain' | 'tile';
export type BackgroundBlurLevel = 0 | 4 | 10 | 18;
export type BackgroundDimLevel = 0 | 20 | 40 | 60 | 75;
export type SurfaceOpacityLevel = 100 | 95 | 88 | 80 | 70;

export type FontStyle = 'portal' | 'modern' | 'editorial' | 'mono';
export type UiScale = 'sm' | 'md' | 'lg';
export type CornerStyle = 'sharp' | 'classic' | 'rounded';
export type MotionMode = 'system' | 'reduce' | 'full';
export type ContainerWidth = 'compact' | 'standard' | 'wide' | 'full';
export type GridDensity = 'compact' | 'standard' | 'cozy';
export type LibraryListLayout = 'standard' | 'condensed' | 'boxes';
export type LibraryListSort = 'updated' | 'title' | 'rating' | 'progress';
export type StartupMediaMode = 'remember' | AppMediaMode;
export type StartupAnimeTab = Exclude<NavTab, 'theater'>;
export type StartupMangaTab = Exclude<MangaNavTab, 'reader'>;
export type PlaybackSpeedOption = 0.75 | 1 | 1.25 | 1.5 | 2;
export type UpNextCountdownOption = 0 | 3 | 5 | 10;
export type ReaderBrightnessOption = 100 | 85 | 70;
export type DefaultPlayerMode = 'embed' | 'direct';

export interface AppearanceSettings {
  // Appearance & Theme
  accentPalette: AccentPalette;
  customAccentHex: string;
  fontStyle: FontStyle;
  uiScale: UiScale;
  cornerStyle: CornerStyle;
  motionMode: MotionMode;
  cardHoverEffects: boolean;

  // Background & Custom Imagery
  bgThemePreset: BackgroundThemePreset;
  customBgHex: string;
  customBgSecondaryHex: string;
  bgImageSource: ImageSourceMode;
  bgImageAssetId: string;
  bgImageUrl: string;
  bgImageFit: BackgroundFitMode;
  bgImageBlur: BackgroundBlurLevel;
  bgImageDim: BackgroundDimLevel;
  surfaceOpacity: SurfaceOpacityLevel;
  headerImageSource: ImageSourceMode;
  headerImageAssetId: string;
  headerImageUrl: string;

  // Layout & Display
  containerWidth: ContainerWidth;
  stickyHeader: boolean;
  gridDensity: GridDensity;
  showGreeting: boolean;
  showStatsGrid: boolean;
  showLibrarySidebar: boolean;
  showProgressBars: boolean;
  showAltTitles: boolean;
  showScoreBadges: boolean;
  showNotesAndShelves: boolean;

  // Startup & Defaults
  enableMangaMode: boolean;
  startupMediaMode: StartupMediaMode;
  defaultAnimeTab: StartupAnimeTab;
  defaultMangaTab: StartupMangaTab;
  defaultWatchlistLayout: LibraryListLayout;
  defaultMangaLayout: LibraryListLayout;
  defaultListSort: LibraryListSort;

  // Extended Player & Reader
  defaultPlayerMode: DefaultPlayerMode;
  dataSaverMode: boolean;
  playbackRate: PlaybackSpeedOption;
  upNextCountdownSec: UpNextCountdownOption;
  showTheaterSeriesInfo: boolean;
  readerBrightness: ReaderBrightnessOption;
  readerWarmTint: boolean;
  readerPreloadChapters: boolean;
}

export const APPEARANCE_STORAGE_KEY = 'mhc_appearance_v1';
const CHANGE_EVENT = 'mhc:appearance-changed';

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  accentPalette: 'portal',
  customAccentHex: '#5892CA',
  fontStyle: 'portal',
  uiScale: 'md',
  cornerStyle: 'classic',
  motionMode: 'system',
  cardHoverEffects: true,

  bgThemePreset: 'default',
  customBgHex: '#DCE8F5',
  customBgSecondaryHex: '#F2F7FC',
  bgImageSource: 'none',
  bgImageAssetId: '',
  bgImageUrl: '',
  bgImageFit: 'cover',
  bgImageBlur: 0,
  bgImageDim: 20,
  surfaceOpacity: 100,
  headerImageSource: 'none',
  headerImageAssetId: '',
  headerImageUrl: '',

  containerWidth: 'standard',
  stickyHeader: false,
  gridDensity: 'standard',
  showGreeting: true,
  showStatsGrid: true,
  showLibrarySidebar: true,
  showProgressBars: true,
  showAltTitles: true,
  showScoreBadges: true,
  showNotesAndShelves: true,

  enableMangaMode: false,
  startupMediaMode: 'remember',
  defaultAnimeTab: 'watchlist',
  defaultMangaTab: 'library',
  defaultWatchlistLayout: 'standard',
  defaultMangaLayout: 'standard',
  defaultListSort: 'updated',

  defaultPlayerMode: 'embed',
  dataSaverMode: false,
  playbackRate: 1,
  upNextCountdownSec: 5,
  showTheaterSeriesInfo: true,
  readerBrightness: 100,
  readerWarmTint: false,
  readerPreloadChapters: true,
};

const VALID_ACCENTS: readonly AccentPalette[] = [
  'portal',
  'ocean',
  'sakura',
  'cyber',
  'emerald',
  'crimson',
  'violet',
  'amber',
  'slate',
  'custom',
];
const VALID_BG_PRESETS: readonly BackgroundThemePreset[] = [
  'default',
  'theme_match',
  'gradient_mesh',
  'grid_blueprint',
  'dots_paper',
  'diagonal_weave',
  'sunset_aurora',
  'midnight_cosmos',
  'custom_color',
  'custom_image',
];
const VALID_IMAGE_SOURCES: readonly ImageSourceMode[] = ['none', 'asset', 'url'];
const VALID_BG_FITS: readonly BackgroundFitMode[] = ['cover', 'contain', 'tile'];
const VALID_BG_BLURS: readonly BackgroundBlurLevel[] = [0, 4, 10, 18];
const VALID_BG_DIMS: readonly BackgroundDimLevel[] = [0, 20, 40, 60, 75];
const VALID_SURFACE_OPACITIES: readonly SurfaceOpacityLevel[] = [100, 95, 88, 80, 70];
const VALID_FONTS: readonly FontStyle[] = ['portal', 'modern', 'editorial', 'mono'];
const VALID_SCALES: readonly UiScale[] = ['sm', 'md', 'lg'];
const VALID_CORNERS: readonly CornerStyle[] = ['sharp', 'classic', 'rounded'];
const VALID_MOTION: readonly MotionMode[] = ['system', 'reduce', 'full'];
const VALID_WIDTHS: readonly ContainerWidth[] = ['compact', 'standard', 'wide', 'full'];
const VALID_DENSITIES: readonly GridDensity[] = ['compact', 'standard', 'cozy'];
const VALID_LAYOUTS: readonly LibraryListLayout[] = ['standard', 'condensed', 'boxes'];
const VALID_SORTS: readonly LibraryListSort[] = ['updated', 'title', 'rating', 'progress'];
const VALID_STARTUP_MODES: readonly StartupMediaMode[] = ['remember', 'anime', 'manga'];
const VALID_ANIME_TABS: readonly StartupAnimeTab[] = ['watchlist', 'discover', 'airing'];
const VALID_MANGA_TABS: readonly StartupMangaTab[] = ['library', 'browse', 'updates'];
const VALID_SPEEDS: readonly PlaybackSpeedOption[] = [0.75, 1, 1.25, 1.5, 2];
const VALID_COUNTDOWNS: readonly UpNextCountdownOption[] = [0, 3, 5, 10];
const VALID_BRIGHTNESS: readonly ReaderBrightnessOption[] = [100, 85, 70];
const VALID_PLAYER_MODES: readonly DefaultPlayerMode[] = ['embed', 'direct'];

function pickValid<T>(val: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(val as T) ? (val as T) : fallback;
}

export function sanitizeHexColor(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase();
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) return `#${trimmed.toUpperCase()}`;
  return fallback;
}

export function sanitizeImageUrl(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 4000);
  if (/^data:image\/(png|jpeg|jpg|webp|gif|avif)(?:;charset=[^;]+)?;base64,/i.test(trimmed)) {
    return trimmed.slice(0, 250_000);
  }
  return '';
}

function readInitialWatchlistLayout(): LibraryListLayout {
  try {
    const legacy = window.localStorage.getItem('mhc_watchlist_layout');
    if (legacy === 'standard' || legacy === 'condensed' || legacy === 'boxes') return legacy;
    if (window.localStorage.getItem('mhc_watchlist_condensed') === '1') return 'condensed';
  } catch {
    // Ignore
  }
  return DEFAULT_APPEARANCE_SETTINGS.defaultWatchlistLayout;
}

export function sanitizeAppearanceSettings(raw: Partial<AppearanceSettings> | null | undefined): AppearanceSettings {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const bool = (key: keyof AppearanceSettings, fallback: boolean) =>
    typeof obj[key] === 'boolean' ? (obj[key] as boolean) : fallback;
  const str = (key: keyof AppearanceSettings, fallback: string) =>
    typeof obj[key] === 'string' ? (obj[key] as string).trim().slice(0, 160) : fallback;

  return {
    accentPalette: pickValid(obj.accentPalette, VALID_ACCENTS, DEFAULT_APPEARANCE_SETTINGS.accentPalette),
    customAccentHex: sanitizeHexColor(obj.customAccentHex, DEFAULT_APPEARANCE_SETTINGS.customAccentHex),
    fontStyle: pickValid(obj.fontStyle, VALID_FONTS, DEFAULT_APPEARANCE_SETTINGS.fontStyle),
    uiScale: pickValid(obj.uiScale, VALID_SCALES, DEFAULT_APPEARANCE_SETTINGS.uiScale),
    cornerStyle: pickValid(obj.cornerStyle, VALID_CORNERS, DEFAULT_APPEARANCE_SETTINGS.cornerStyle),
    motionMode: pickValid(obj.motionMode, VALID_MOTION, DEFAULT_APPEARANCE_SETTINGS.motionMode),
    cardHoverEffects: bool('cardHoverEffects', DEFAULT_APPEARANCE_SETTINGS.cardHoverEffects),

    bgThemePreset: pickValid(obj.bgThemePreset, VALID_BG_PRESETS, DEFAULT_APPEARANCE_SETTINGS.bgThemePreset),
    customBgHex: sanitizeHexColor(obj.customBgHex, DEFAULT_APPEARANCE_SETTINGS.customBgHex),
    customBgSecondaryHex: sanitizeHexColor(
      obj.customBgSecondaryHex,
      DEFAULT_APPEARANCE_SETTINGS.customBgSecondaryHex
    ),
    bgImageSource: pickValid(obj.bgImageSource, VALID_IMAGE_SOURCES, DEFAULT_APPEARANCE_SETTINGS.bgImageSource),
    bgImageAssetId: str('bgImageAssetId', DEFAULT_APPEARANCE_SETTINGS.bgImageAssetId),
    bgImageUrl: sanitizeImageUrl(obj.bgImageUrl),
    bgImageFit: pickValid(obj.bgImageFit, VALID_BG_FITS, DEFAULT_APPEARANCE_SETTINGS.bgImageFit),
    bgImageBlur: pickValid(Number(obj.bgImageBlur), VALID_BG_BLURS, DEFAULT_APPEARANCE_SETTINGS.bgImageBlur),
    bgImageDim: pickValid(Number(obj.bgImageDim), VALID_BG_DIMS, DEFAULT_APPEARANCE_SETTINGS.bgImageDim),
    surfaceOpacity: pickValid(
      Number(obj.surfaceOpacity),
      VALID_SURFACE_OPACITIES,
      DEFAULT_APPEARANCE_SETTINGS.surfaceOpacity
    ),
    headerImageSource: pickValid(
      obj.headerImageSource,
      VALID_IMAGE_SOURCES,
      DEFAULT_APPEARANCE_SETTINGS.headerImageSource
    ),
    headerImageAssetId: str('headerImageAssetId', DEFAULT_APPEARANCE_SETTINGS.headerImageAssetId),
    headerImageUrl: sanitizeImageUrl(obj.headerImageUrl),

    containerWidth: pickValid(obj.containerWidth, VALID_WIDTHS, DEFAULT_APPEARANCE_SETTINGS.containerWidth),
    stickyHeader: bool('stickyHeader', DEFAULT_APPEARANCE_SETTINGS.stickyHeader),
    gridDensity: pickValid(obj.gridDensity, VALID_DENSITIES, DEFAULT_APPEARANCE_SETTINGS.gridDensity),
    showGreeting: bool('showGreeting', DEFAULT_APPEARANCE_SETTINGS.showGreeting),
    showStatsGrid: bool('showStatsGrid', DEFAULT_APPEARANCE_SETTINGS.showStatsGrid),
    showLibrarySidebar: bool('showLibrarySidebar', DEFAULT_APPEARANCE_SETTINGS.showLibrarySidebar),
    showProgressBars: bool('showProgressBars', DEFAULT_APPEARANCE_SETTINGS.showProgressBars),
    showAltTitles: bool('showAltTitles', DEFAULT_APPEARANCE_SETTINGS.showAltTitles),
    showScoreBadges: bool('showScoreBadges', DEFAULT_APPEARANCE_SETTINGS.showScoreBadges),
    showNotesAndShelves: bool('showNotesAndShelves', DEFAULT_APPEARANCE_SETTINGS.showNotesAndShelves),

    enableMangaMode: bool('enableMangaMode', DEFAULT_APPEARANCE_SETTINGS.enableMangaMode),
    startupMediaMode: pickValid(obj.startupMediaMode, VALID_STARTUP_MODES, DEFAULT_APPEARANCE_SETTINGS.startupMediaMode),
    defaultAnimeTab: pickValid(obj.defaultAnimeTab, VALID_ANIME_TABS, DEFAULT_APPEARANCE_SETTINGS.defaultAnimeTab),
    defaultMangaTab: pickValid(obj.defaultMangaTab, VALID_MANGA_TABS, DEFAULT_APPEARANCE_SETTINGS.defaultMangaTab),
    defaultWatchlistLayout: pickValid(
      obj.defaultWatchlistLayout,
      VALID_LAYOUTS,
      readInitialWatchlistLayout()
    ),
    defaultMangaLayout: pickValid(obj.defaultMangaLayout, VALID_LAYOUTS, DEFAULT_APPEARANCE_SETTINGS.defaultMangaLayout),
    defaultListSort: pickValid(obj.defaultListSort, VALID_SORTS, DEFAULT_APPEARANCE_SETTINGS.defaultListSort),

    defaultPlayerMode: pickValid(
      obj.defaultPlayerMode,
      VALID_PLAYER_MODES,
      DEFAULT_APPEARANCE_SETTINGS.defaultPlayerMode
    ),
    dataSaverMode: bool('dataSaverMode', DEFAULT_APPEARANCE_SETTINGS.dataSaverMode),
    playbackRate: pickValid(Number(obj.playbackRate), VALID_SPEEDS, DEFAULT_APPEARANCE_SETTINGS.playbackRate),
    upNextCountdownSec: pickValid(
      Number(obj.upNextCountdownSec),
      VALID_COUNTDOWNS,
      DEFAULT_APPEARANCE_SETTINGS.upNextCountdownSec
    ),
    showTheaterSeriesInfo: bool('showTheaterSeriesInfo', DEFAULT_APPEARANCE_SETTINGS.showTheaterSeriesInfo),
    readerBrightness: pickValid(
      Number(obj.readerBrightness),
      VALID_BRIGHTNESS,
      DEFAULT_APPEARANCE_SETTINGS.readerBrightness
    ),
    readerWarmTint: bool('readerWarmTint', DEFAULT_APPEARANCE_SETTINGS.readerWarmTint),
    readerPreloadChapters: bool('readerPreloadChapters', DEFAULT_APPEARANCE_SETTINGS.readerPreloadChapters),
  };
}

let cachedSnapshot: AppearanceSettings | null = null;

export function loadAppearanceSettings(): AppearanceSettings {
  if (cachedSnapshot) return cachedSnapshot;
  try {
    const rawStr = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!rawStr) {
      cachedSnapshot = sanitizeAppearanceSettings(null);
      return cachedSnapshot;
    }
    cachedSnapshot = sanitizeAppearanceSettings(JSON.parse(rawStr) as Partial<AppearanceSettings>);
    return cachedSnapshot;
  } catch {
    cachedSnapshot = sanitizeAppearanceSettings(null);
    return cachedSnapshot;
  }
}

if (typeof document !== 'undefined') {
  applyAppearanceToDom(loadAppearanceSettings());
}

function toSafeCssUrlValue(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return 'none';
  if (!/^(blob:|https?:\/\/|data:image\/(png|jpeg|jpg|webp|gif|avif);base64,)/i.test(trimmed)) {
    return 'none';
  }
  const escaped = trimmed.replace(/["\\\n\r]/g, '');
  return `url("${escaped}")`;
}

export function syncResolvedThemeImagesToDom(bgUrl: string, headerUrl: string): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--mhc-bg-image-url', toSafeCssUrlValue(bgUrl));
  root.style.setProperty('--mhc-header-image-url', toSafeCssUrlValue(headerUrl));
}

function getContrastTextHex(hex: string): string {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#FFFFFF';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.56 ? '#141B24' : '#FFFFFF';
}

export function applyAppearanceToDom(settings: AppearanceSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-accent', settings.accentPalette);
  root.setAttribute('data-font', settings.fontStyle);
  root.setAttribute('data-scale', settings.uiScale);
  root.setAttribute('data-radius', settings.cornerStyle);
  root.setAttribute('data-motion', settings.motionMode);
  root.setAttribute('data-card-hover', settings.cardHoverEffects ? 'on' : 'off');
  root.setAttribute('data-bg-preset', settings.bgThemePreset);
  root.setAttribute('data-bg-fit', settings.bgImageFit);
  root.setAttribute('data-bg-blur', String(settings.bgImageBlur));
  root.setAttribute('data-bg-dim', String(settings.bgImageDim));
  root.setAttribute('data-surface-opacity', String(settings.surfaceOpacity));

  root.style.setProperty('--mhc-custom-accent', settings.customAccentHex);
  root.style.setProperty('--mhc-custom-btn-text', getContrastTextHex(settings.customAccentHex));
  root.style.setProperty('--mhc-custom-bg-1', settings.customBgHex);
  root.style.setProperty('--mhc-custom-bg-2', settings.customBgSecondaryHex);
}

export interface ThemePackPayload {
  mhcThemePack: 1;
  exportedAt: string;
  settings: AppearanceSettings;
  embeddedAssets?: {
    background?: { name: string; dataUrl: string };
    header?: { name: string; dataUrl: string };
  };
}

export async function exportThemePackJson(settings: AppearanceSettings): Promise<string> {
  const payload: ThemePackPayload = {
    mhcThemePack: 1,
    exportedAt: new Date().toISOString(),
    settings,
  };

  const embeddedAssets: ThemePackPayload['embeddedAssets'] = {};
  if (settings.bgImageSource === 'asset' && settings.bgImageAssetId) {
    const rec = await getImportedImageAsset(settings.bgImageAssetId);
    if (rec?.blob) {
      embeddedAssets.background = {
        name: rec.name,
        dataUrl: await blobToDataUrl(rec.blob),
      };
    }
  }
  if (settings.headerImageSource === 'asset' && settings.headerImageAssetId) {
    if (
      settings.headerImageAssetId === settings.bgImageAssetId &&
      embeddedAssets.background
    ) {
      embeddedAssets.header = embeddedAssets.background;
    } else {
      const rec = await getImportedImageAsset(settings.headerImageAssetId);
      if (rec?.blob) {
        embeddedAssets.header = {
          name: rec.name,
          dataUrl: await blobToDataUrl(rec.blob),
        };
      }
    }
  }

  if (embeddedAssets.background || embeddedAssets.header) {
    payload.embeddedAssets = embeddedAssets;
  }

  return JSON.stringify(payload, null, 2);
}

export async function importThemePackFromJson(rawJson: string): Promise<{
  settings: AppearanceSettings;
  importedImageCount: number;
}> {
  const parsed = JSON.parse(rawJson) as Partial<ThemePackPayload> & Partial<AppearanceSettings>;
  const rawSettings =
    parsed && typeof parsed === 'object' && parsed.settings && typeof parsed.settings === 'object'
      ? parsed.settings
      : parsed;

  const clean = sanitizeAppearanceSettings(rawSettings);
  let importedImageCount = 0;
  let savedBgId = '';

  const embeddedBg = parsed?.embeddedAssets?.background;
  if (embeddedBg?.dataUrl && embeddedBg.dataUrl.startsWith('data:image/')) {
    const meta = await saveImportedImageDataUrl(embeddedBg.dataUrl, embeddedBg.name || 'Imported Wallpaper');
    savedBgId = meta.id;
    clean.bgImageSource = 'asset';
    clean.bgImageAssetId = meta.id;
    clean.bgThemePreset = 'custom_image';
    importedImageCount += 1;
  } else if (clean.bgImageSource === 'asset' && clean.bgImageAssetId) {
    const existing = await getImportedImageAsset(clean.bgImageAssetId);
    if (!existing) {
      clean.bgImageSource = 'none';
      clean.bgImageAssetId = '';
      if (clean.bgThemePreset === 'custom_image') clean.bgThemePreset = 'default';
    }
  }

  const embeddedHeader = parsed?.embeddedAssets?.header;
  if (embeddedHeader?.dataUrl && embeddedHeader.dataUrl.startsWith('data:image/')) {
    if (savedBgId && embeddedBg?.dataUrl === embeddedHeader.dataUrl) {
      clean.headerImageSource = 'asset';
      clean.headerImageAssetId = savedBgId;
    } else {
      const meta = await saveImportedImageDataUrl(embeddedHeader.dataUrl, embeddedHeader.name || 'Imported Header');
      clean.headerImageSource = 'asset';
      clean.headerImageAssetId = meta.id;
      importedImageCount += 1;
    }
  } else if (clean.headerImageSource === 'asset' && clean.headerImageAssetId) {
    const existing = await getImportedImageAsset(clean.headerImageAssetId);
    if (!existing) {
      clean.headerImageSource = 'none';
      clean.headerImageAssetId = '';
    }
  }

  saveAppearanceSettings(clean);
  return { settings: clean, importedImageCount };
}

export function saveAppearanceSettings(next: AppearanceSettings): void {
  const clean = sanitizeAppearanceSettings(next);
  cachedSnapshot = clean;
  applyAppearanceToDom(clean);
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(clean));
    window.localStorage.setItem('mhc_watchlist_layout', clean.defaultWatchlistLayout);
  } catch {
    // Ignore storage quota errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  }
}

export function updateAppearanceSettings(patch: Partial<AppearanceSettings>): AppearanceSettings {
  const next = sanitizeAppearanceSettings({ ...loadAppearanceSettings(), ...patch });
  saveAppearanceSettings(next);
  return next;
}

export function resetAppearanceSettings(): AppearanceSettings {
  const clean = { ...DEFAULT_APPEARANCE_SETTINGS };
  saveAppearanceSettings(clean);
  return clean;
}

function subscribeAppearance(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === APPEARANCE_STORAGE_KEY || e.key === null) {
      cachedSnapshot = null;
      const latest = loadAppearanceSettings();
      applyAppearanceToDom(latest);
      listener();
    }
  };
  const onCustom = () => listener();
  window.addEventListener('storage', onStorage);
  window.addEventListener(CHANGE_EVENT, onCustom);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CHANGE_EVENT, onCustom);
  };
}

export function useAppearanceSettings(): {
  settings: AppearanceSettings;
  updateSettings: (patch: Partial<AppearanceSettings>) => void;
  resetSettings: () => void;
} {
  const settings = useSyncExternalStore(subscribeAppearance, loadAppearanceSettings, () => DEFAULT_APPEARANCE_SETTINGS);

  useEffect(() => {
    applyAppearanceToDom(settings);
  }, [settings]);

  const updateSettings = useCallback((patch: Partial<AppearanceSettings>) => {
    updateAppearanceSettings(patch);
  }, []);

  const resetSettings = useCallback(() => {
    resetAppearanceSettings();
  }, []);

  return { settings, updateSettings, resetSettings };
}

export function getContainerWidthClass(width: ContainerWidth, isReader = false): string {
  if (isReader && width !== 'full') {
    return width === 'wide' ? 'max-w-[1840px]' : 'max-w-[1760px]';
  }
  switch (width) {
    case 'compact':
      return 'max-w-[1160px]';
    case 'wide':
      return 'max-w-[1640px]';
    case 'full':
      return 'max-w-none';
    default:
      return 'max-w-[1360px]';
  }
}

export function getCatalogGridClass(density: GridDensity, variant: 'anime' | 'manga' | 'boxes'): string {
  if (variant === 'anime') {
    if (density === 'compact') return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5';
    if (density === 'cozy') return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4';
    return 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5';
  }
  if (variant === 'boxes') {
    if (density === 'compact') return 'grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 gap-2.5';
    if (density === 'cozy') return 'grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4';
    return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3';
  }
  if (density === 'compact') return 'grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-2';
  if (density === 'cozy') return 'grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5';
  return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5';
}
