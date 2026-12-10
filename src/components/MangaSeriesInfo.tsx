import { memo, useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { stripHtmlTags } from '../lib/anilist';
import { type ConnectedMangaRelation, getMangaFormatLabel } from '../lib/mangaApi';
import { MANGA_STATUS_LABELS } from '../lib/mangaStorage';
import { BTN_SILVER, INPUT_CLS } from '../lib/ui';
import type {
  AniListMangaMedia,
  MangaEntry,
  MangaSearchResult,
  MangaSeriesDetail,
} from '../types/manga';
import { AnimePoster } from './AnimePoster';

interface MangaSeriesInfoProps {
  activeTitle: string;
  posterUrl: string;
  loadedMedia: AniListMangaMedia | null;
  seriesDetail: MangaSeriesDetail | null;
  tracked?: MangaEntry;
  sourceMatches: MangaSearchResult[];
  activeSourceMangaId?: string;
  connectedRelations: ConnectedMangaRelation[];
  mangaByAnilistMap: Map<number, MangaEntry>;
  onSelectSourceMatch: (match: MangaSearchResult) => void;
  onOpenRelated: (anilistId: number, type: 'MANGA' | 'ANIME') => void;
  onUpdateEntry: (entry: MangaEntry) => Promise<unknown>;
}

export const MangaSeriesInfo = memo(function MangaSeriesInfo({
  activeTitle,
  posterUrl,
  loadedMedia,
  seriesDetail,
  tracked,
  sourceMatches,
  activeSourceMangaId,
  connectedRelations,
  mangaByAnilistMap,
  onSelectSourceMatch,
  onOpenRelated,
  onUpdateEntry,
}: MangaSeriesInfoProps) {
  const [notesDraft, setNotesDraft] = useState(tracked?.notes || '');
  const [notesSaved, setNotesSaved] = useState(false);

  useEffect(() => {
    setNotesDraft(tracked?.notes || '');
  }, [tracked?.mangaKey, tracked?.notes]);

  const handleSaveNotes = async () => {
    if (!tracked) return;
    await onUpdateEntry({ ...tracked, notes: notesDraft.slice(0, 1000) });
    setNotesSaved(true);
    window.setTimeout(() => setNotesSaved(false), 1800);
  };

  const formatLabel = loadedMedia ? getMangaFormatLabel(loadedMedia) : tracked?.format || 'Manga';
  const genres = loadedMedia?.genres?.length
    ? loadedMedia.genres
    : seriesDetail?.genres?.length
      ? seriesDetail.genres
      : tracked?.genres || [];
  const synopsis = stripHtmlTags(loadedMedia?.description || seriesDetail?.description || '');
  const authorName = seriesDetail?.author || loadedMedia?.staff?.nodes?.[0]?.name?.full;

  return (
    <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFD] dark:bg-[#131E2C] p-4 space-y-4">
      <div className="flex items-start gap-4">
        <div className="p-0.5 bg-white dark:bg-[#090E14] border border-[#8FA8C2] dark:border-[#34506E] shrink-0">
          <AnimePoster src={posterUrl} alt={activeTitle} className="w-16 h-24" />
        </div>
        <div className="min-w-0 space-y-1.5">
          <h2 className="text-base font-bold text-[#004C99] dark:text-[#7CC4FA]">{activeTitle}</h2>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#4C5F73] dark:text-[#93ADC7]">
            <span>{formatLabel}</span>
            {loadedMedia?.startDate?.year && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{loadedMedia.startDate.year}</span>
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
            {authorName && (
              <>
                <span aria-hidden="true">·</span>
                <span>{authorName}</span>
              </>
            )}
          </div>
          {genres.length > 0 && (
            <p className="text-[11px] text-[#5D738A] dark:text-[#7A96B3]">{genres.slice(0, 6).join(' · ')}</p>
          )}
          {synopsis && (
            <p className="text-xs text-[#24374A] dark:text-[#C7DAEE] line-clamp-3 leading-relaxed pt-1">{synopsis}</p>
          )}
        </div>
      </div>

      {sourceMatches.length > 1 && (
        <div className="pt-3 border-t border-[#C5D5E5] dark:border-[#2A425C] flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-[#355A82] dark:text-[#93ADC7] font-bold mr-1">Matched Source Titles:</span>
          {sourceMatches.slice(0, 6).map((match) => (
            <button
              key={`${match.sourceId}:${match.sourceMangaId}`}
              type="button"
              onClick={() => onSelectSourceMatch(match)}
              className={`px-2 py-0.5 border rounded-xs truncate max-w-[200px] ${
                match.sourceMangaId === activeSourceMangaId
                  ? 'bg-[#FFE27D] text-[#2F1D00] border-[#B5720C] font-bold'
                  : 'bg-white dark:bg-[#0F1722] border-[#B8C9DA] dark:border-[#2E4866] text-[#004C99] dark:text-[#7CC4FA] hover:border-[#4982B8]'
              }`}
            >
              {match.title}
            </button>
          ))}
        </div>
      )}

      {connectedRelations.length > 0 && (
        <div className="pt-3 border-t border-[#C5D5E5] dark:border-[#2A425C] space-y-2.5">
          <div className="flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-[#1E4770] dark:text-[#7CC4FA]" />
            <h3 className="text-xs font-bold text-[#1E4770] dark:text-[#7CC4FA]">
              Connected Works &amp; Adaptations ({connectedRelations.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {connectedRelations.slice(0, 9).map((rel) => {
              const relTitle =
                rel.node.title.english || rel.node.title.romaji || rel.node.title.native || `#${rel.node.id}`;
              const relTracked = rel.node.type === 'MANGA' ? mangaByAnilistMap.get(rel.node.id) : undefined;
              return (
                <button
                  key={`${rel.node.type}:${rel.node.id}`}
                  type="button"
                  onClick={() => onOpenRelated(rel.node.id, rel.node.type)}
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
                      {rel.node.format || rel.node.type}
                      {rel.node.chapters ? ` · ${rel.node.chapters} ch` : ''}
                      {rel.node.episodes ? ` · ${rel.node.episodes} eps` : ''}
                      {relTracked ? ` · ${MANGA_STATUS_LABELS[relTracked.readStatus]}` : ''}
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
              aria-label="Personal manga rating"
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
              placeholder="Add chapter notes or bookmark..."
              aria-label="Personal manga reading notes"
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
