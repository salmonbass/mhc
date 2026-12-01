import { useEffect, useState } from 'react';
import { Play, Trash2, X } from 'lucide-react';
import { WATCH_STATUS_LABELS } from '../lib/storage';
import type { AudioTrack, WatchStatus, WatchlistEntry } from '../types/anime';
import { AnimePoster } from './AnimePoster';

interface EditEntryModalProps {
  entry: WatchlistEntry | null;
  onClose: () => void;
  onSave: (updated: WatchlistEntry) => Promise<void>;
  onDelete: (anilistId: number) => Promise<void>;
  onWatch: (entry: WatchlistEntry, episode: number) => void;
}

const STATUS_OPTIONS: WatchStatus[] = [
  'watching',
  'plan_to_watch',
  'completed',
  'on_hold',
  'dropped',
];

export function EditEntryModal({
  entry,
  onClose,
  onSave,
  onDelete,
  onWatch,
}: EditEntryModalProps) {
  const [watchStatus, setWatchStatus] = useState<WatchStatus>('watching');
  const [currentEpisode, setCurrentEpisode] = useState(0);
  const [rating, setRating] = useState(0);
  const [preferredLang, setPreferredLang] = useState<AudioTrack>('sub');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!entry) return;
    setWatchStatus(entry.watchStatus);
    setCurrentEpisode(entry.currentEpisode);
    setRating(entry.rating);
    setPreferredLang(entry.preferredLang);
    setNotes(entry.notes);
  }, [entry]);

  useEffect(() => {
    if (!entry) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [entry, onClose]);

  if (!entry) return null;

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

  const nextToWatch =
    entry.totalEpisodes > 0
      ? Math.min(entry.totalEpisodes, Math.max(1, currentEpisode + 1))
      : Math.max(1, currentEpisode + 1);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white dark:bg-[#0F1722] border border-[#6D9BC7] dark:border-[#345982] rounded-sm overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-modal-title"
      >
        <div className="bg-[linear-gradient(180deg,#70A3D1_0%,#4982B8_100%)] dark:bg-[linear-gradient(180deg,#2C5582_0%,#1A3657_100%)] px-4 py-3 flex items-center justify-between gap-4 border-b border-[#3D6E9E] dark:border-[#2A496B] text-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-0.5 bg-white dark:bg-[#162233] border border-[#3D6E9E] shrink-0">
              <AnimePoster
                src={entry.coverImage}
                alt={entry.title}
                className="w-10 h-14"
              />
            </div>
            <div className="min-w-0">
              <h2
                id="edit-modal-title"
                className="text-base font-bold text-white truncate drop-shadow-xs"
              >
                {entry.title}
              </h2>
              <p className="text-[11px] text-[#DCE9F5] truncate mt-0.5">
                {entry.format || 'TV'}
                {' · '}
                AniList #{entry.anilistId}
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
          <button
            type="button"
            onClick={onClose}
            aria-label="Close editor"
            className="p-1.5 bg-[linear-gradient(180deg,#FFFFFF_0%,#DCE5EF_100%)] dark:bg-[linear-gradient(180deg,#2A3B52_0%,#1A2738_100%)] border border-[#5B7C9E] dark:border-[#3E5878] text-[#1A2430] dark:text-[#E6EEF6] rounded-xs hover:brightness-105"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4 bg-white dark:bg-[#0F1722] text-[#1A2430] dark:text-[#E6EEF6]">
          <div>
            <label className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-2">
              Watch status
            </label>
            <div className="flex flex-wrap gap-1.5">
              {STATUS_OPTIONS.map((status) => {
                const active = watchStatus === status;
                return (
                  <button
                    key={status}
                    type="button"
                    onClick={() => {
                      setWatchStatus(status);
                      if (status === 'completed' && entry.totalEpisodes > 0) {
                        setCurrentEpisode(entry.totalEpisodes);
                      }
                    }}
                    className={`px-3 py-1.5 text-xs font-bold rounded-xs border transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] border-[#B5720C] text-[#2F1D00]'
                        : 'bg-[linear-gradient(180deg,#FFFFFF_0%,#E6EEF6_100%)] dark:bg-[linear-gradient(180deg,#243347_0%,#192536_100%)] text-[#1E4770] dark:text-[#C7DAEE] border-[#9FB4C9] dark:border-[#35506E] hover:brightness-105'
                    }`}
                  >
                    {WATCH_STATUS_LABELS[status]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="edit-episode"
                className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5"
              >
                Episodes watched
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCurrentEpisode((c) => Math.max(0, c - 1))}
                  className="px-2.5 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#DCE5EF_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs text-[#1A2430] dark:text-[#E6EEF6]"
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
                  className="w-full px-2 py-1.5 text-xs font-bold tabular-nums text-center bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setCurrentEpisode((c) =>
                      entry.totalEpisodes > 0 ? Math.min(entry.totalEpisodes, c + 1) : c + 1
                    )
                  }
                  className="px-2.5 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#DCE5EF_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs text-[#004C99] dark:text-[#7CC4FA]"
                >
                  +
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="edit-rating"
                className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5"
              >
                Score (0–10)
              </label>
              <select
                id="edit-rating"
                value={rating}
                onChange={(e) => setRating(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs font-bold tabular-nums bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] focus:outline-none"
              >
                <option value={0}>Unrated</option>
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {n} / 10
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5">
                AniEmbed audio
              </label>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#EEF4FA] dark:bg-[#141F2E] border border-[#9FB4C9] dark:border-[#35506E]">
                <button
                  type="button"
                  onClick={() => setPreferredLang('sub')}
                  className={`py-1 text-xs font-bold transition-colors ${
                    preferredLang === 'sub'
                      ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] border border-[#B5720C]'
                      : 'text-[#355A82] dark:text-[#93ADC7]'
                  }`}
                >
                  Sub
                </button>
                <button
                  type="button"
                  onClick={() => setPreferredLang('dub')}
                  className={`py-1 text-xs font-bold transition-colors ${
                    preferredLang === 'dub'
                      ? 'bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] text-[#2F1D00] border border-[#B5720C]'
                      : 'text-[#355A82] dark:text-[#93ADC7]'
                  }`}
                >
                  Dub
                </button>
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="edit-notes"
              className="block text-xs font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5"
            >
              Personal notes
            </label>
            <textarea
              id="edit-notes"
              rows={3}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Episode reminders, timestamps, or thoughts..."
              className="w-full px-3 py-2 text-xs bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] placeholder:text-[#6E849C] focus:outline-none resize-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#C5D5E5] dark:border-[#2A425C]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRemove}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#B91C1C] dark:text-rose-400 bg-[#FEF2F2] dark:bg-rose-950/40 border border-[#FCA5A5] dark:border-rose-700/60 rounded-xs hover:brightness-105 whitespace-nowrap shrink-0"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs text-[#1E3A56] dark:text-[#D8E6F5] hover:brightness-105 whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5 text-[#D97706] dark:text-amber-400" />
                Watch Ep {nextToWatch}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFFFFF_0%,#D9E4F0_100%)] dark:bg-[linear-gradient(180deg,#263547_0%,#192433_100%)] border border-[#8CA2B8] dark:border-[#3E5571] rounded-xs text-[#1E3A56] dark:text-[#D8E6F5] whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 text-xs font-bold bg-[linear-gradient(180deg,#FFE27D_0%,#F6A623_100%)] dark:bg-[linear-gradient(180deg,#FBBF24_0%,#D97706_100%)] border border-[#B5720C] dark:border-[#92400E] rounded-xs text-[#2F1D00] dark:text-[#1C0F00] hover:brightness-105 disabled:opacity-50 whitespace-nowrap shrink-0"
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
