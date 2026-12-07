import React from 'react';
import { Disc, ListMusic, ListPlus, Music2, Play, Plus, Search, User } from '../../../components/ui/icons';
import { Badge, Card, EmptyState, IconButton, SectionHeader, Skeleton } from '../../../components/ui';
import type { CatalogItem, QueueInsertMode, SearchResults } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { formatDuration } from '../../../utils/timeFormat';
import { cn } from '../../../utils/cn';
import { buildProviderTrackUri } from '../../../utils/providerUri';
import { resolveSearchCopy } from '../searchCopy';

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
                  className={cn(
                    'flex items-center gap-3 rounded-xl border bg-card px-3 py-2 transition-colors',
                    isActive
                      ? 'border-accent-pink/60 bg-accent-pink/15'
                      : 'border-line hover:border-accent-purple/50 hover:bg-surface-hover',
                  )}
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
                      <Plus size={15} />
                    </IconButton>
                    <IconButton
                      size="sm"
                      label={copy.addToQueue}
                      onClick={() => onQueueItems([track], 'append')}
                    >
                      <ListPlus size={15} />
                    </IconButton>
                    <IconButton
                      size="sm"
                      label={copy.playNow}
                      onClick={() => onPlayTrack(tracks, idx)}
                      className="text-accent-pink hover:bg-accent-pink/15"
                    >
                      <Play size={15} fill="currentColor" />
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
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
            {collections.map((item, idx) => (
              <div
                key={`${item.kind}-${item.id}-${idx}`}
                className="group flex flex-col gap-2 rounded-2xl border border-line bg-card p-2.5 transition-colors hover:border-accent-cyan/55 hover:bg-surface-hover"
              >
                <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-line bg-black/40">
                  <button
                    type="button"
                    onClick={() => onOpenCollection(item)}
                    className="flex size-full items-center justify-center"
                    aria-label={item.title}
                  >
                    {item.cover_url ? (
                      <img
                        src={item.cover_url}
                        alt={item.title}
                        className="size-full object-cover"
                        loading="lazy"
                      />
                    ) : item.kind === 'artist' ? (
                      <User size={28} className="text-fg-muted" />
                    ) : (
                      <Disc size={28} className="text-fg-muted" />
                    )}
                  </button>
                  {item.kind !== 'artist' && (
                    <button
                      type="button"
                      onClick={() => onPlaySingle(item)}
                      aria-label={`${copy.playNow}: ${item.title}`}
                      className="absolute right-2 bottom-2 flex size-8 items-center justify-center rounded-full bg-accent-cyan text-on-accent opacity-0 shadow-halo-sm shadow-accent-cyan/40 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Play size={14} fill="currentColor" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onOpenCollection(item)}
                  className="flex min-w-0 flex-col text-left"
                >
                  <span className="truncate text-ui font-semibold text-fg">{item.title}</span>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <Badge tone="neutral" size="sm">{item.kind}</Badge>
                    {item.subtitle && (
                      <span className="truncate text-xs text-fg-muted">{item.subtitle}</span>
                    )}
                  </div>
                </button>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
});
