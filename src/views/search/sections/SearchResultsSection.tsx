import React from 'react';
import { Disc, ListMusic, ListPlus, Music2, Play, Plus, Search, User } from '../../../components/ui/icons';
import { Badge, Card, EmptyState, IconButton, SectionHeader, Skeleton, trackCardRow, trackRowHeight } from '../../../components/ui';
import type { CatalogItem, QueueInsertMode, SearchResults } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { formatDuration } from '../../../utils/timeFormat';
import { cn } from '../../../utils/cn';
import { AlbumCard, albumGridClass } from '../../../components/library/AlbumCard';
import { buildProviderTrackUri } from '../../../utils/providerUri';
import { catalogKindLabel, resolveSearchCopy } from '../searchCopy';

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
  const collections = results.items.filter((i) => i.kind !== 'track');

  return (
    <div className="flex flex-col gap-5">
      {tracks.length > 0 && (
        <Card variant="panel" padding="md" className="flex flex-col gap-3.5">
          <SectionHeader
            icon={<Music2 size={16} />}
            tone="pink"
            title={`${copy.songsSection} (${tracks.length})`}
          />
          <div className="flex flex-col gap-2">
            {tracks.map((track, idx) => {
              const logicalUri = buildProviderTrackUri(track.provider_id, track.id);
              const isActive = currentPlayingUri === logicalUri;
              return (
                <div
                  key={`${track.id}-${idx}`}
                  className={trackCardRow(isActive, cn('flex items-center gap-3 px-3', trackRowHeight.normal))}
                >
                  <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-black/35">
                    {track.cover_url ? (
                      <img
                        src={track.cover_url}
                        alt={track.title}
                        className="size-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <Disc size={18} className="text-fg-muted" />
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onPlayTrack(tracks, idx)}
                    className="flex min-w-0 flex-1 flex-col text-left"
                  >
                    <span className="truncate text-ui font-semibold text-fg">{track.title}</span>
                    <span className="truncate text-xs text-fg-muted">
                      {[track.subtitle, track.album].filter(Boolean).join(' · ')}
                    </span>
                  </button>

                  {track.explicit && <Badge tone="neutral" size="sm">E</Badge>}
                  {track.duration_ms ? (
                    <span className="hidden font-mono text-xs text-fg-muted tabular-nums sm:inline">
                      {formatDuration(track.duration_ms)}
                    </span>
                  ) : null}

                  <div className="flex shrink-0 items-center gap-1">
                    <IconButton
                      size="sm"
                      label={copy.playNext}
                      onClick={() => onQueueItems([track], 'play_next')}
                    >
                      <Plus />
                    </IconButton>
                    <IconButton
                      size="sm"
                      label={copy.addToQueue}
                      onClick={() => onQueueItems([track], 'append')}
                    >
                      <ListPlus />
                    </IconButton>
                    <IconButton
                      size="sm"
                      label={copy.playNow}
                      onClick={() => onPlayTrack(tracks, idx)}
                      className="text-accent-pink hover:bg-accent-pink/15"
                    >
                      <Play fill="currentColor" />
                    </IconButton>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {collections.length > 0 && (
        <Card variant="panel" padding="md" className="flex flex-col gap-3.5">
          <SectionHeader
            icon={<ListMusic size={16} />}
            tone="cyan"
            title={`${copy.collectionsSection} (${collections.length})`}
          />
          <div className={albumGridClass}>
            {collections.map((item, idx) => (
              <AlbumCard
                key={`${item.kind}-${item.id}-${idx}`}
                title={item.title}
                subtitle={
                  <>
                    <Badge tone="neutral" size="sm">{catalogKindLabel(copy, item.kind)}</Badge>
                    {item.subtitle && <span className="truncate">{item.subtitle}</span>}
                  </>
                }
                coverUrl={item.cover_url}
                fallbackIcon={item.kind === 'artist' ? <User /> : <Disc />}
                onOpen={() => onOpenCollection(item)}
                onPlay={item.kind !== 'artist' ? () => onPlaySingle(item) : undefined}
                playLabel={`${copy.playNow}: ${item.title}`}
              />
            ))}
          </div>
        </Card>
      )}
    </div>
  );
});
