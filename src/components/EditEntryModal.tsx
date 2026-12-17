import { useEffect, useState } from 'react';
import { Film, Play, Plus, Tag, Trash2, X } from 'lucide-react';
import { fetchAnimeById, getConnectedAnimeRelations, type ConnectedAnimeRelation } from '../lib/anilist';
import { getNextEpisodeForEntry, sanitizeCollections, WATCH_STATUS_LABELS } from '../lib/storage';
import { BTN_GOLD, BTN_SILVER, INPUT_CLS, MODAL_HEADER, MODAL_WRAP, TAP_BTN, TAP_ICON_BTN } from '../lib/ui';
import type { AudioTrack, WatchStatus, WatchlistEntry } from '../types/anime';
import { AnimePoster } from './AnimePoster';

interface EditEntryModalProps {
  entry: WatchlistEntry | null;
  onClose: () => void;
  onSave: (updated: WatchlistEntry) => Promise<void>;
  onDelete: (anilistId: number) => Promise<void>;
  onWatch: (entry: WatchlistEntry, episode: number) => void;
  onWatchRelation?: (anilistId: number) => void;
}

const STATUS_OPTIONS: WatchStatus[] = ['watching', 'plan_to_watch', 'completed', 'on_hold', 'dropped'];
const PRESET_COLLECTIONS = ['Favorites', 'Weekend Binge', 'Peak', 'Watch with Friends', 'Seasonal'];

export function EditEntryModal({ entry, onClose, onSave, onDelete, onWatch, onWatchRelation }: EditEntryModalProps) {
  const [watchStatus, setWatchStatus] = useState<WatchStatus>('watching');
  const [currentEpisode, setCurrentEpisode] = useState(0);
  const [rating, setRating] = useState(0);
  const [preferredLang, setPreferredLang] = useState<AudioTrack>('sub');
  const [notes, setNotes] = useState('');
  const [collections, setCollections] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState('');
  const [relations, setRelations] = useState<ConnectedAnimeRelation[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!entry) {
      setRelations([]);
      return;
    }
    setWatchStatus(entry.watchStatus);
    setCurrentEpisode(entry.currentEpisode);
    setRating(entry.rating);
    setPreferredLang(entry.preferredLang);
    setNotes(entry.notes);
    setCollections(sanitizeCollections(entry.collections));
    setCustomTagInput('');

    let cancelled = false;
    fetchAnimeById(entry.anilistId)
      .then((media) => {
        if (!cancelled) setRelations(getConnectedAnimeRelations(media));
      })
      .catch(() => {
        if (!cancelled) setRelations([]);
      });
    return () => {
      cancelled = true;
    };
  }, [entry]);

  useEffect(() => {
    if (!entry) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [entry, onClose]);

  if (!entry) return null;

  const toggleCollectionTag = (label: string) => {
    const clean = label.trim().slice(0, 40);
    if (!clean) return;
    setCollections((prev) => {
      const exists = prev.some((c) => c.toLowerCase() === clean.toLowerCase());
      if (exists) return prev.filter((c) => c.toLowerCase() !== clean.toLowerCase());
      return sanitizeCollections([...prev, clean]);
    });
  };

  const handleAddCustomTag = () => {
    const clean = customTagInput.trim().slice(0, 40);
    if (!clean) return;
    setCollections((prev) => sanitizeCollections([...prev, clean]));
    setCustomTagInput('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const resolvedEpisodes =
        watchStatus === 'completed' && entry.totalEpisodes > 0
          ? entry.totalEpisodes
          : Math.max(0, Math.min(5000, currentEpisode));
      await onSave({
        ...entry,
        watchStatus,
        currentEpisode: resolvedEpisodes,
        rating: Math.max(0, Math.min(10, rating)),
        preferredLang,
        notes: notes.slice(0, 1000),
        collections: sanitizeCollections(collections),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    setSaving(true);
    try {
      await onDelete(entry.anilistId);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const nextToWatch = getNextEpisodeForEntry({ ...entry, currentEpisode });

  return (
    <div className={MODAL_WRAP} onClick={onClose}>
      <div
        className="w-full max-w-xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col bg-white dark:bg-[#0F1722] border border-[#6D9BC7] dark:border-[#345982] rounded-t-lg sm:rounded-sm overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-modal-title"
      >
        <div className={`${MODAL_HEADER} px-4 py-3 flex items-center justify-between gap-4 shrink-0`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-0.5 bg-white dark:bg-[#162233] border border-[#3D6E9E] shrink-0">
              <AnimePoster src={entry.coverImage} alt={entry.title} className="w-10 h-14" />
            </div>
            <div className="min-w-0">
              <h2 id="edit-modal-title" className="text-base font-bold text-white truncate drop-shadow-xs">
                {entry.title}
              </h2>
              <p className="text-[11px] text-[#DCE9F5] truncate mt-0.5">
                {entry.format || 'TV'} · AniList #{entry.anilistId}
                {entry.malId ? (
                  <>
                    {' · '}
                    <a
                      href={`https://myanimelist.net/anime/${entry.malId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#FFE27D] underline"
                    >
                      MAL #{entry.malId}
                    </a>
                  </>
                ) : null}
                {entry.totalEpisodes > 0 ? ` · ${entry.totalEpisodes} episodes` : ''}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close editor" className={`p-1.5 ${TAP_ICON_BTN} ${BTN_SILVER}`}>
            <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 sm:p-5 space-y-4 overflow-y-auto mhc-safe-bottom bg-white dark:bg-[#0F1722] text-[#1A2430] dark:text-[#E6EEF6]">
          <div>
            <label className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-2">Watch status</label>
            <div className="flex flex-wrap gap-1.5">
              {STATUS_OPTIONS.map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => {
                    setWatchStatus(status);
                    if (status === 'completed' && entry.totalEpisodes > 0) setCurrentEpisode(entry.totalEpisodes);
                  }}
                  className={`px-3 py-1.5 ${TAP_BTN} text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                    watchStatus === status ? BTN_GOLD : BTN_SILVER
                  }`}
                >
                  {WATCH_STATUS_LABELS[status]}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="edit-episode" className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5">
                Episodes watched
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCurrentEpisode((c) => Math.max(0, c - 1))}
                  className={`px-3 py-1.5 ${TAP_ICON_BTN} text-xs font-bold ${BTN_SILVER}`}
                >
                  -
                </button>
                <input
                  id="edit-episode"
                  type="number"
                  min={0}
                  max={entry.totalEpisodes > 0 ? entry.totalEpisodes : 5000}
                  value={currentEpisode}
                  onChange={(e) => setCurrentEpisode(Math.max(0, Number(e.target.value) || 0))}
                  className={`w-full px-2 py-1.5 ${TAP_BTN} text-xs font-bold tabular-nums text-center ${INPUT_CLS}`}
                />
                <button
                  type="button"
                  onClick={() =>
                    setCurrentEpisode((c) => (entry.totalEpisodes > 0 ? Math.min(entry.totalEpisodes, c + 1) : c + 1))
                  }
                  className={`px-3 py-1.5 ${TAP_ICON_BTN} text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] ${BTN_SILVER}`}
                >
                  +
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="edit-rating" className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5">
                Score (0–10)
              </label>
              <select
                id="edit-rating"
                value={rating}
                onChange={(e) => setRating(Number(e.target.value))}
                className={`w-full px-2.5 py-1.5 ${TAP_BTN} text-xs font-bold tabular-nums ${INPUT_CLS}`}
              >
                <option value={0}>Unrated</option>
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>{n} / 10</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5">Stream audio</label>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#EEF4FA] dark:bg-[#141F2E] border border-[#9FB4C9] dark:border-[#35506E]">
                {(['sub', 'dub'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setPreferredLang(lang)}
                    className={`py-1.5 sm:py-1 min-h-[40px] sm:min-h-0 text-xs font-bold transition-colors ${
                      preferredLang === lang
                        ? 'mhc-seg-active'
                        : 'text-[#355A82] dark:text-[#93ADC7]'
                    }`}
                  >
                    {lang === 'sub' ? 'Sub' : 'Dub'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Personal Collections / Shelves */}
          <div className="space-y-2">
            <label className="flex items-center gap-1.5 text-xs font-bold text-[#355A82] dark:text-[#93ADC7]">
              <Tag className="w-3.5 h-3.5" />
              Personal Collections (up to 10)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_COLLECTIONS.map((preset) => {
                const active = collections.some((c) => c.toLowerCase() === preset.toLowerCase());
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => toggleCollectionTag(preset)}
                    className={`px-2.5 py-1 text-[11px] font-bold border rounded-xs transition-colors ${
                      active
                        ? 'bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border-[#79AC30] dark:border-[#5D8C22]'
                        : 'bg-[#F4F8FC] dark:bg-[#131E2C] text-[#355A82] dark:text-[#93ADC7] border-[#B8C9DA] dark:border-[#2E4866] hover:border-[#4982B8]'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {preset}
                  </button>
                );
              })}
              {collections
                .filter((c) => !PRESET_COLLECTIONS.some((p) => p.toLowerCase() === c.toLowerCase()))
                .map((custom) => (
                  <button
                    key={custom}
                    type="button"
                    onClick={() => toggleCollectionTag(custom)}
                    className="px-2.5 py-1 text-[11px] font-bold bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border border-[#79AC30] dark:border-[#5D8C22] rounded-xs"
                  >
                    {custom} ×
                  </button>
                ))}
            </div>
            {collections.length < 10 && (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  maxLength={40}
                  value={customTagInput}
                  onChange={(e) => setCustomTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomTag();
                    }
                  }}
                  placeholder="Create custom shelf tag..."
                  aria-label="Custom collection tag"
                  className={`flex-1 px-2.5 py-1 text-xs ${INPUT_CLS}`}
                />
                <button
                  type="button"
                  onClick={handleAddCustomTag}
                  disabled={!customTagInput.trim()}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 sm:py-1 ${TAP_BTN} text-xs font-bold disabled:opacity-40 ${BTN_SILVER}`}
                >
                  <Plus className="w-3 h-3" />
                  Add
                </button>
              </div>
            )}
          </div>

          <div>
            <label htmlFor="edit-notes" className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5">
              Personal notes
            </label>
            <textarea
              id="edit-notes"
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Episode reminders, timestamps, or thoughts..."
              className={`w-full px-3 py-2 text-xs resize-none ${INPUT_CLS}`}
            />
          </div>

          {relations.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-[#C5D5E5] dark:border-[#2A425C]">
              <p className="flex items-center gap-1.5 text-xs font-bold text-[#355A82] dark:text-[#93ADC7]">
                <Film className="w-3.5 h-3.5" />
                Related Seasons &amp; Movies
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto pr-1">
                {relations.slice(0, 6).map((rel) => {
                  const relTitle = rel.node.title.english || rel.node.title.romaji || `Anime #${rel.node.id}`;
                  return (
                    <button
                      key={rel.node.id}
                      type="button"
                      onClick={() => {
                        if (onWatchRelation) {
                          onWatchRelation(rel.node.id);
                          onClose();
                        }
                      }}
                      className="flex items-center gap-2 p-2 sm:p-1.5 text-left bg-[#F4F8FC] dark:bg-[#131E2C] border border-[#B8C9DA] dark:border-[#2E4866] hover:border-[#4982B8]"
                    >
                      <AnimePoster
                        src={rel.node.coverImage.large || rel.node.coverImage.extraLarge || ''}
                        alt={relTitle}
                        className="w-8 h-11 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <span className="block text-[10px] font-bold uppercase text-[#B45309] dark:text-amber-400">
                          {rel.label}
                        </span>
                        <span className="block text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] truncate">
                          {relTitle}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#C5D5E5] dark:border-[#2A425C]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRemove}
                disabled={saving}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold text-[#B91C1C] dark:text-rose-400 bg-[#FEF2F2] dark:bg-rose-950/40 border border-[#FCA5A5] dark:border-rose-700/60 rounded-xs hover:brightness-105 whitespace-nowrap shrink-0`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
              <button
                type="button"
                onClick={() => {
                  onWatch(entry, nextToWatch);
                  onClose();
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
              >
                <Play className="w-3.5 h-3.5 text-[#D97706] dark:text-amber-400" />
                Watch Ep {nextToWatch}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button type="button" onClick={onClose} className={`px-3.5 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className={`px-4 py-1.5 ${TAP_BTN} text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0 ${BTN_GOLD}`}
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
