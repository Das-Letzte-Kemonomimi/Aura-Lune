import React from 'react';
import { ArrowLeft, Disc, ListPlus, Play, Plus, Shuffle } from '../../../components/ui/icons';
import { Badge, Button, Card, EmptyState, IconButton, Skeleton } from '../../../components/ui';
import type { CatalogItem, CollectionDetail, QueueInsertMode } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { formatDuration } from '../../../utils/timeFormat';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import { buildProviderTrackUri } from '../../../utils/providerUri';
import { resolveSearchCopy } from '../searchCopy';

interface CollectionDetailViewProps {
  loc: Translations;
  collection: CollectionDetail | null;
  isLoading: boolean;
  currentPlayingUri?: string | null;
  onBack: () => void;
  onPlayTracks: (tracks: CatalogItem[], startIndex?: number) => void;
  onQueueTracks: (tracks: CatalogItem[], mode: QueueInsertMode) => void;
}

export const CollectionDetailView: React.FC<CollectionDetailViewProps> = React.memo(({
  loc,
  collection,
  isLoading,
  currentPlayingUri,
  onBack,
  onPlayTracks,
  onQueueTracks,
}) => {
  const copy = resolveSearchCopy(loc);

  if (isLoading || !collection) {
    return (
      <Card variant="panel" padding="md" className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <Button variant="tinted" tone="cyan" onClick={onBack}>
            <ArrowLeft size={15} />
            {copy.backBtn}
          </Button>
        </div>
        <div className="flex items-center gap-4">
          <Skeleton className="size-28 shrink-0 rounded-2xl" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-6 w-56 rounded-lg" />
            <Skeleton className="h-4 w-36 rounded-md" />
          </div>
        </div>
        {Array.from({ length: 6 }).map((_, idx) => (
          <Skeleton key={idx} className="h-12 w-full rounded-xl" />
        ))}
      </Card>
    );
  }

  const playable = collection.tracks.filter((t) => t.kind === 'track');

  const handleShufflePlay = () => {
    if (playable.length === 0) return;
    const shuffled = [...playable];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    onPlayTracks(shuffled, 0);
  };

  return (
    <div className="flex flex-col gap-4 motion-safe:animate-fade-in">
      <Card variant="panel" padding="md" className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <Button variant="tinted" tone="cyan" onClick={onBack}>
            <ArrowLeft size={15} />
            {copy.backBtn}
          </Button>
          <Badge tone="purple">{collection.kind}</Badge>
        </div>

        <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
          <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-line bg-black/35">
            {collection.cover_url ? (
              <img
                src={collection.cover_url}
                alt={collection.title}
                className="size-full object-cover"
              />
            ) : (
              <Disc size={34} className="text-fg-muted" />
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <h2 className="truncate text-2xl font-bold text-fg">{collection.title}</h2>
            {collection.subtitle && (
              <p className="truncate text-sm text-fg-secondary">{collection.subtitle}</p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="neutral">{fmt(copy.tracksCount, playable.length)}</Badge>
            </div>
            {playable.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-2">
                <Button variant="primary" onClick={() => onPlayTracks(playable, 0)}>
                  <Play size={15} fill="currentColor" />
                  {copy.playAll}
                </Button>
                <Button variant="tinted" tone="pink" onClick={handleShufflePlay}>
                  <Shuffle size={15} />
                  {copy.shuffleAll}
                </Button>
                <Button
                  variant="tinted"
                  tone="cyan"
                  onClick={() => onQueueTracks(playable, 'append')}
                >
                  <ListPlus size={15} />
                  {copy.addToQueue}
                </Button>
              </div>
            )}
          </div>
        </div>
      </Card>

      {playable.length === 0 ? (
        <Card variant="panel" padding="lg">
          <EmptyState
            icon={<Disc size={22} />}
            title={copy.noResultsTitle}
            description={copy.noResultsDesc}
          />
        </Card>
      ) : (
        <Card variant="panel" padding="md" className="flex flex-col gap-2">
          {playable.map((track, idx) => {
            const logicalUri = buildProviderTrackUri(track.provider_id, track.id);
            const isActive = currentPlayingUri === logicalUri;
            return (
              <div
                key={`${track.id}-${idx}`}
                className={cn(
                  'group flex items-center gap-3 rounded-xl border bg-card px-3 py-2 transition-colors',
                  isActive
                    ? 'border-accent-pink/60 bg-accent-pink/15'
                    : 'border-line hover:border-accent-purple/50 hover:bg-surface-hover',
                )}
              >
                <span className="w-6 shrink-0 text-center font-mono text-xs text-fg-muted tabular-nums">
                  {idx + 1}
                </span>

                <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-black/35">
                  {track.cover_url ? (
                    <img
                      src={track.cover_url}
                      alt={track.title}
                      className="size-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <Disc size={16} className="text-fg-muted" />
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onPlayTracks(playable, idx)}
                  className="flex min-w-0 flex-1 flex-col text-left"
                >
                  <span className="truncate text-ui font-semibold text-fg">{track.title}</span>
                  <span className="truncate text-xs text-fg-muted">
                    {track.subtitle || track.album || ''}
                  </span>
                </button>

                {track.duration_ms ? (
                  <span className="hidden font-mono text-xs text-fg-muted tabular-nums sm:inline">
                    {formatDuration(track.duration_ms)}
                  </span>
                ) : null}

                <div className="flex shrink-0 items-center gap-1">
                  <IconButton
                    size="sm"
                    label={copy.playNext}
                    onClick={() => onQueueTracks([track], 'play_next')}
                  >
                    <Plus size={15} />
                  </IconButton>
                  <IconButton
                    size="sm"
                    label={copy.addToQueue}
                    onClick={() => onQueueTracks([track], 'append')}
                  >
                    <ListPlus size={15} />
                  </IconButton>
                  <IconButton
                    size="sm"
                    label={copy.playNow}
                    onClick={() => onPlayTracks(playable, idx)}
                    className="text-accent-pink hover:bg-accent-pink/15"
                  >
                    <Play size={15} fill="currentColor" />
                  </IconButton>
                </div>
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
});
