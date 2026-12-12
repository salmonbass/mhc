import { useEffect, useState, type ReactNode } from 'react';
import { BTN_SILVER, INPUT_CLS } from '../../lib/ui';
import { AnimePoster } from '../AnimePoster';

export interface SeriesRelationCardItem {
  key: string;
  id: number;
  title: string;
  posterUrl: string;
  label: string;
  metaText: string;
  onClick: () => void;
}

type MetaEntry = string | number | { value: string | number; highlight?: boolean } | null | undefined;

export function SeriesHeaderSummary({
  posterUrl,
  title,
  metaItems,
  genres,
  synopsis,
}: {
  posterUrl: string;
  title: string;
  metaItems: MetaEntry[];
  genres: string[];
  synopsis: string;
}) {
  const cleanMeta = metaItems.filter((item): item is string | number | { value: string | number; highlight?: boolean } =>
    item !== null && item !== undefined && item !== ''
  );
  return (
    <div className="flex items-start gap-4">
      <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
        <AnimePoster src={posterUrl} alt={title} className="w-16 h-24" />
      </div>
      <div className="min-w-0 space-y-1.5">
        <h2 className="text-base font-bold text-[#004C99] dark:text-[#7CC4FA]">{title}</h2>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#4C5F73] dark:text-[#93ADC7]">
          {cleanMeta.map((item, idx) => {
            const isObj = typeof item === 'object';
            const val = isObj ? item.value : item;
            const cls = isObj && item.highlight
              ? 'tabular-nums font-bold text-[#B45309] dark:text-amber-400'
              : typeof val === 'number'
                ? 'tabular-nums'
                : undefined;
            return (
              <span key={idx} className="contents">
                {idx > 0 && <span aria-hidden="true">·</span>}
                <span className={cls}>{val}</span>
              </span>
            );
          })}
        </div>
        {genres.length > 0 && (
          <p className="text-[11px] text-[#5D738A] dark:text-[#7A96B3]">{genres.slice(0, 6).join(' · ')}</p>
        )}
        {synopsis && (
          <p className="text-xs text-[#24374A] dark:text-[#C7DAEE] line-clamp-3 leading-relaxed pt-1">{synopsis}</p>
        )}
      </div>
    </div>
  );
}

export function ConnectedRelationsGrid({
  icon,
  heading,
  items,
}: {
  icon: ReactNode;
  heading: string;
  items: SeriesRelationCardItem[];
}) {
  if (items.length === 0) return null;
  return (
    <div className="pt-3 border-t border-[#C5D5E5] dark:border-[#2A425C] space-y-2.5">
      <div className="flex items-center gap-1.5">
        {icon}
        <h3 className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA]">{heading}</h3>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {items.slice(0, 9).map((rel) => (
          <button
            key={rel.key}
            type="button"
            onClick={rel.onClick}
            className="bg-white dark:bg-[#0F1722] border border-[#B8C9DA] dark:border-[#2B435F] hover:border-[#4982B8] dark:hover:border-[#5D9AD4] p-2 flex items-center gap-2.5 text-left transition-colors"
          >
            <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
              <AnimePoster src={rel.posterUrl} alt={rel.title} className="w-10 h-14" />
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <span className="inline-block text-[10px] font-bold uppercase tracking-wide text-[#B45309] dark:text-amber-400">
                {rel.label}
              </span>
              <p className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] line-clamp-1">{rel.title}</p>
              <p className="text-[11px] text-[#4C5F73] dark:text-[#93ADC7] truncate tabular-nums">{rel.metaText}</p>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function SeriesNotesBar({
  entryKey,
  rating,
  notes,
  ratingAriaLabel,
  notesAriaLabel,
  notesPlaceholder,
  onSaveRating,
  onSaveNotes,
}: {
  entryKey: string | number;
  rating: number;
  notes: string;
  ratingAriaLabel: string;
  notesAriaLabel: string;
  notesPlaceholder: string;
  onSaveRating: (nextRating: number) => Promise<unknown>;
  onSaveNotes: (nextNotes: string) => Promise<unknown>;
}) {
  const [notesDraft, setNotesDraft] = useState(notes);
  const [notesSaved, setNotesSaved] = useState(false);

  useEffect(() => {
    setNotesDraft(notes);
  }, [entryKey, notes]);

  const handleSave = async () => {
    await onSaveNotes(notesDraft.slice(0, 1000));
    setNotesSaved(true);
    window.setTimeout(() => setNotesSaved(false), 1800);
  };

  return (
    <div className="pt-3 border-t border-[#C5D5E5] dark:border-[#2A425C] flex flex-col sm:flex-row sm:items-center gap-3">
      <div className="flex items-center gap-2 shrink-0">
        <span className="text-xs font-bold text-[#355A82] dark:text-[#93ADC7]">Score:</span>
        <select
          value={rating}
          onChange={(e) => void onSaveRating(Number(e.target.value))}
          aria-label={ratingAriaLabel}
          className={`px-2.5 py-1 text-xs font-bold tabular-nums text-[#B45309] dark:text-amber-400 ${INPUT_CLS}`}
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
          placeholder={notesPlaceholder}
          aria-label={notesAriaLabel}
          className={`flex-1 px-2.5 py-1 text-xs ${INPUT_CLS}`}
        />
        <button
          type="button"
          onClick={() => void handleSave()}
          className={`px-3 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
        >
          {notesSaved ? 'Saved' : 'Save Notes'}
        </button>
      </div>
    </div>
  );
}
