import React, { useState } from 'react';
import { Disc, Search, User } from '../../../components/ui/icons';
import { Button, Card, EmptyState, Skeleton } from '../../../components/ui';
import type { CatalogItem, QueueInsertMode, SearchResults } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { AlbumCard, albumGridClass, playlistGridClass } from '../../../components/library/AlbumCard';
import { buildProviderTrackUri } from '../../../utils/providerUri';
import { resolveSearchCopy } from '../searchCopy';
import { CatalogSectionHeader } from './CatalogSectionHeader';
import { CatalogTrackRow } from './CatalogTrackRow';
import { CATALOG_KIND_STYLE } from './catalogKindStyle';

interface SearchResultsSectionProps {
  loc: Translations;
  results: SearchResults;
  isLoading: boolean;
  currentPlayingUri?: string | null;
  onPlayTrack: (tracks: CatalogItem[], index: number) => void;
  onPlaySingle: (item: CatalogItem) => void;
  onQueueItems: (items: CatalogItem[], mode: QueueInsertMode) => void;
  onOpenCollection: (item: CatalogItem) => void;
}

/** Songs shown before "Show all", so the sections below them stay in sight. */
const SONGS_PREVIEW = 6;

/** The sections below the songs, in display order. */
const COLLECTION_SECTIONS = [
  { kind: 'playlist', titleKey: 'filterPlaylists', gridClass: playlistGridClass },
  { kind: 'album', titleKey: 'filterAlbums', gridClass: albumGridClass },
  { kind: 'artist', titleKey: 'filterArtists', gridClass: albumGridClass },
] as const;

export const SearchResultsSection: React.FC<SearchResultsSectionProps> = React.memo(({
  loc,
  results,
  isLoading,
  currentPlayingUri,
  onPlayTrack,
  onPlaySingle,
  onQueueItems,
  onOpenCollection,
}) => {
  const copy = resolveSearchCopy(loc);
  // Remembers which results were expanded, so a new search starts collapsed again.
  const [expandedResults, setExpandedResults] = useState<SearchResults | null>(null);

  if (isLoading) {
    return (
      <Card variant="panel" padding="md" className="flex flex-col gap-2.5">
        {Array.from({ length: 6 }).map((_, idx) => (
          <Skeleton key={idx} className="h-14 w-full rounded-xl" />
        ))}
      </Card>
    );
  }

  if (results.items.length === 0) {
    return (
      <Card variant="panel" padding="lg">
        <EmptyState
          icon={<Search size={24} />}
          title={copy.noResultsTitle}
          description={copy.noResultsDesc}
        />
      </Card>
    );
  }

  const tracks = results.items.filter((i) => i.kind === 'track');
  const canCollapse = tracks.length > SONGS_PREVIEW && tracks.length < results.items.length;
  const showAllSongs = expandedResults === results;
  const visibleTracks = canCollapse && !showAllSongs ? tracks.slice(0, SONGS_PREVIEW) : tracks;

  return (
    <div className="flex flex-col gap-5">
      {tracks.length > 0 && (
        <Card variant="panel" padding="md" className="flex flex-col gap-3">
          <CatalogSectionHeader
            {...CATALOG_KIND_STYLE.track}
            title={copy.songsSection}
            count={tracks.length}
            actions={
              canCollapse && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={showAllSongs}
                  onClick={() => setExpandedResults(showAllSongs ? null : results)}
                >
                  {showAllSongs ? copy.showLess : fmt(copy.showAll, tracks.length)}
                </Button>
              )
            }
          />
          <ol className="flex flex-col gap-0.5">
            {visibleTracks.map((track, idx) => (
              <CatalogTrackRow
                key={`${track.id}-${idx}`}
                loc={loc}
                copy={copy}
                track={track}
                index={idx}
                isCurrent={currentPlayingUri === buildProviderTrackUri(track.provider_id, track.id)}
                // The whole list, not just the visible rows, so the queue is the same either way.
                onPlay={(index) => onPlayTrack(tracks, index)}
                onQueue={(item, mode) => onQueueItems([item], mode)}
              />
            ))}
          </ol>
        </Card>
      )}

      {COLLECTION_SECTIONS.map(({ kind, titleKey, gridClass }) => {
        const items = results.items.filter((i) => i.kind === kind);
        if (items.length === 0) return null;
        return (
          <Card key={kind} variant="panel" padding="md" className="flex flex-col gap-4">
            <CatalogSectionHeader {...CATALOG_KIND_STYLE[kind]} title={copy[titleKey]} count={items.length} />
            <div className={gridClass}>
              {items.map((item, idx) => (
                <AlbumCard
                  key={`${item.id}-${idx}`}
                  variant={kind}
                  title={item.title}
                  subtitle={item.subtitle && <span className="truncate">{item.subtitle}</span>}
                  coverUrl={item.cover_url}
                  fallbackIcon={kind === 'artist' ? <User /> : <Disc />}
                  onOpen={() => onOpenCollection(item)}
                  onPlay={kind !== 'artist' ? () => onPlaySingle(item) : undefined}
                  playLabel={`${copy.playNow}: ${item.title}`}
                />
              ))}
            </div>
          </Card>
        );
      })}
    </div>
  );
});
