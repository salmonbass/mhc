import { memo } from 'react';
import { BookOpen } from 'lucide-react';
import { stripHtmlTags } from '../lib/anilist';
import { type ConnectedMangaRelation, getMangaFormatLabel } from '../lib/mangaApi';
import { MANGA_STATUS_LABELS } from '../lib/mangaStorage';
import type {
  AniListMangaMedia,
  MangaEntry,
  MangaSearchResult,
  MangaSeriesDetail,
} from '../types/manga';
import { ConnectedRelationsGrid, SeriesHeaderSummary, SeriesNotesBar } from './shared/SeriesInfoShared';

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
  const genres = loadedMedia?.genres?.length
    ? loadedMedia.genres
    : seriesDetail?.genres?.length
      ? seriesDetail.genres
      : tracked?.genres || [];
  const scoreText = loadedMedia?.averageScore ? `${loadedMedia.averageScore}%` : undefined;
  const metaItems = [
    loadedMedia ? getMangaFormatLabel(loadedMedia) : tracked?.format || 'Manga',
    loadedMedia?.startDate?.year,
    scoreText ? { value: scoreText, highlight: true } : undefined,
    seriesDetail?.author || loadedMedia?.staff?.nodes?.[0]?.name?.full,
  ];

  return (
    <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFD] dark:bg-[#131E2C] p-4 space-y-4">
      <SeriesHeaderSummary
        posterUrl={posterUrl}
        title={activeTitle}
        metaItems={metaItems}
        genres={genres}
        synopsis={stripHtmlTags(loadedMedia?.description || seriesDetail?.description || '')}
      />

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

      <ConnectedRelationsGrid
        icon={<BookOpen className="w-3.5 h-3.5 text-[#1E4770] dark:text-[#7CC4FA]" />}
        heading={`Connected Works & Adaptations (${connectedRelations.length})`}
        items={connectedRelations.map((rel) => {
          const relTracked = rel.node.type === 'MANGA' ? mangaByAnilistMap.get(rel.node.id) : undefined;
          return {
            key: `${rel.node.type}:${rel.node.id}`,
            id: rel.node.id,
            title: rel.node.title.english || rel.node.title.romaji || rel.node.title.native || `#${rel.node.id}`,
            posterUrl: rel.node.coverImage.large || rel.node.coverImage.extraLarge || '',
            label: rel.label,
            metaText: `${rel.node.format || rel.node.type}${rel.node.chapters ? ` · ${rel.node.chapters} ch` : ''}${rel.node.episodes ? ` · ${rel.node.episodes} eps` : ''}${relTracked ? ` · ${MANGA_STATUS_LABELS[relTracked.readStatus]}` : ''}`,
            onClick: () => onOpenRelated(rel.node.id, rel.node.type),
          };
        })}
      />

      {tracked && (
        <SeriesNotesBar
          entryKey={tracked.mangaKey}
          rating={tracked.rating}
          notes={tracked.notes || ''}
          ratingAriaLabel="Personal manga rating"
          notesAriaLabel="Personal manga reading notes"
          notesPlaceholder="Add chapter notes or bookmark..."
          onSaveRating={(rating) => onUpdateEntry({ ...tracked, rating })}
          onSaveNotes={(notes) => onUpdateEntry({ ...tracked, notes })}
        />
      )}
    </section>
  );
});
