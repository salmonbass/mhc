import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  BookOpen,
  Compass,
  Download,
  Film,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  Moon,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  type AccentPalette,
  type AppearanceSettings,
  type BackgroundBlurLevel,
  type BackgroundDimLevel,
  type BackgroundFitMode,
  type BackgroundThemePreset,
  type ContainerWidth,
  type CornerStyle,
  DEFAULT_APPEARANCE_SETTINGS,
  type DefaultPlayerMode,
  exportThemePackJson,
  type FontStyle,
  type GridDensity,
  importThemePackFromJson,
  type LibraryListLayout,
  type LibraryListSort,
  loadAppearanceSettings,
  type MotionMode,
  type PlaybackSpeedOption,
  type ReaderBrightnessOption,
  sanitizeHexColor,
  sanitizeImageUrl,
  type StartupAnimeTab,
  type StartupMangaTab,
  type StartupMediaMode,
  type SurfaceOpacityLevel,
  type UiScale,
  type UpNextCountdownOption,
  useAppearanceSettings,
} from '../lib/appearance';
import {
  deleteImportedImageAsset,
  formatAssetBytes,
  saveImportedImageDataUrl,
  saveImportedImageFile,
  useImportedImageAssets,
} from '../lib/customMediaStorage';
import {
  loadMangaReaderPrefs,
  MANGA_READER_PREFS_EVENT,
  MANGA_ZOOM_PRESETS,
  type MangaReaderPrefs,
  saveMangaReaderPrefs,
} from '../lib/mangaStorage';
import {
  clearAllOfflineMangaChapters,
  formatByteSize,
  useOfflineMangaLibrary,
} from '../lib/offlineManga';
import { BTN_GOLD, BTN_SILVER, INPUT_CLS, MODAL_HEADER, MODAL_WRAP, SEG_GROUP, TAP_BTN, TAP_ICON_BTN, segBtn } from '../lib/ui';
import type { UserPreferences, VideoQuality } from '../types/anime';

export type SettingsModalTab = 'appearance' | 'background' | 'layout' | 'player' | 'reader' | 'startup';

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsModalTab;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  preferences: UserPreferences;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  onOpenMalSync: () => void;
  onExportJson: () => void;
  onTriggerImportJson: () => void;
  canExport: boolean;
  malLabel: string;
  onClose: () => void;
}

const ACCENT_PALETTES: Array<{
  id: AccentPalette;
  label: string;
  desc: string;
  bgCls: string;
  btnCls: string;
}> = [
  {
    id: 'portal',
    label: 'Classic Portal',
    desc: 'Sky Blue & Gold',
    bgCls: 'bg-gradient-to-br from-[#A8CEE9] to-[#5892CA]',
    btnCls: 'bg-gradient-to-b from-[#FFE27D] to-[#F6A623]',
  },
  {
    id: 'ocean',
    label: 'Oceanic Breeze',
    desc: 'Cerulean & Aqua',
    bgCls: 'bg-gradient-to-br from-[#4BB7D6] to-[#0E6C8C]',
    btnCls: 'bg-gradient-to-b from-[#86F3FC] to-[#14C5DE]',
  },
  {
    id: 'sakura',
    label: 'Sakura Blossom',
    desc: 'Rose & Petal Pink',
    bgCls: 'bg-gradient-to-br from-[#F29EC4] to-[#BD447A]',
    btnCls: 'bg-gradient-to-b from-[#FFD4E8] to-[#F472B6]',
  },
  {
    id: 'cyber',
    label: 'Cyber Neon',
    desc: 'Indigo & Electric Cyan',
    bgCls: 'bg-gradient-to-br from-[#7869F0] to-[#3523AB]',
    btnCls: 'bg-gradient-to-b from-[#7EF6FF] to-[#06D6E6]',
  },
  {
    id: 'emerald',
    label: 'Forest Matcha',
    desc: 'Jade & Fresh Mint',
    bgCls: 'bg-gradient-to-br from-[#56AB82] to-[#216646]',
    btnCls: 'bg-gradient-to-b from-[#A7F3D0] to-[#34D399]',
  },
  {
    id: 'crimson',
    label: 'Crimson Velvet',
    desc: 'Ruby & Coral Rose',
    bgCls: 'bg-gradient-to-br from-[#CF6777] to-[#8D293B]',
    btnCls: 'bg-gradient-to-b from-[#FECDD3] to-[#FB7185]',
  },
  {
    id: 'violet',
    label: 'Twilight Amethyst',
    desc: 'Plum & Lavender',
    bgCls: 'bg-gradient-to-br from-[#8B82D6] to-[#4D429E]',
    btnCls: 'bg-gradient-to-b from-[#DDD6FE] to-[#A78BFA]',
  },
  {
    id: 'amber',
    label: 'Sunset Horizon',
    desc: 'Ochre & Honey Gold',
    bgCls: 'bg-gradient-to-br from-[#CF9145] to-[#8F5415]',
    btnCls: 'bg-gradient-to-b from-[#FDE68A] to-[#F59E0B]',
  },
  {
    id: 'slate',
    label: 'Graphite Slate',
    desc: 'Steel Monochrome',
    bgCls: 'bg-gradient-to-br from-[#8190A1] to-[#465466]',
    btnCls: 'bg-gradient-to-b from-[#475569] to-[#1E293B]',
  },
  {
    id: 'custom',
    label: 'Custom Color',
    desc: 'Pick any hex combo',
    bgCls: 'bg-[conic-gradient(from_45deg,#ef4444,#f59e0b,#10b981,#3b82f6,#8b5cf6,#ef4444)]',
    btnCls: 'bg-white dark:bg-[#0F1722]',
  },
];

const BG_THEME_PRESETS: Array<{
  id: BackgroundThemePreset;
  label: string;
  desc: string;
  previewCls: string;
}> = [
  { id: 'default', label: 'Theme Solid', desc: 'Clean solid shell', previewCls: 'bg-[#DCE8F5] dark:bg-[#0D1623]' },
  { id: 'theme_match', label: 'Match Theme Combo', desc: 'Synced with button theme', previewCls: 'bg-gradient-to-br from-[#72A8D8] via-[#E5EEF8] to-[#F6A623] dark:from-[#1A3657] dark:via-[#0B1422] dark:to-[#D97706]' },
  { id: 'gradient_mesh', label: 'Ambient Mesh', desc: 'Soft studio glow', previewCls: 'bg-gradient-to-br from-[#C8DFF5] via-[#F2E6D0] to-[#D4ECD9] dark:from-[#162C47] dark:via-[#1C2133] dark:to-[#12332F]' },
  { id: 'grid_blueprint', label: 'Blueprint Grid', desc: 'Subtle graph lines', previewCls: 'bg-[linear-gradient(to_right,rgba(63,115,166,0.22)_1px,transparent_1px),linear-gradient(to_bottom,rgba(63,115,166,0.22)_1px,transparent_1px)] bg-[length:10px_10px] bg-[#E8F0F7] dark:bg-[#0B1420]' },
  { id: 'dots_paper', label: 'Dot Matrix', desc: 'Clean dotted backdrop', previewCls: 'bg-[radial-gradient(rgba(63,115,166,0.4)_1px,transparent_1px)] bg-[length:8px_8px] bg-[#ECF2F8] dark:bg-[#0B1420]' },
  { id: 'diagonal_weave', label: 'Diagonal Weave', desc: 'Crisp studio hatch', previewCls: 'bg-[repeating-linear-gradient(-45deg,rgba(63,115,166,0.18)_0,rgba(63,115,166,0.18)_2px,transparent_2px,transparent_8px)] bg-[#EAF0F6] dark:bg-[#0B1420]' },
  { id: 'sunset_aurora', label: 'Warm Horizon', desc: 'Golden hour gradient', previewCls: 'bg-gradient-to-br from-[#FDE6C4] via-[#F5C39C] to-[#8FB7DB] dark:from-[#3A1D28] dark:via-[#271525] dark:to-[#122640]' },
  { id: 'midnight_cosmos', label: 'Midnight Sky', desc: 'Deep starfield glow', previewCls: 'bg-gradient-to-br from-[#C7D7F5] via-[#D8E5F8] to-[#9FC7EE] dark:from-[#0B1228] dark:via-[#12193A] dark:to-[#071A2F]' },
  { id: 'custom_color', label: 'Custom Gradient', desc: 'Two custom hex colors', previewCls: 'bg-gradient-to-r from-[#5892CA] via-[#9B82D6] to-[#F6A623]' },
  { id: 'custom_image', label: 'Custom Image', desc: 'Imported file or URL', previewCls: 'bg-gradient-to-br from-[#355A82] to-[#1A2E47]' },
];

const SETTINGS_TABS: Array<{ id: SettingsModalTab; label: string; Icon: typeof Palette }> = [
  { id: 'appearance', label: 'Appearance', Icon: Palette },
  { id: 'background', label: 'Background & Imports', Icon: ImageIcon },
  { id: 'layout', label: 'Layout & Cards', Icon: LayoutGrid },
  { id: 'player', label: 'Anime Player', Icon: Film },
  { id: 'reader', label: 'Manga Reader', Icon: BookOpen },
  { id: 'startup', label: 'Startup & Data', Icon: Compass },
];

function SettingToggleRow({
  label,
  hint,
  checked,
  onToggle,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      role="switch"
      aria-checked={checked}
      className="w-full flex items-center justify-between gap-3 px-3 py-2.5 sm:py-2 min-h-[44px] text-left bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#C6D7E8] dark:border-[#2E4866] hover:border-[#4982B8] dark:hover:border-[#5D9AD4] rounded-xs transition-colors"
    >
      <div className="min-w-0">
        <p className="text-xs font-bold text-[#1A2430] dark:text-[#E6EEF6]">{label}</p>
        {hint && <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7] mt-0.5">{hint}</p>}
      </div>
      <span
        className={`px-2 py-0.5 text-[10px] font-bold border rounded-xs whitespace-nowrap shrink-0 ${
          checked
            ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30] dark:border-[#5D8C22]'
            : 'bg-white dark:bg-[#090E14] text-[#5D738A] dark:text-[#93ADC7] border-[#9FB4C9] dark:border-[#34506E]'
        }`}
      >
        {checked ? 'ON' : 'OFF'}
      </span>
    </button>
  );
}

function SegmentedSettingRow<T extends string | number>({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (val: T) => void;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#C6D7E8] dark:border-[#2E4866] rounded-xs">
      <div className="min-w-0">
        <p className="text-xs font-bold text-[#1A2430] dark:text-[#E6EEF6]">{label}</p>
        {hint && <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7] mt-0.5">{hint}</p>}
      </div>
      <div className={`${SEG_GROUP} flex-wrap shrink-0`}>
        {options.map((opt) => (
          <button
            key={String(opt.value)}
            type="button"
            onClick={() => onChange(opt.value)}
            className={segBtn(value === opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SettingsModal({
  open,
  initialTab = 'appearance',
  theme,
  onToggleTheme,
  preferences,
  onUpdatePreferences,
  onOpenMalSync,
  onExportJson,
  onTriggerImportJson,
  canExport,
  malLabel,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsModalTab>(initialTab);
  const [confirmReset, setConfirmReset] = useState(false);
  const { settings, updateSettings, resetSettings } = useAppearanceSettings();
  const [readerPrefs, setReaderPrefs] = useState<MangaReaderPrefs>(() => loadMangaReaderPrefs());
  const { chapters: offlineMangaChapters } = useOfflineMangaLibrary();
  const importedAssets = useImportedImageAssets();
  const [customAccentInput, setCustomAccentInput] = useState(settings.customAccentHex);
  const [customBg1Input, setCustomBg1Input] = useState(settings.customBgHex);
  const [customBg2Input, setCustomBg2Input] = useState(settings.customBgSecondaryHex);
  const [imageUrlInput, setImageUrlInput] = useState(settings.bgImageUrl || '');
  const [dragActive, setDragActive] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const imageUploadRef = useRef<HTMLInputElement | null>(null);
  const themePackImportRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      const snap = loadAppearanceSettings();
      setTab(initialTab === 'reader' && !snap.enableMangaMode ? 'startup' : initialTab);
      setConfirmReset(false);
      setMediaNotice(null);
      setReaderPrefs(loadMangaReaderPrefs());
      setCustomAccentInput(snap.customAccentHex);
      setCustomBg1Input(snap.customBgHex);
      setCustomBg2Input(snap.customBgSecondaryHex);
      setImageUrlInput(snap.bgImageUrl || '');
    }
  }, [initialTab, open]);

  useEffect(() => {
    const syncReader = () => setReaderPrefs(loadMangaReaderPrefs());
    window.addEventListener(MANGA_READER_PREFS_EVENT, syncReader);
    return () => window.removeEventListener(MANGA_READER_PREFS_EVENT, syncReader);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  if (!open) return null;

  const patchReaderPrefs = (patch: Partial<MangaReaderPrefs>) => {
    setReaderPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveMangaReaderPrefs(next);
      return next;
    });
  };

  const patchSetting = <K extends keyof AppearanceSettings>(key: K, value: AppearanceSettings[K]) => {
    updateSettings({ [key]: value } as Partial<AppearanceSettings>);
  };

  const handleFilesSelected = async (files: FileList | null, target: 'bg' | 'header' = 'bg') => {
    if (!files || files.length === 0) return;
    setMediaBusy(true);
    setMediaNotice(null);
    try {
      const fileList = Array.from(files);
      const firstJson = fileList.find(
        (f) => f.type === 'application/json' || f.name.toLowerCase().endsWith('.json')
      );
      if (firstJson) {
        const text = await firstJson.text();
        const res = await importThemePackFromJson(text);
        setCustomAccentInput(res.settings.customAccentHex);
        setCustomBg1Input(res.settings.customBgHex);
        setCustomBg2Input(res.settings.customBgSecondaryHex);
        setImageUrlInput(res.settings.bgImageUrl || '');
        setMediaNotice({
          kind: 'ok',
          text:
            res.importedImageCount > 0
              ? `Imported theme pack and ${res.importedImageCount} embedded image${res.importedImageCount > 1 ? 's' : ''}.`
              : 'Imported theme pack settings.',
        });
        return;
      }

      let lastAssetId = '';
      let savedCount = 0;
      for (const file of fileList) {
        const meta = await saveImportedImageFile(file);
        lastAssetId = meta.id;
        savedCount += 1;
      }

      if (lastAssetId) {
        if (target === 'header') {
          updateSettings({
            headerImageSource: 'asset',
            headerImageAssetId: lastAssetId,
          });
        } else {
          updateSettings({
            bgThemePreset: 'custom_image',
            bgImageSource: 'asset',
            bgImageAssetId: lastAssetId,
            ...(settings.surfaceOpacity === 100 ? { surfaceOpacity: 88 as SurfaceOpacityLevel } : {}),
          });
        }
        setMediaNotice({
          kind: 'ok',
          text: `Saved ${savedCount} image${savedCount > 1 ? 's' : ''} and applied as ${
            target === 'header' ? 'header banner' : 'page wallpaper'
          }.`,
        });
      }
    } catch (err) {
      setMediaNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not import selected file.',
      });
    } finally {
      setMediaBusy(false);
    }
  };

  const handleApplyImageUrl = async (target: 'bg' | 'header') => {
    const rawTrimmed = imageUrlInput.trim();
    const normalized =
      rawTrimmed && !/^(https?:\/\/|data:)/i.test(rawTrimmed) && /^[a-z0-9.-]+\.[a-z]{2,}\//i.test(rawTrimmed)
        ? `https://${rawTrimmed}`
        : rawTrimmed;
    const clean = sanitizeImageUrl(normalized);
    if (!clean) {
      setMediaNotice({
        kind: 'err',
        text: 'Enter a valid http(s):// image URL or base64 image data URL.',
      });
      return;
    }

    if (clean.startsWith('data:image/')) {
      setMediaBusy(true);
      setMediaNotice(null);
      try {
        const meta = await saveImportedImageDataUrl(clean, 'Pasted Image');
        if (target === 'header') {
          updateSettings({
            headerImageSource: 'asset',
            headerImageAssetId: meta.id,
          });
        } else {
          updateSettings({
            bgThemePreset: 'custom_image',
            bgImageSource: 'asset',
            bgImageAssetId: meta.id,
            ...(settings.surfaceOpacity === 100 ? { surfaceOpacity: 88 as SurfaceOpacityLevel } : {}),
          });
        }
        setImageUrlInput('');
        setMediaNotice({
          kind: 'ok',
          text: `Saved pasted image and applied as ${target === 'header' ? 'header banner' : 'page wallpaper'}.`,
        });
      } catch (err) {
        setMediaNotice({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Could not import pasted image data.',
        });
      } finally {
        setMediaBusy(false);
      }
      return;
    }

    setImageUrlInput(clean);
    if (target === 'header') {
      updateSettings({
        headerImageSource: 'url',
        headerImageUrl: clean,
      });
      setMediaNotice({ kind: 'ok', text: 'Applied custom URL as header banner.' });
    } else {
      updateSettings({
        bgThemePreset: 'custom_image',
        bgImageSource: 'url',
        bgImageUrl: clean,
        ...(settings.surfaceOpacity === 100 ? { surfaceOpacity: 88 as SurfaceOpacityLevel } : {}),
      });
      setMediaNotice({ kind: 'ok', text: 'Applied custom URL as page wallpaper.' });
    }
  };

  const handleDeleteAsset = async (assetId: string) => {
    await deleteImportedImageAsset(assetId);
    const patch: Partial<AppearanceSettings> = {};
    if (settings.bgImageSource === 'asset' && settings.bgImageAssetId === assetId) {
      patch.bgImageSource = 'none';
      patch.bgImageAssetId = '';
      if (settings.bgThemePreset === 'custom_image' && !settings.bgImageUrl) {
        patch.bgThemePreset = 'default';
      }
    }
    if (settings.headerImageSource === 'asset' && settings.headerImageAssetId === assetId) {
      patch.headerImageSource = 'none';
      patch.headerImageAssetId = '';
    }
    if (Object.keys(patch).length > 0) updateSettings(patch);
  };

  const handleExportThemePack = async () => {
    setMediaBusy(true);
    setMediaNotice(null);
    try {
      const jsonStr = await exportThemePackJson(settings);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mhc-theme-pack-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setMediaNotice({ kind: 'ok', text: 'Exported theme pack JSON (including custom active images).' });
    } catch {
      setMediaNotice({ kind: 'err', text: 'Could not export theme pack.' });
    } finally {
      setMediaBusy(false);
    }
  };

  const handleImportThemePackChange = async (e: ChangeEvent<HTMLInputElement>) => {
    await handleFilesSelected(e.target.files, 'bg');
    e.target.value = '';
  };

  const onDropZoneDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    void handleFilesSelected(e.dataTransfer.files, 'bg');
  };

  return (
    <div
      className={MODAL_WRAP}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mhc-settings-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[92dvh] sm:max-h-[90dvh] flex flex-col bg-white dark:bg-[#0F1722] border border-[#6D9BC7] dark:border-[#345982] rounded-t-lg sm:rounded-xs shadow-2xl overflow-hidden text-[#1A2430] dark:text-[#E6EEF6]"
      >
        <div className={`${MODAL_HEADER} px-4 py-2.5 flex items-center justify-between gap-3 shrink-0`}>
          <div className="flex items-center gap-2 min-w-0">
            <SlidersHorizontal className="w-4 h-4 text-[#FFE27D] shrink-0" />
            <h2 id="mhc-settings-title" className="text-sm sm:text-base font-bold truncate">
              Layout, Appearance &amp; Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className={`text-white/90 hover:text-white p-1.5 rounded-xs hover:bg-white/15 ${TAP_ICON_BTN}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col md:flex-row flex-1 min-h-0">
          {/* Category Tabs */}
          <nav
            aria-label="Settings sections"
            className="md:w-48 shrink-0 bg-[#F4F8FC] dark:bg-[#131E2C] border-b md:border-b-0 md:border-r border-[#C5D5E5] dark:border-[#2E4866] p-2 flex md:flex-col gap-1 overflow-x-auto no-scrollbar"
          >
            {SETTINGS_TABS.filter((t) => t.id !== 'reader' || settings.enableMangaMode).map(({ id, label, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`inline-flex items-center gap-2 px-3 py-2 min-h-[44px] md:min-h-0 text-xs font-bold rounded-xs whitespace-nowrap transition-colors text-left shrink-0 ${
                    active
                      ? 'mhc-btn-primary shadow-xs'
                      : 'text-[#355A82] dark:text-[#93ADC7] hover:bg-[#E6F0FA] dark:hover:bg-[#19283B] border border-transparent'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Settings Body */}
          <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-4">
            {tab === 'appearance' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3 px-3 py-2.5 bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#C6D7E8] dark:border-[#2E4866] rounded-xs">
                  <div>
                    <p className="text-xs font-bold">Color Mode</p>
                    <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7]">
                      Also toggled anytime via the header Light / Dark Mode button.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleTheme}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
                  >
                    {theme === 'light' ? (
                      <>
                        <Moon className="w-3.5 h-3.5 text-[#1E4770]" />
                        Switch to Dark
                      </>
                    ) : (
                      <>
                        <Sun className="w-3.5 h-3.5 text-[#FBBF24]" />
                        Switch to Light
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 px-3 py-2.5 bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#C6D7E8] dark:border-[#2E4866] rounded-xs">
                  <div>
                    <p className="text-xs font-bold">Whole-App Background &amp; Custom Images</p>
                    <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7]">
                      Choose patterns, custom gradients, uploaded wallpapers, or import a Theme Pack.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('background')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 ${BTN_GOLD}`}
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    Customize Background
                  </button>
                </div>

                <div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                    <p className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA]">
                      Color-Combo Themes (Background + Matching Buttons)
                    </p>
                    <span className="text-[10px] text-[#5D738A] dark:text-[#93ADC7]">
                      Syncs headers, buttons, search bar &amp; app backdrop
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {ACCENT_PALETTES.map((pal) => {
                      const active = settings.accentPalette === pal.id;
                      return (
                        <button
                          key={pal.id}
                          type="button"
                          onClick={() => {
                            if (pal.id === 'portal') {
                              updateSettings({
                                accentPalette: 'portal',
                                bgThemePreset: 'default',
                                surfaceOpacity: 100,
                              });
                            } else {
                              updateSettings({
                                accentPalette: pal.id,
                                bgThemePreset: 'theme_match',
                                ...(settings.surfaceOpacity === 100
                                  ? { surfaceOpacity: 88 as SurfaceOpacityLevel }
                                  : {}),
                              });
                            }
                          }}
                          aria-pressed={active}
                          className={`flex items-center gap-2.5 p-2.5 text-left border rounded-xs transition-colors ${
                            active
                              ? 'bg-[#FFF9E6] dark:bg-[#2A2008] border-[#B5720C] dark:border-[#D97706]'
                              : 'bg-[#F7FAFC] dark:bg-[#131E2C] border-[#C6D7E8] dark:border-[#2E4866] hover:border-[#4982B8]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`relative w-8 h-8 rounded-xs border border-black/20 shrink-0 shadow-inner overflow-hidden ${pal.bgCls}`}
                          >
                            <span
                              className={`absolute bottom-1 right-1 w-3.5 h-3.5 rounded-xs border border-black/30 shadow-xs ${pal.btnCls}`}
                            />
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-bold truncate">{pal.label}</p>
                            <p className="text-[10px] text-[#5D738A] dark:text-[#93ADC7] truncate">{pal.desc}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {settings.accentPalette === 'custom' && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 bg-[#FFF9E6] dark:bg-[#1A160B] border border-[#D49831] dark:border-[#785413] rounded-xs">
                      <div>
                        <p className="text-xs font-bold">Custom Accent Color</p>
                        <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7]">
                          Pick a color or enter any 6-digit hex code for headers, borders, and focus highlights.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          aria-label="Pick custom accent color"
                          value={settings.customAccentHex}
                          onChange={(e) => {
                            const hex = sanitizeHexColor(e.target.value, settings.customAccentHex);
                            setCustomAccentInput(hex);
                            patchSetting('customAccentHex', hex);
                          }}
                          className="w-8 h-8 p-0 border border-[#9FB4C9] dark:border-[#34506E] rounded-xs cursor-pointer bg-transparent"
                        />
                        <input
                          type="text"
                          aria-label="Custom accent hex code"
                          value={customAccentInput}
                          maxLength={7}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCustomAccentInput(val);
                            if (/^#?[0-9a-fA-F]{6}$/.test(val.trim())) {
                              patchSetting('customAccentHex', sanitizeHexColor(val, settings.customAccentHex));
                            }
                          }}
                          placeholder="#5892CA"
                          className={`w-24 px-2 py-1 text-xs font-mono uppercase ${INPUT_CLS}`}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <SegmentedSettingRow<FontStyle>
                  label="Font Family"
                  hint="Changes headings and body typography across the portal"
                  value={settings.fontStyle}
                  onChange={(v) => patchSetting('fontStyle', v)}
                  options={[
                    { value: 'portal', label: 'Classic' },
                    { value: 'modern', label: 'Modern' },
                    { value: 'editorial', label: 'Serif' },
                    { value: 'mono', label: 'Mono' },
                  ]}
                />

                <SegmentedSettingRow<UiScale>
                  label="Interface Text Scale"
                  hint="Proportionally scales text, spacing, and buttons"
                  value={settings.uiScale}
                  onChange={(v) => patchSetting('uiScale', v)}
                  options={[
                    { value: 'sm', label: 'Compact (92%)' },
                    { value: 'md', label: 'Default (100%)' },
                    { value: 'lg', label: 'Comfort (108%)' },
                  ]}
                />

                <SegmentedSettingRow<CornerStyle>
                  label="Surface Corner Style"
                  hint="Adjust sharpness of panels, tabs, inputs, and cards"
                  value={settings.cornerStyle}
                  onChange={(v) => patchSetting('cornerStyle', v)}
                  options={[
                    { value: 'sharp', label: 'Sharp' },
                    { value: 'classic', label: 'Classic' },
                    { value: 'rounded', label: 'Rounded' },
                  ]}
                />

                <SegmentedSettingRow<MotionMode>
                  label="Motion & Animations"
                  hint="Control UI transitions and smooth scrolling"
                  value={settings.motionMode}
                  onChange={(v) => patchSetting('motionMode', v)}
                  options={[
                    { value: 'system', label: 'System' },
                    { value: 'reduce', label: 'Reduced' },
                    { value: 'full', label: 'Full' },
                  ]}
                />

                <SettingToggleRow
                  label="Card Poster Zoom on Hover"
                  hint="Subtly zooms anime and manga cover art when hovering cards"
                  checked={settings.cardHoverEffects}
                  onToggle={() => patchSetting('cardHoverEffects', !settings.cardHoverEffects)}
                />
              </div>
            )}

            {tab === 'background' && (
              <div className="space-y-4">
                {mediaNotice && (
                  <div
                    className={`px-3 py-2 text-xs font-bold border rounded-xs flex items-center justify-between gap-2 ${
                      mediaNotice.kind === 'err'
                        ? 'bg-[#FEF2F2] dark:bg-rose-950/40 border-[#FCA5A5] dark:border-rose-700/60 text-[#991B1B] dark:text-rose-300'
                        : 'bg-[#E8F3D4] dark:bg-[#1E2E14] border-[#79AC30] dark:border-[#5D8C22] text-[#1D3B06] dark:text-[#D9F99D]'
                    }`}
                  >
                    <span>{mediaNotice.text}</span>
                    <button
                      type="button"
                      onClick={() => setMediaNotice(null)}
                      className="underline text-[11px] shrink-0"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                <div>
                  <p className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA] mb-2">
                    Full-App Background Theme
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {BG_THEME_PRESETS.map((preset) => {
                      const active = settings.bgThemePreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            if (preset.id === 'default') {
                              updateSettings({
                                bgThemePreset: 'default',
                                surfaceOpacity: 100,
                              });
                            } else if (
                              preset.id === 'custom_image' &&
                              settings.bgImageSource === 'none' &&
                              importedAssets.length > 0
                            ) {
                              updateSettings({
                                bgThemePreset: 'custom_image',
                                bgImageSource: 'asset',
                                bgImageAssetId: importedAssets[0].id,
                                ...(settings.surfaceOpacity === 100 ? { surfaceOpacity: 88 as SurfaceOpacityLevel } : {}),
                              });
                            } else {
                              updateSettings({
                                bgThemePreset: preset.id,
                                ...(settings.surfaceOpacity === 100 ? { surfaceOpacity: 88 as SurfaceOpacityLevel } : {}),
                              });
                            }
                          }}
                          aria-pressed={active}
                          className={`flex items-center gap-2.5 p-2 text-left border rounded-xs transition-colors ${
                            active
                              ? 'bg-[#FFF9E6] dark:bg-[#2A2008] border-[#B5720C] dark:border-[#D97706]'
                              : 'bg-[#F7FAFC] dark:bg-[#131E2C] border-[#C6D7E8] dark:border-[#2E4866] hover:border-[#4982B8]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-8 h-8 rounded-xs border border-black/20 shrink-0 ${preset.previewCls}`}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold truncate">{preset.label}</p>
                            <p className="text-[10px] text-[#5D738A] dark:text-[#93ADC7] truncate">{preset.desc}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {settings.bgThemePreset === 'custom_color' && (
                  <div className="p-3 bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#C6D7E8] dark:border-[#2E4866] rounded-xs space-y-2.5">
                    <p className="text-xs font-bold">Custom Backdrop Gradient Colors</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#0F1722] border border-[#C6D7E8] dark:border-[#2E4866] px-2.5 py-2 rounded-xs">
                        <span className="text-xs font-bold">Top Left Color</span>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="color"
                            aria-label="Primary custom background color"
                            value={settings.customBgHex}
                            onChange={(e) => {
                              const hex = sanitizeHexColor(e.target.value, settings.customBgHex);
                              setCustomBg1Input(hex);
                              patchSetting('customBgHex', hex);
                            }}
                            className="w-7 h-7 p-0 border border-[#9FB4C9] rounded-xs cursor-pointer bg-transparent"
                          />
                          <input
                            type="text"
                            aria-label="Primary custom background hex"
                            value={customBg1Input}
                            maxLength={7}
                            onChange={(e) => {
                              const val = e.target.value;
                              setCustomBg1Input(val);
                              if (/^#?[0-9a-fA-F]{6}$/.test(val.trim())) {
                                patchSetting('customBgHex', sanitizeHexColor(val, settings.customBgHex));
                              }
                            }}
                            className={`w-20 px-1.5 py-1 text-xs font-mono uppercase ${INPUT_CLS}`}
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#0F1722] border border-[#C6D7E8] dark:border-[#2E4866] px-2.5 py-2 rounded-xs">
                        <span className="text-xs font-bold">Bottom Right Color</span>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="color"
                            aria-label="Secondary custom background color"
                            value={settings.customBgSecondaryHex}
                            onChange={(e) => {
                              const hex = sanitizeHexColor(e.target.value, settings.customBgSecondaryHex);
                              setCustomBg2Input(hex);
                              patchSetting('customBgSecondaryHex', hex);
                            }}
                            className="w-7 h-7 p-0 border border-[#9FB4C9] rounded-xs cursor-pointer bg-transparent"
                          />
                          <input
                            type="text"
                            aria-label="Secondary custom background hex"
                            value={customBg2Input}
                            maxLength={7}
                            onChange={(e) => {
                              const val = e.target.value;
                              setCustomBg2Input(val);
                              if (/^#?[0-9a-fA-F]{6}$/.test(val.trim())) {
                                patchSetting(
                                  'customBgSecondaryHex',
                                  sanitizeHexColor(val, settings.customBgSecondaryHex)
                                );
                              }
                            }}
                            className={`w-20 px-1.5 py-1 text-xs font-mono uppercase ${INPUT_CLS}`}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-2.5 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA]">
                      Import Custom Images &amp; Wallpapers
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {settings.bgThemePreset === 'custom_image' && (
                        <button
                          type="button"
                          onClick={() =>
                            updateSettings({
                              bgThemePreset: 'default',
                              bgImageSource: 'none',
                            })
                          }
                          className={`px-2.5 py-1 text-[11px] font-bold ${BTN_SILVER}`}
                        >
                          Clear Wallpaper
                        </button>
                      )}
                      {settings.headerImageSource !== 'none' && (
                        <button
                          type="button"
                          onClick={() =>
                            updateSettings({
                              headerImageSource: 'none',
                              headerImageAssetId: '',
                              headerImageUrl: '',
                            })
                          }
                          className={`px-2.5 py-1 text-[11px] font-bold ${BTN_SILVER}`}
                        >
                          Clear Header Banner
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={onDropZoneDrop}
                    className={`border-2 border-dashed rounded-xs p-4 text-center transition-colors ${
                      dragActive
                        ? 'border-[#F6A623] bg-[#FFF9E6] dark:bg-[#2A2008]'
                        : 'border-[#9FB4C9] dark:border-[#34506E] bg-[#F7FAFC] dark:bg-[#131E2C]'
                    }`}
                  >
                    <p className="text-xs font-bold">
                      Drop image files (PNG, JPG, WebP, GIF) or a .json Theme Pack here
                    </p>
                    <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7] mt-1">
                      Imported images are stored locally in your browser so wallpapers load offline too.
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={mediaBusy}
                        onClick={() => imageUploadRef.current?.click()}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold whitespace-nowrap ${BTN_GOLD}`}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Upload Image File
                      </button>
                      <input
                        ref={imageUploadRef}
                        type="file"
                        multiple
                        accept="image/png,image/jpeg,image/webp,image/gif,image/avif,.json,application/json"
                        onChange={(e) => {
                          void handleFilesSelected(e.target.files, 'bg');
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#C6D7E8] dark:border-[#2E4866] p-2.5 rounded-xs">
                    <input
                      type="url"
                      value={imageUrlInput}
                      onChange={(e) => setImageUrlInput(e.target.value)}
                      placeholder="Or paste an image URL (https://...)"
                      aria-label="Custom background or header image URL"
                      className={`flex-1 min-w-0 px-2.5 py-1.5 text-xs ${INPUT_CLS}`}
                    />
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={mediaBusy}
                        onClick={() => void handleApplyImageUrl('bg')}
                        className={`px-2.5 py-1.5 text-xs font-bold whitespace-nowrap ${BTN_SILVER}`}
                      >
                        Set Wallpaper
                      </button>
                      <button
                        type="button"
                        disabled={mediaBusy}
                        onClick={() => void handleApplyImageUrl('header')}
                        className={`px-2.5 py-1.5 text-xs font-bold whitespace-nowrap ${BTN_SILVER}`}
                      >
                        Set Header
                      </button>
                    </div>
                  </div>

                  {importedAssets.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7]">
                        Saved Local Images ({importedAssets.length})
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {importedAssets.map((asset) => {
                          const isWallpaper =
                            settings.bgThemePreset === 'custom_image' &&
                            settings.bgImageSource === 'asset' &&
                            settings.bgImageAssetId === asset.id;
                          const isHeader =
                            settings.headerImageSource === 'asset' && settings.headerImageAssetId === asset.id;
                          return (
                            <div
                              key={asset.id}
                              className={`flex items-center gap-2.5 p-2 border rounded-xs ${
                                isWallpaper || isHeader
                                  ? 'bg-[#FFF9E6] dark:bg-[#231B09] border-[#B5720C] dark:border-[#D97706]'
                                  : 'bg-[#F7FAFC] dark:bg-[#131E2C] border-[#C6D7E8] dark:border-[#2E4866]'
                              }`}
                            >
                              <img
                                src={asset.previewUrl}
                                alt={asset.name}
                                className="w-12 h-12 object-cover rounded-xs border border-[#9FB4C9] dark:border-[#34506E] shrink-0"
                              />
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-bold truncate" title={asset.name}>
                                  {asset.name}
                                </p>
                                <p className="text-[10px] text-[#5D738A] dark:text-[#93ADC7] tabular-nums">
                                  {asset.width && asset.height ? `${asset.width}x${asset.height} · ` : ''}
                                  {formatAssetBytes(asset.sizeBytes)}
                                </p>
                                <div className="flex flex-wrap items-center gap-1 mt-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateSettings({
                                        bgThemePreset: 'custom_image',
                                        bgImageSource: 'asset',
                                        bgImageAssetId: asset.id,
                                        ...(settings.surfaceOpacity === 100
                                          ? { surfaceOpacity: 88 as SurfaceOpacityLevel }
                                          : {}),
                                      })
                                    }
                                    className={`px-2 py-0.5 text-[10px] font-bold border rounded-xs whitespace-nowrap ${
                                      isWallpaper
                                        ? 'bg-[#F6A623] text-[#2F1D00] border-[#B5720C]'
                                        : 'bg-white dark:bg-[#0F1722] text-[#1E4770] dark:text-[#7CC4FA] border-[#9FB4C9] dark:border-[#34506E]'
                                    }`}
                                  >
                                    {isWallpaper ? 'Wallpaper Active' : 'Use Wallpaper'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateSettings({
                                        headerImageSource: 'asset',
                                        headerImageAssetId: asset.id,
                                      })
                                    }
                                    className={`px-2 py-0.5 text-[10px] font-bold border rounded-xs whitespace-nowrap ${
                                      isHeader
                                        ? 'bg-[#79AC30] text-white border-[#4F7818]'
                                        : 'bg-white dark:bg-[#0F1722] text-[#1E4770] dark:text-[#7CC4FA] border-[#9FB4C9] dark:border-[#34506E]'
                                    }`}
                                  >
                                    {isHeader ? 'Header Active' : 'Use Header'}
                                  </button>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleDeleteAsset(asset.id)}
                                aria-label={`Delete ${asset.name}`}
                                title="Delete saved image"
                                className="p-1.5 text-[#991B1B] dark:text-rose-400 hover:bg-[#FEF2F2] dark:hover:bg-rose-950/50 rounded-xs shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-2.5 pt-1">
                  <p className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA]">
                    Portal Surface Opacity &amp; Wallpaper Framing
                  </p>
                  <SegmentedSettingRow<SurfaceOpacityLevel>
                    label="Portal Shell &amp; Card Opacity"
                    hint="Lower opacity lets your whole-app background shine cleanly behind panels and cards"
                    value={settings.surfaceOpacity}
                    onChange={(v) => patchSetting('surfaceOpacity', v)}
                    options={[
                      { value: 100, label: '100% Solid' },
                      { value: 95, label: '95% Crisp' },
                      { value: 88, label: '88% Glass' },
                      { value: 80, label: '80% Soft' },
                      { value: 70, label: '70% Frosted' },
                    ]}
                  />

                  {settings.bgThemePreset === 'custom_image' && (
                    <>
                      <SegmentedSettingRow<BackgroundFitMode>
                        label="Wallpaper Scaling"
                        value={settings.bgImageFit}
                        onChange={(v) => patchSetting('bgImageFit', v)}
                        options={[
                          { value: 'cover', label: 'Fill Screen' },
                          { value: 'contain', label: 'Fit Whole' },
                          { value: 'tile', label: 'Tile Pattern' },
                        ]}
                      />
                      <SegmentedSettingRow<BackgroundBlurLevel>
                        label="Wallpaper Blur"
                        value={settings.bgImageBlur}
                        onChange={(v) => patchSetting('bgImageBlur', v)}
                        options={[
                          { value: 0, label: 'Sharp' },
                          { value: 4, label: 'Soft (4px)' },
                          { value: 10, label: 'Dreamy (10px)' },
                          { value: 18, label: 'Ambient (18px)' },
                        ]}
                      />
                      <SegmentedSettingRow<BackgroundDimLevel>
                        label="Backdrop Contrast Dimming"
                        hint="Softens busy photos behind cards so edges stay clean"
                        value={settings.bgImageDim}
                        onChange={(v) => patchSetting('bgImageDim', v)}
                        options={[
                          { value: 0, label: '0%' },
                          { value: 20, label: '20%' },
                          { value: 40, label: '40%' },
                          { value: 60, label: '60%' },
                          { value: 75, label: '75%' },
                        ]}
                      />
                    </>
                  )}
                </div>

                <div className="pt-2 border-t border-[#D7E1EC] dark:border-[#213347] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold">Theme Pack Data (.json)</p>
                    <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7]">
                      Share or restore your colors, layout settings, and active custom images in one file.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={mediaBusy}
                      onClick={() => void handleExportThemePack()}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold whitespace-nowrap ${BTN_SILVER}`}
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Theme Pack
                    </button>
                    <button
                      type="button"
                      disabled={mediaBusy}
                      onClick={() => themePackImportRef.current?.click()}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold whitespace-nowrap ${BTN_GOLD}`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import Theme Pack
                    </button>
                    <input
                      ref={themePackImportRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={(e) => void handleImportThemePackChange(e)}
                      className="hidden"
                    />
                  </div>
                </div>
              </div>
            )}

            {tab === 'layout' && (
              <div className="space-y-3">
                <SegmentedSettingRow<ContainerWidth>
                  label="Page Container Width"
                  hint="Set how wide the main portal shell stretches on desktop screens"
                  value={settings.containerWidth}
                  onChange={(v) => patchSetting('containerWidth', v)}
                  options={[
                    { value: 'compact', label: 'Compact' },
                    { value: 'standard', label: 'Standard' },
                    { value: 'wide', label: 'Wide' },
                    { value: 'full', label: 'Full Width' },
                  ]}
                />

                <SegmentedSettingRow<GridDensity>
                  label="Catalog & Box Grid Density"
                  hint={
                    settings.enableMangaMode
                      ? 'Controls cards per row in Discover, Manga Browse, and Box views'
                      : 'Controls cards per row in Discover and Box views'
                  }
                  value={settings.gridDensity}
                  onChange={(v) => patchSetting('gridDensity', v)}
                  options={[
                    { value: 'compact', label: 'Dense' },
                    { value: 'standard', label: 'Standard' },
                    { value: 'cozy', label: 'Cozy' },
                  ]}
                />

                <SegmentedSettingRow<LibraryListLayout>
                  label="Default Anime Watchlist Layout"
                  value={settings.defaultWatchlistLayout}
                  onChange={(v) => patchSetting('defaultWatchlistLayout', v)}
                  options={[
                    { value: 'standard', label: 'Standard' },
                    { value: 'condensed', label: 'Condensed' },
                    { value: 'boxes', label: 'Boxes' },
                  ]}
                />

                {settings.enableMangaMode && (
                  <SegmentedSettingRow<LibraryListLayout>
                    label="Default Manga Library Layout"
                    value={settings.defaultMangaLayout}
                    onChange={(v) => patchSetting('defaultMangaLayout', v)}
                    options={[
                      { value: 'standard', label: 'Standard' },
                      { value: 'condensed', label: 'Condensed' },
                      { value: 'boxes', label: 'Grid' },
                    ]}
                  />
                )}

                <SettingToggleRow
                  label="Sticky Top Navigation Header"
                  hint="Keep search bar, tabs, and Dark Mode button pinned while scrolling"
                  checked={settings.stickyHeader}
                  onToggle={() => patchSetting('stickyHeader', !settings.stickyHeader)}
                />

                <div className="pt-1 space-y-2">
                  <p className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA]">
                    Library &amp; Card Visibility
                  </p>
                  <SettingToggleRow
                    label="Show Greeting & Date Banner"
                    checked={settings.showGreeting}
                    onToggle={() => patchSetting('showGreeting', !settings.showGreeting)}
                  />
                  <SettingToggleRow
                    label="Show 4-Card Summary Stats Strip"
                    checked={settings.showStatsGrid}
                    onToggle={() => patchSetting('showStatsGrid', !settings.showStatsGrid)}
                  />
                  <SettingToggleRow
                    label="Show Desktop Collections & Genre Sidebar"
                    hint={
                      settings.enableMangaMode
                        ? 'Hide for a wider single-column Anime Watchlist and Manga Library'
                        : 'Hide for a wider single-column Anime Watchlist'
                    }
                    checked={settings.showLibrarySidebar}
                    onToggle={() => patchSetting('showLibrarySidebar', !settings.showLibrarySidebar)}
                  />
                  <SettingToggleRow
                    label="Show Row Progress Bars"
                    checked={settings.showProgressBars}
                    onToggle={() => patchSetting('showProgressBars', !settings.showProgressBars)}
                  />
                  <SettingToggleRow
                    label="Show Romaji / Alternate Titles"
                    checked={settings.showAltTitles}
                    onToggle={() => patchSetting('showAltTitles', !settings.showAltTitles)}
                  />
                  <SettingToggleRow
                    label="Show Score & Rating Badges"
                    checked={settings.showScoreBadges}
                    onToggle={() => patchSetting('showScoreBadges', !settings.showScoreBadges)}
                  />
                  <SettingToggleRow
                    label="Show Collection Shelves & Personal Notes Inline"
                    checked={settings.showNotesAndShelves}
                    onToggle={() => patchSetting('showNotesAndShelves', !settings.showNotesAndShelves)}
                  />
                </div>
              </div>
            )}

            {tab === 'player' && (
              <div className="space-y-3">
                <SegmentedSettingRow<DefaultPlayerMode>
                  label="Default Anime Player"
                  hint="Embed streams directly from third-party hosts (saves Render server bandwidth). Direct proxies ad-free HLS."
                  value={settings.defaultPlayerMode}
                  onChange={(mode) => patchSetting('defaultPlayerMode', mode)}
                  options={[
                    { value: 'embed', label: 'Embed (Low Data)' },
                    { value: 'direct', label: 'Direct (Ad-Free)' },
                  ]}
                />

                <SettingToggleRow
                  label="Data Saver Mode"
                  hint={
                    settings.dataSaverMode
                      ? 'Active: Caps Direct & Offline streams at 720p and pauses background preloads'
                      : 'Cap Direct & Offline downloads at 720p and pause automatic next-episode/chapter preloads'
                  }
                  checked={settings.dataSaverMode}
                  onToggle={() => patchSetting('dataSaverMode', !settings.dataSaverMode)}
                />

                <SegmentedSettingRow<'sub' | 'dub'>
                  label="Default Audio Track"
                  hint="Synced to your account when signed in"
                  value={preferences.preferredLang}
                  onChange={(lang) => void onUpdatePreferences({ preferredLang: lang })}
                  options={[
                    { value: 'sub', label: 'SUB' },
                    { value: 'dub', label: 'DUB' },
                  ]}
                />

                <SegmentedSettingRow<VideoQuality>
                  label="Default Stream & Download Quality"
                  hint={
                    settings.dataSaverMode &&
                    (preferences.preferredQuality === 'auto' ||
                      preferences.preferredQuality === '1080p' ||
                      !preferences.preferredQuality)
                      ? 'Capped at 720p while Data Saver Mode is ON'
                      : undefined
                  }
                  value={preferences.preferredQuality || 'auto'}
                  onChange={(q) => void onUpdatePreferences({ preferredQuality: q })}
                  options={[
                    { value: 'auto', label: 'Auto' },
                    { value: '1080p', label: '1080p' },
                    { value: '720p', label: '720p' },
                    { value: '480p', label: '480p' },
                  ]}
                />

                <SegmentedSettingRow<PlaybackSpeedOption>
                  label="Default Video Playback Speed"
                  hint="Applies automatically to Direct HLS & Offline video players"
                  value={settings.playbackRate}
                  onChange={(rate) => patchSetting('playbackRate', rate)}
                  options={[
                    { value: 0.75, label: '0.75x' },
                    { value: 1, label: '1x' },
                    { value: 1.25, label: '1.25x' },
                    { value: 1.5, label: '1.5x' },
                    { value: 2, label: '2x' },
                  ]}
                />

                <SegmentedSettingRow<UpNextCountdownOption>
                  label="Up Next Auto-Advance Countdown"
                  hint="Countdown before starting the next episode when Autoplay is On"
                  value={settings.upNextCountdownSec}
                  onChange={(sec) => patchSetting('upNextCountdownSec', sec)}
                  options={[
                    { value: 0, label: 'Instant' },
                    { value: 3, label: '3s' },
                    { value: 5, label: '5s' },
                    { value: 10, label: '10s' },
                  ]}
                />

                <SettingToggleRow
                  label="Autoplay Next Episode"
                  checked={Boolean(preferences.autoplay)}
                  onToggle={() => void onUpdatePreferences({ autoplay: !preferences.autoplay })}
                />
                <SettingToggleRow
                  label="Auto-Skip Intro / OP Chapters"
                  checked={Boolean(preferences.autoSkipIntro)}
                  onToggle={() => void onUpdatePreferences({ autoSkipIntro: !preferences.autoSkipIntro })}
                />
                <SettingToggleRow
                  label="Auto-Remove Watched Offline Episodes"
                  checked={Boolean(preferences.autoCleanOffline)}
                  onToggle={() => void onUpdatePreferences({ autoCleanOffline: !preferences.autoCleanOffline })}
                />
                <SettingToggleRow
                  label="Auto-Preload Next Episode on Wi-Fi"
                  hint={settings.dataSaverMode ? 'Paused automatically while Data Saver Mode is ON' : undefined}
                  checked={Boolean(preferences.autoPreloadNext)}
                  onToggle={() => void onUpdatePreferences({ autoPreloadNext: !preferences.autoPreloadNext })}
                />
                <SettingToggleRow
                  label="Show Series Details & Franchise Panel in Theater"
                  hint="Turn off for a distraction-free video & episode picker view"
                  checked={settings.showTheaterSeriesInfo}
                  onToggle={() => patchSetting('showTheaterSeriesInfo', !settings.showTheaterSeriesInfo)}
                />
              </div>
            )}

            {tab === 'reader' && (
              <div className="space-y-3">
                <SegmentedSettingRow<'vertical' | 'rtl' | 'ltr'>
                  label="Reading Mode"
                  value={readerPrefs.readingMode}
                  onChange={(v) => patchReaderPrefs({ readingMode: v })}
                  options={[
                    { value: 'vertical', label: 'Vertical Strip' },
                    { value: 'rtl', label: 'Right-to-Left' },
                    { value: 'ltr', label: 'Left-to-Right' },
                  ]}
                />

                <SegmentedSettingRow<'width' | 'height' | 'original'>
                  label="Page Fit Mode"
                  value={readerPrefs.fitMode}
                  onChange={(v) => patchReaderPrefs({ fitMode: v })}
                  options={[
                    { value: 'width', label: 'Fit Width' },
                    { value: 'height', label: 'Fit Height' },
                    { value: 'original', label: 'Original Size' },
                  ]}
                />

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#C6D7E8] dark:border-[#2E4866] rounded-xs">
                  <div>
                    <p className="text-xs font-bold">Default Page Zoom</p>
                    <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7]">Applies when fit mode is Width or Height</p>
                  </div>
                  <select
                    value={readerPrefs.zoomPercent}
                    onChange={(e) =>
                      patchReaderPrefs({ zoomPercent: Number(e.target.value) as MangaReaderPrefs['zoomPercent'] })
                    }
                    aria-label="Default manga zoom level"
                    className={`px-2.5 py-1 text-xs font-bold ${INPUT_CLS}`}
                  >
                    {MANGA_ZOOM_PRESETS.map((z) => (
                      <option key={z} value={z}>
                        {z}%
                      </option>
                    ))}
                  </select>
                </div>

                <SegmentedSettingRow<ReaderBrightnessOption>
                  label="Page Brightness Filter"
                  hint="Dim bright white manga pages for comfortable night reading"
                  value={settings.readerBrightness}
                  onChange={(v) => patchSetting('readerBrightness', v)}
                  options={[
                    { value: 100, label: '100% Normal' },
                    { value: 85, label: '85% Soft' },
                    { value: 70, label: '70% Night' },
                  ]}
                />

                <SettingToggleRow
                  label="Warm Paper / Night Tint"
                  hint="Applies a gentle sepia warmth to manga pages"
                  checked={settings.readerWarmTint}
                  onToggle={() => patchSetting('readerWarmTint', !settings.readerWarmTint)}
                />
                <SettingToggleRow
                  label="Gap Between Pages (Vertical Mode)"
                  checked={readerPrefs.pageGap}
                  onToggle={() => patchReaderPrefs({ pageGap: !readerPrefs.pageGap })}
                />
                <SettingToggleRow
                  label="Show Page Counter Bar"
                  checked={readerPrefs.showPageNumber}
                  onToggle={() => patchReaderPrefs({ showPageNumber: !readerPrefs.showPageNumber })}
                />
                <SettingToggleRow
                  label="Hide Controls in Fullscreen"
                  checked={readerPrefs.hideFullscreenOverlay}
                  onToggle={() => patchReaderPrefs({ hideFullscreenOverlay: !readerPrefs.hideFullscreenOverlay })}
                />
                <SettingToggleRow
                  label="Background Preload Next Chapter"
                  hint={
                    settings.dataSaverMode
                      ? 'Paused automatically while Data Saver Mode is ON'
                      : 'Prefetch next chapter pages on Wi-Fi for instant page turns'
                  }
                  checked={settings.readerPreloadChapters}
                  onToggle={() => patchSetting('readerPreloadChapters', !settings.readerPreloadChapters)}
                />

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#C6D7E8] dark:border-[#2E4866] rounded-xs">
                  <div className="min-w-0">
                    <p className="text-xs font-bold">Offline Manga Storage</p>
                    <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7] tabular-nums">
                      {offlineMangaChapters.length > 0
                        ? `${offlineMangaChapters.length} chapter${offlineMangaChapters.length === 1 ? '' : 's'} saved (${formatByteSize(
                            offlineMangaChapters.reduce((sum, ch) => sum + (ch.byteSize || 0), 0)
                          )})`
                        : 'No chapters saved offline yet.'}
                    </p>
                  </div>
                  {offlineMangaChapters.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void clearAllOfflineMangaChapters()}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold text-[#991B1B] dark:text-rose-400 whitespace-nowrap shrink-0 ${BTN_SILVER}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear Offline Chapters
                    </button>
                  )}
                </div>
              </div>
            )}

            {tab === 'startup' && (
              <div className="space-y-4">
                <div className="space-y-2.5">
                  <SettingToggleRow
                    label="Enable Manga Mode"
                    hint="Off by default for an Anime-only app. Your saved manga library, reader, and offline chapters are kept safe and can be turned back on anytime."
                    checked={settings.enableMangaMode}
                    onToggle={() => patchSetting('enableMangaMode', !settings.enableMangaMode)}
                  />

                  {settings.enableMangaMode && (
                    <SegmentedSettingRow<StartupMediaMode>
                      label="Startup Media Section"
                      hint="Choose which section opens when launching fresh"
                      value={settings.startupMediaMode}
                      onChange={(v) => patchSetting('startupMediaMode', v)}
                      options={[
                        { value: 'remember', label: 'Remember Last' },
                        { value: 'anime', label: 'Anime' },
                        { value: 'manga', label: 'Manga' },
                      ]}
                    />
                  )}

                  <SegmentedSettingRow<StartupAnimeTab>
                    label="Default Anime Landing Tab"
                    hint="Used when no active Theater stream is resumed"
                    value={settings.defaultAnimeTab}
                    onChange={(v) => patchSetting('defaultAnimeTab', v)}
                    options={[
                      { value: 'watchlist', label: 'Watchlist' },
                      { value: 'discover', label: 'Discover' },
                      { value: 'airing', label: 'Airing' },
                    ]}
                  />

                  {settings.enableMangaMode && (
                    <SegmentedSettingRow<StartupMangaTab>
                      label="Default Manga Landing Tab"
                      hint="Used when no active Manga Reader session is resumed"
                      value={settings.defaultMangaTab}
                      onChange={(v) => patchSetting('defaultMangaTab', v)}
                      options={[
                        { value: 'library', label: 'Library' },
                        { value: 'browse', label: 'Browse' },
                        { value: 'updates', label: 'Updates' },
                      ]}
                    />
                  )}

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 bg-[#F7FAFC] dark:bg-[#131E2C] border border-[#C6D7E8] dark:border-[#2E4866] rounded-xs">
                    <div>
                      <p className="text-xs font-bold">Default List Sort Order</p>
                      <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7]">
                        {settings.enableMangaMode
                          ? 'Initial sort order for Anime Watchlist and Manga Library'
                          : 'Initial sort order for your Anime Watchlist'}
                      </p>
                    </div>
                    <select
                      value={settings.defaultListSort}
                      onChange={(e) => patchSetting('defaultListSort', e.target.value as LibraryListSort)}
                      aria-label="Default library sort order"
                      className={`px-2.5 py-1.5 sm:py-1 ${TAP_BTN} text-xs font-bold ${INPUT_CLS}`}
                    >
                      <option value="updated">Recently updated</option>
                      <option value="title">Title A–Z</option>
                      <option value="rating">Highest rated</option>
                      <option value="progress">Most progress</option>
                    </select>
                  </div>
                </div>

                <div className="pt-2 border-t border-[#D7E1EC] dark:border-[#213347] space-y-2.5">
                  <p className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA]">Sync &amp; Backup Tools</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenMalSync();
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      {malLabel}
                    </button>
                    <button
                      type="button"
                      onClick={onExportJson}
                      disabled={!canExport}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold disabled:opacity-40 ${BTN_SILVER}`}
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export JSON
                    </button>
                    <button
                      type="button"
                      onClick={onTriggerImportJson}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import JSON
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t border-[#D7E1EC] dark:border-[#213347] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold">Reset Appearance &amp; Layout</p>
                    <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7]">
                      Restore classic blue &amp; gold portal defaults (keeps your saved lists).
                    </p>
                  </div>
                  {confirmReset ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          resetSettings();
                          setCustomAccentInput(DEFAULT_APPEARANCE_SETTINGS.customAccentHex);
                          setCustomBg1Input(DEFAULT_APPEARANCE_SETTINGS.customBgHex);
                          setCustomBg2Input(DEFAULT_APPEARANCE_SETTINGS.customBgSecondaryHex);
                          setImageUrlInput('');
                          setConfirmReset(false);
                        }}
                        className={`px-3 py-1.5 ${TAP_BTN} text-xs font-bold bg-[#FEF2F2] dark:bg-rose-950/50 border border-[#DC2626] text-[#991B1B] dark:text-rose-300 rounded-xs`}
                      >
                        Confirm Reset
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReset(false)}
                        className={`px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmReset(true)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Defaults
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="bg-[#F4F8FC] dark:bg-[#131E2C] border-t border-[#C5D5E5] dark:border-[#2E4866] px-4 py-2.5 mhc-safe-bottom flex items-center justify-between gap-3 shrink-0">
          <p className="text-[11px] text-[#5D738A] dark:text-[#93ADC7]">
            Changes apply immediately and save automatically.
          </p>
          <button type="button" onClick={onClose} className={`px-4 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
