import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { resolveMangaChapterCount } from '../lib/mangaApi';
import { clampChapterNum, clearReadChaptersLocal, MANGA_STATUS_LABELS } from '../lib/mangaStorage';
import { clampInt, sanitizeCollections } from '../lib/storage';
import { BTN_GOLD, BTN_SILVER, INPUT_CLS, MODAL_HEADER, MODAL_WRAP, TAP_BTN, TAP_ICON_BTN } from '../lib/ui';
import type { MangaEntry, MangaReadStatus } from '../types/manga';
import { AnimePoster } from './AnimePoster';

interface EditMangaModalProps {
  entry: MangaEntry | null;
  onClose: () => void;
  onSave: (updated: MangaEntry) => Promise<unknown>;
  onDelete: (mangaKey: string) => Promise<void>;
  onRead: (entry: MangaEntry) => void;
}

const READ_STATUSES: MangaReadStatus[] = ['reading', 'plan_to_read', 'completed', 'on_hold', 'dropped'];

export function EditMangaModal({ entry, onClose, onSave, onDelete, onRead }: EditMangaModalProps) {
  const [readStatus, setReadStatus] = useState<MangaReadStatus>('reading');
  const [currentChapter, setCurrentChapter] = useState(0);
  const [totalChapters, setTotalChapters] = useState(0);
  const [rating, setRating] = useState(0);
  const [notes, setNotes] = useState('');
  const [collections, setCollections] = useState<string[]>([]);
  const [newCollection, setNewCollection] = useState('');
  const [resolvingTotal, setResolvingTotal] = useState(false);
  const [resolvedSourceLabel, setResolvedSourceLabel] = useState('');
  const [saving, setSaving] = useState(false);

  const lookupChapterTotal = useCallback(
    async (targetEntry: MangaEntry, applyCompletedChapter: boolean) => {
      setResolvingTotal(true);
      try {
        const res = await resolveMangaChapterCount(targetEntry);
        if (res.totalChapters > 0) {
          setTotalChapters(res.totalChapters);
          if (res.sourceUsed) setResolvedSourceLabel(`Found via ${res.sourceUsed}`);
          if (applyCompletedChapter) {
            setCurrentChapter(res.totalChapters);
          }
        }
        return res.totalChapters;
      } finally {
        setResolvingTotal(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!entry) return;
    setReadStatus(entry.readStatus);
    setCurrentChapter(entry.currentChapter);
    setTotalChapters(entry.totalChapters);
    setRating(entry.rating);
    setNotes(entry.notes || '');
    setCollections(entry.collections || []);
    setNewCollection('');
    setResolvedSourceLabel('');

    if (entry.totalChapters > 0) return;

    let cancelled = false;
    setResolvingTotal(true);
    resolveMangaChapterCount(entry)
      .then((res) => {
        if (cancelled || res.totalChapters <= 0) return;
        setTotalChapters(res.totalChapters);
        if (res.sourceUsed) setResolvedSourceLabel(`Found via ${res.sourceUsed}`);
        if (entry.readStatus === 'completed') {
          setCurrentChapter((prev) => Math.max(prev, res.totalChapters));
        }
      })
      .finally(() => {
        if (!cancelled) setResolvingTotal(false);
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

  const handleStatusChange = (nextStatus: MangaReadStatus) => {
    setReadStatus(nextStatus);
    if (nextStatus === 'completed') {
      if (totalChapters > 0) {
        setCurrentChapter(totalChapters);
      } else {
        void lookupChapterTotal(entry, true);
      }
    }
  };

  const handleAddCollection = () => {
    const clean = newCollection.trim().slice(0, 40);
    if (!clean) return;
    setCollections((prev) => sanitizeCollections([...prev, clean]));
    setNewCollection('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      let cleanTotal = clampInt(totalChapters, 0, 10000);
      if (readStatus === 'completed' && cleanTotal === 0) {
        const fetchedTotal = await lookupChapterTotal(entry, false);
        if (fetchedTotal > 0) cleanTotal = fetchedTotal;
      }

      const cleanCurrent =
        readStatus === 'completed' && cleanTotal > 0
          ? cleanTotal
          : clampChapterNum(currentChapter);

      if (entry.readStatus === 'completed' && readStatus !== 'completed' && cleanCurrent < entry.currentChapter) {
        clearReadChaptersLocal(entry.mangaKey);
      }

      await onSave({
        ...entry,
        readStatus,
        currentChapter: cleanCurrent,
        totalChapters: cleanTotal,
        rating: clampInt(rating, 0, 10),
        notes: notes.slice(0, 1000),
        collections: sanitizeCollections(collections),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={MODAL_WRAP} onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[92dvh] sm:max-h-[90vh] flex flex-col bg-white dark:bg-[#0F1722] border border-[#4982B8] dark:border-[#345982] rounded-t-lg sm:rounded-xs shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Edit Manga Entry"
      >
        <div className={`${MODAL_HEADER} px-4 py-2.5 flex items-center justify-between gap-3 shrink-0`}>
          <h2 className="text-sm font-bold truncate">Edit Manga Entry</h2>
          <button type="button" onClick={onClose} aria-label="Close modal" className={`p-1.5 hover:bg-white/15 rounded-xs ${TAP_ICON_BTN}`}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)} className="p-4 space-y-4 overflow-y-auto mhc-safe-bottom">
          <div className="flex items-start gap-3">
            <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
              <AnimePoster src={entry.coverImage} alt={entry.title} className="w-16 h-22" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm font-bold text-[#004C99] dark:text-[#7CC4FA]">{entry.title}</p>
              <p className="text-xs text-[#5D738A] dark:text-[#93ADC7]">
                {entry.format} · Source: {entry.sourceId}
                {totalChapters > 0 ? ` · ${totalChapters} ch.` : ''}
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRead(entry);
                }}
                className={`mt-1 inline-flex items-center gap-1 px-3 py-1.5 sm:px-2.5 sm:py-1 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                Open Reader
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1.5">Read Status</label>
            <div className="flex flex-wrap gap-1.5">
              {READ_STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => handleStatusChange(s)}
                  className={`px-3 py-1.5 sm:px-2.5 sm:py-1 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 ${
                    readStatus === s ? BTN_GOLD : BTN_SILVER
                  }`}
                >
                  {MANGA_STATUS_LABELS[s]}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1">
                Chapters Read
              </label>
              <input
                type="number"
                step="0.5"
                min={0}
                max={10000}
                value={currentChapter}
                onChange={(e) => setCurrentChapter(Number(e.target.value))}
                className={`w-full px-2.5 py-1.5 ${TAP_BTN} text-xs tabular-nums ${INPUT_CLS}`}
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-1 mb-1">
                <label className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7]">
                  Out of Chapters
                </label>
                <button
                  type="button"
                  onClick={() => void lookupChapterTotal(entry, readStatus === 'completed')}
                  disabled={resolvingTotal}
                  title="Look up latest chapter total across sources"
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-[#004C99] dark:text-[#7CC4FA] hover:underline disabled:opacity-50"
                >
                  <RefreshCw className={`w-2.5 h-2.5 ${resolvingTotal ? 'animate-spin' : ''}`} />
                  {resolvingTotal ? 'Checking...' : 'Check sources'}
                </button>
              </div>
              <input
                type="number"
                min={0}
                max={10000}
                value={totalChapters}
                onChange={(e) => setTotalChapters(Number(e.target.value))}
                placeholder="0 = unknown"
                className={`w-full px-2.5 py-1.5 ${TAP_BTN} text-xs tabular-nums ${INPUT_CLS}`}
              />
              {resolvedSourceLabel && (
                <p className="mt-0.5 text-[10px] text-[#1F6B2E] dark:text-emerald-400 font-bold">
                  {resolvedSourceLabel}
                </p>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1">Score (0-10)</label>
              <input
                type="number"
                min={0}
                max={10}
                value={rating}
                onChange={(e) => setRating(Number(e.target.value))}
                className={`w-full px-2.5 py-1.5 ${TAP_BTN} text-xs tabular-nums ${INPUT_CLS}`}
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1">Categories / Shelves</label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {collections.map((col) => (
                <span
                  key={col}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-xs bg-[#EEF4FA] dark:bg-[#19283B] border border-[#B8C9DA] dark:border-[#34506E] text-[#1E4770] dark:text-[#7CC4FA]"
                >
                  {col}
                  <button
                    type="button"
                    onClick={() => setCollections((prev) => prev.filter((c) => c !== col))}
                    aria-label={`Remove ${col}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={newCollection}
                onChange={(e) => setNewCollection(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCollection();
                  }
                }}
                placeholder="Add category (e.g. Weekly Jump, Favorites)..."
                className={`flex-1 px-2.5 py-1 text-xs ${INPUT_CLS}`}
              />
              <button type="button" onClick={handleAddCollection} aria-label="Add category" className={`px-3 py-1.5 sm:py-1 ${TAP_ICON_BTN} text-xs font-bold ${BTN_SILVER}`}>
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mb-1">Notes</label>
            <textarea
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Personal notes or favorite chapters..."
              className={`w-full px-2.5 py-1.5 text-xs ${INPUT_CLS}`}
            />
          </div>

          <div className="pt-2 border-t border-[#D7E1EC] dark:border-[#213347] flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                void onDelete(entry.mangaKey);
                onClose();
              }}
              className={`inline-flex items-center gap-1 px-3 py-1.5 ${TAP_BTN} text-xs font-bold text-[#991B1B] dark:text-rose-400 ${BTN_SILVER}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>

            <div className="flex items-center gap-2">
              <button type="button" onClick={onClose} className={`px-3 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_SILVER}`}>
                Cancel
              </button>
              <button type="submit" disabled={saving} className={`px-4 py-1.5 ${TAP_BTN} text-xs font-bold ${BTN_GOLD}`}>
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
