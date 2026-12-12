import { memo } from 'react';
import { Film } from 'lucide-react';
import { stripHtmlTags, type ConnectedAnimeRelation } from '../lib/anilist';
import { WATCH_STATUS_LABELS } from '../lib/storage';
import type { AniListMedia, WatchlistEntry } from '../types/anime';
import { ConnectedRelationsGrid, SeriesHeaderSummary, SeriesNotesBar } from './shared/SeriesInfoShared';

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
  const scoreText = loadedMedia?.averageScore ? `${loadedMedia.averageScore}%` : undefined;
  return (
    <section className="border border-[#9AB0C6] dark:border-[#2E4866] bg-[#F7FAFD] dark:bg-[#131E2C] p-4 space-y-4">
      <SeriesHeaderSummary
        posterUrl={posterUrl}
        title={activeTitle}
        metaItems={[
          loadedMedia?.format || tracked?.format || 'TV',
          loadedMedia?.seasonYear,
          scoreText ? { value: scoreText, highlight: true } : undefined,
          loadedMedia?.studios?.nodes?.[0]?.name,
        ]}
        genres={loadedMedia?.genres || tracked?.genres || []}
        synopsis={loadedMedia?.description ? stripHtmlTags(loadedMedia.description) : ''}
      />

      <ConnectedRelationsGrid
        icon={<Film className="w-3.5 h-3.5 text-[#1E4770] dark:text-[#7CC4FA]" />}
        heading={`Connected Seasons & Movies (${connectedRelations.length})`}
        items={connectedRelations.map((rel) => {
          const relTracked = entryMap.get(rel.node.id);
          return {
            key: String(rel.node.id),
            id: rel.node.id,
            title: rel.node.title.english || rel.node.title.romaji || rel.node.title.native || `Anime #${rel.node.id}`,
            posterUrl: rel.node.coverImage.large || rel.node.coverImage.extraLarge || '',
            label: rel.label,
            metaText: `${rel.node.format || 'TV'}${rel.node.episodes ? ` · ${rel.node.episodes} eps` : ''}${relTracked ? ` · ${WATCH_STATUS_LABELS[relTracked.watchStatus]}` : ''}`,
            onClick: () => onOpenRelated(rel.node.id),
          };
        })}
      />

      {tracked && (
        <SeriesNotesBar
          entryKey={tracked.anilistId}
          rating={tracked.rating}
          notes={tracked.notes || ''}
          ratingAriaLabel="Personal rating"
          notesAriaLabel="Personal episode notes"
          notesPlaceholder="Add episode notes or timestamp..."
          onSaveRating={(rating) => onUpdateEntry({ ...tracked, rating })}
          onSaveNotes={(notes) => onUpdateEntry({ ...tracked, notes })}
        />
      )}
    </section>
  );
});
