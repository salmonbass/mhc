import { memo, useEffect, useState } from 'react';
import { Film } from 'lucide-react';
import { stripHtmlTags, type ConnectedAnimeRelation } from '../lib/anilist';
import { WATCH_STATUS_LABELS } from '../lib/storage';
import { BTN_SILVER, INPUT_CLS } from '../lib/ui';
import type { AniListMedia, WatchlistEntry } from '../types/anime';
import { AnimePoster } from './AnimePoster';

interface TheaterSeriesInfoProps {
  activeTitle: string;
  posterUrl: string;
  loadedMedia: AniListMedia | null;
  tracked?: WatchlistEntry;
  connectedRelations: ConnectedAnimeRelation[];
  entryMap: Map<number, WatchlistEntry>;
  onOpenRelated: (anilistId: number) => void;
  onUpdateEntry: (entry: WatchlistEntry) => Promise<void>;
}

export const TheaterSeriesInfo = memo(function TheaterSeriesInfo({
  activeTitle,
  posterUrl,
  loadedMedia,
  tracked,
  connectedRelations,
  entryMap,
  onOpenRelated,
  onUpdateEntry,
}: TheaterSeriesInfoProps) {
  const [notesDraft, setNotesDraft] = useState(tracked?.notes || '');
  const [notesSaved, setNotesSaved] = useState(false);

  useEffect(() => {
    setNotesDraft(tracked?.notes || '');
  }, [tracked?.anilistId, tracked?.notes]);

  const handleSaveNotes = async () => {
    if (!tracked) return;
    await onUpdateEntry({ ...tracked, notes: notesDraft.slice(0, 1000) });
    setNotesSaved(true);
    window.setTimeout(() => setNotesSaved(false), 1800);
  };

  return (
    <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFD] dark:bg-[#131E2C] p-4 space-y-4">
      <div className="flex items-start gap-4">
        <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
          <AnimePoster src={posterUrl} alt={activeTitle} className="w-16 h-24" />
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

      {connectedRelations.length > 0 && (
        <div className="pt-3 border-t border-[#C5D5E5] dark:border-[#2A425C] space-y-2.5">
          <div className="flex items-center gap-1.5">
            <Film className="w-3.5 h-3.5 text-[#1E4770] dark:text-[#7CC4FA]" />
            <h3 className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA]">
              Connected Seasons &amp; Movies ({connectedRelations.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {connectedRelations.slice(0, 9).map((rel) => {
              const relTitle =
                rel.node.title.english || rel.node.title.romaji || rel.node.title.native || `Anime #${rel.node.id}`;
              const relTracked = entryMap.get(rel.node.id);
              return (
                <button
                  key={rel.node.id}
                  type="button"
                  onClick={() => onOpenRelated(rel.node.id)}
                  className="bg-white dark:bg-[#0F1722] border border-[#B8C9DA] dark:border-[#2B435F] hover:border-[#4982B8] dark:hover:border-[#5D9AD4] p-2 flex items-center gap-2.5 text-left transition-colors"
                >
                  <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
                    <AnimePoster
                      src={rel.node.coverImage.large || rel.node.coverImage.extraLarge || ''}
                      alt={relTitle}
                      className="w-10 h-14"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <span className="inline-block text-[10px] font-bold uppercase tracking-wide text-[#B45309] dark:text-amber-400">
                      {rel.label}
                    </span>
                    <p className="text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] line-clamp-1">{relTitle}</p>
                    <p className="text-[11px] text-[#4C5F73] dark:text-[#93ADC7] truncate tabular-nums">
                      {rel.node.format || 'TV'}
                      {rel.node.episodes ? ` · ${rel.node.episodes} eps` : ''}
                      {relTracked ? ` · ${WATCH_STATUS_LABELS[relTracked.watchStatus]}` : ''}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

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
  );
});
