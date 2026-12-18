import React, { useEffect, useRef } from 'react';
import { ArrowLeft, Clock, Disc, Download, ListPlus, Music, Play, Shuffle, User } from '../../../components/ui/icons';
import { errorMessage, invoke } from '../../../api/ipc';
import { Badge, Button, Card, DetailHero, EmptyState, Skeleton } from '../../../components/ui';
import type { CatalogItem, CollectionDetail, QueueInsertMode } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { canSyncProvider } from '../../../hooks/useServerSync';
import { formatListenTime } from '../../../utils/timeFormat';
import { fmt } from '../../../utils/fmt';
import { catalogKindLabel, resolveSearchCopy } from '../searchCopy';
import { CollectionTrackList } from './CollectionTrackList';
import { CATALOG_KIND_STYLE } from './catalogKindStyle';
import { ServerPlaylistActions } from './ServerPlaylistActions';

interface CollectionDetailViewProps {
  loc: Translations;
  collection: CollectionDetail | null;
  isLoading: boolean;
  currentPlayingUri?: string | null;
  onBack: () => void;
  /** `wholeList` marks Play all and Shuffle, as opposed to playing one track of the list. */
  onPlayTracks: (tracks: CatalogItem[], startIndex?: number, wholeList?: boolean) => void;
  onQueueTracks: (tracks: CatalogItem[], mode: QueueInsertMode) => void;
  /** A server playlist was renamed or lost a track: load it again. */
  onPlaylistChanged?: () => void;
  onPlaylistDeleted?: () => void;
  showMessage?: (msg: string, isError?: boolean) => void;
}

export const CollectionDetailView: React.FC<CollectionDetailViewProps> = React.memo(({
  loc,
  collection,
  isLoading,
  currentPlayingUri,
  onBack,
  onPlayTracks,
  onQueueTracks,
  onPlaylistChanged,
  onPlaylistDeleted,
  showMessage,
}) => {
  const copy = resolveSearchCopy(loc);
  const rootRef = useRef<HTMLDivElement>(null);
  const collectionId = collection?.id;

  // The page keeps its scroll offset, so opening from far down the results would land mid-list.
  useEffect(() => {
    const page = rootRef.current?.closest('main');
    if (page) page.scrollTop = 0;
  }, [collectionId]);

  if (isLoading || !collection) {
    return (
      <div ref={rootRef} className="flex flex-col gap-5">
        <Card variant="panel" padding="md" className="@container">
          <div className="mb-4 flex">
            <Button size="sm" onClick={onBack}>
              <ArrowLeft className="text-accent-cyan" />
              {copy.backBtn}
            </Button>
          </div>
          <div className="flex flex-col items-start gap-5 @lg:flex-row @lg:items-center">
            <Skeleton className="size-36 shrink-0 rounded-2xl @lg:size-48" />
            <div className="flex w-full min-w-0 flex-1 flex-col gap-3">
              <Skeleton className="h-5 w-20 rounded-md" />
              <Skeleton className="h-9 w-2/3 rounded-lg" />
              <Skeleton className="h-4 w-1/3 rounded-md" />
              <Skeleton className="h-10 w-1/2 rounded-lg" />
            </div>
          </div>
        </Card>
        <Card variant="panel" padding="md" className="flex flex-col gap-2">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Skeleton key={idx} className="h-13 w-full rounded-lg" />
          ))}
        </Card>
      </div>
    );
  }

  const playable = collection.tracks.filter((t) => t.kind === 'track');
  const isArtist = collection.kind === 'artist';
  const isServerPlaylist = collection.kind === 'playlist' && canSyncProvider(collection.provider_id);
  const canDownloadYouTubeCollection =
    collection.provider_id === 'youtube' &&
    (collection.kind === 'album' || collection.kind === 'playlist');
  const changed = () => onPlaylistChanged?.();

  const handleDownloadCollection = () => {
    void invoke('ytdlp_enqueue_provider_items', {
      request: {
        provider_id: 'youtube',
        kind: collection.kind,
        external_id: collection.id,
        title: collection.title,
      },
    }).catch((e: unknown) => {
      showMessage?.(errorMessage(e), true);
    });
  };
  // A total that skips unknown lengths would be wrong, so it shows only when every track has one.
  const totalMs = playable.every((t) => t.duration_ms)
    ? playable.reduce((sum, t) => sum + (t.duration_ms ?? 0), 0)
    : 0;

  const handleShufflePlay = () => {
    if (playable.length === 0) return;
    const shuffled = [...playable];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    onPlayTracks(shuffled, 0, true);
  };

  return (
    <div ref={rootRef} className="flex flex-col gap-5 motion-safe:animate-fade-in">
      <DetailHero
        size="lg"
        backdrop
        onBack={onBack}
        backLabel={copy.backBtn}
        coverUrl={collection.cover_url}
        coverShape={isArtist ? 'round' : 'square'}
        fallbackIcon={isArtist ? <User /> : <Disc />}
        eyebrow={
          <Badge tone={CATALOG_KIND_STYLE[collection.kind].tone} className="tracking-wider uppercase">
            {catalogKindLabel(copy, collection.kind)}
          </Badge>
        }
        title={collection.title}
        subtitle={collection.subtitle}
        meta={
          <>
            <span className="flex items-center gap-1.5">
              <Music size={14} className="text-accent-cyan" />
              {fmt(copy.tracksCount, playable.length)}
            </span>
            {totalMs > 0 && (
              <>
                <span aria-hidden="true">•</span>
                <span className="flex items-center gap-1.5">
                  <Clock size={14} />
                  {formatListenTime(totalMs, {
                    hours: loc.stats.hoursUnit,
                    mins: loc.stats.minsUnit,
                    secs: loc.stats.secsUnit,
                  })}
                </span>
              </>
            )}
          </>
        }
        actions={
          <>
            {playable.length > 0 && (
              <>
                <Button variant="primary" size="lg" onClick={() => onPlayTracks(playable, 0, true)}>
                  <Play fill="currentColor" />
                  {copy.playAll}
                </Button>
                <Button variant="tinted" tone="pink" onClick={handleShufflePlay}>
                  <Shuffle />
                  {copy.shuffleAll}
                </Button>
                <Button variant="tinted" tone="cyan" onClick={() => onQueueTracks(playable, 'append')}>
                  <ListPlus />
                  {copy.addToQueue}
                </Button>
              </>
            )}
            {canDownloadYouTubeCollection && (
              <Button variant="tinted" tone="purple" onClick={handleDownloadCollection}>
                <Download />
                {loc.downloads.downloadCollection}
              </Button>
            )}
            {isServerPlaylist && (
              <ServerPlaylistActions
                loc={loc}
                playlist={collection}
                onRenamed={changed}
                onDeleted={() => onPlaylistDeleted?.()}
                showMessage={showMessage}
              />
            )}
          </>
        }
      />

      {playable.length === 0 ? (
        <Card variant="panel" padding="lg">
          <EmptyState icon={<Disc size={22} />} title={copy.emptyCollectionTitle} description={copy.emptyCollectionDesc} />
        </Card>
      ) : (
        <CollectionTrackList
          loc={loc}
          collection={collection}
          tracks={playable}
          currentPlayingUri={currentPlayingUri}
          playlist={isServerPlaylist ? { id: collection.id, onChanged: changed } : undefined}
          onPlay={(index) => onPlayTracks(playable, index)}
          onQueue={(track, mode) => onQueueTracks([track], mode)}
        />
      )}
    </div>
  );
});
