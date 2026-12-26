import React from 'react';
import { Disc, Search, Sparkles, User } from '../../../components/ui/icons';
import { Button, Card, EmptyState, Skeleton } from '../../../components/ui';
import type { SearchFilterKind } from '../../../hooks/useSearchIntegrations';
import type { CatalogItem, CatalogItemKind, QueueInsertMode, SearchResults } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { AlbumCard, albumGridClass, playlistGridClass } from '../../../components/library/AlbumCard';
import { buildProviderTrackUri } from '../../../utils/providerUri';
import { resolveSearchCopy } from '../searchCopy';
import { CatalogCarousel } from './CatalogCarousel';
import { CatalogSectionHeader } from './CatalogSectionHeader';
import { CatalogTrackRow } from './CatalogTrackRow';
import { LoadMoreFooter } from './LoadMoreFooter';
import type { DownloadTarget } from './DownloadButton';
import { CATALOG_KIND_STYLE } from './catalogKindStyle';
import { TopResultCard } from './TopResultCard';

interface SearchResultsSectionProps {
  loc: Translations;
  results: SearchResults;
  /** "All" shows a preview of every kind; a kind shows everything found of it. */
  filterKind: SearchFilterKind;
  isLoading: boolean;
  /** A further page is on its way. */
  isLoadingMore: boolean;
  loadMoreFailed: boolean;
  onLoadMore: () => void;
  /** The addresses of the playing song, see `usePlayingCatalogUris`. */
  playingUris?: readonly string[];
  /** Id of the item whose playback is being prepared. */
  startingItemId?: string | null;
  onPlayTrack: (tracks: CatalogItem[], index: number) => void;
  onPlaySingle: (item: CatalogItem) => void;
  onQueueItems: (items: CatalogItem[], mode: QueueInsertMode) => void;
  onOpenCollection: (item: CatalogItem) => void;
  onDownload?: (target: DownloadTarget) => void;
  /** Asks for everything of one kind (switches the filter). */
  onShowAll: (kind: CatalogItemKind) => void;
}

/** Songs shown beside the top result, so the sections below them stay in sight. */
const SONGS_PREVIEW = 5;

/** The sections below the songs, in display order. */
const COLLECTION_SECTIONS = [
  { kind: 'playlist', titleKey: 'filterPlaylists', gridClass: playlistGridClass },
  { kind: 'album', titleKey: 'filterAlbums', gridClass: albumGridClass },
  { kind: 'artist', titleKey: 'filterArtists', gridClass: albumGridClass },
] as const;

const OVERVIEW_GRID = 'grid gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]';

/** Stands in for the overview while a search runs: top result, songs, one shelf. */
function ResultsSkeleton() {
  return (
    <Card variant="panel" padding="md" aria-busy="true" className="@container flex flex-col gap-7">
      <div className={OVERVIEW_GRID}>
        <Skeleton className="h-48 w-full rounded-xl" />
        <div className="flex flex-col gap-2">
          {Array.from({ length: SONGS_PREVIEW }).map((_, idx) => (
            <Skeleton key={idx} className="h-11 w-full rounded-lg" />
          ))}
        </div>
      </div>
      <div className="flex gap-3 overflow-hidden">
        {Array.from({ length: 6 }).map((_, idx) => (
          <Skeleton key={idx} className="aspect-square w-40 shrink-0 rounded-xl" />
        ))}
      </div>
    </Card>
  );
}

export const SearchResultsSection: React.FC<SearchResultsSectionProps> = React.memo(({
  loc,
  results,
  filterKind,
  isLoading,
  isLoadingMore,
  loadMoreFailed,
  onLoadMore,
  playingUris,
  startingItemId,
  onPlayTrack,
  onPlaySingle,
  onQueueItems,
  onOpenCollection,
  onDownload,
  onShowAll,
}) => {
  const copy = resolveSearchCopy(loc);

  if (isLoading) return <ResultsSkeleton />;

  const isPreview = filterKind === 'all';
  // Only one kind has further pages; the overview leads there with "show all".
  const moreCursor = isPreview ? null : results.next_cursor;
  // A count is of what is loaded, not of what there is.
  const countLabel = (count: number) => (moreCursor ? `${count}+` : count);

  if (results.items.length === 0 && !moreCursor) {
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
  // A top result needs something beside the songs to stand out from; a plain song list has none.
  const topResult = isPreview && tracks.length > 0 && tracks.length < results.items.length ? results.items[0] : null;
  const visibleTracks = topResult ? tracks.slice(0, SONGS_PREVIEW) : tracks;
  const showAllButton = (kind: CatalogItemKind) =>
    isPreview && (
      <Button variant="ghost" size="sm" onClick={() => onShowAll(kind)}>
        {copy.showAll}
      </Button>
    );

  const songs = tracks.length > 0 && (
    <section className="flex min-w-0 flex-col gap-3">
      <CatalogSectionHeader
        {...CATALOG_KIND_STYLE.track}
        title={copy.songsSection}
        count={isPreview ? undefined : countLabel(tracks.length)}
        actions={showAllButton('track')}
      />
      <ol className="flex flex-col gap-0.5">
        {visibleTracks.map((track, idx) => (
          <CatalogTrackRow
            key={`${track.id}-${idx}`}
            loc={loc}
            copy={copy}
            track={track}
            index={idx}
            isCurrent={playingUris?.includes(buildProviderTrackUri(track.provider_id, track.id)) ?? false}
            isStarting={startingItemId === track.id}
            // The whole list, not just the visible rows, so the queue is the same either way.
            onPlay={(index) => onPlayTrack(tracks, index)}
            onQueue={(item, mode) => onQueueItems([item], mode)}
            onDownload={onDownload}
          />
        ))}
      </ol>
    </section>
  );

  return (
    <Card variant="panel" padding="md" className="@container flex flex-col gap-7">
      {topResult ? (
        <div className={OVERVIEW_GRID}>
          <section className="flex min-w-0 flex-col gap-3">
            <CatalogSectionHeader icon={<Sparkles size={18} />} title={copy.topResultTitle} />
            <TopResultCard
              copy={copy}
              item={topResult}
              onPlay={(item) =>
                item.kind === 'track' ? onPlayTrack(tracks, Math.max(0, tracks.indexOf(item))) : onPlaySingle(item)
              }
              onOpen={onOpenCollection}
            />
          </section>
          {songs}
        </div>
      ) : (
        songs
      )}

      {COLLECTION_SECTIONS.map(({ kind, titleKey, gridClass }) => {
        const items = results.items.filter((i) => i.kind === kind);
        if (items.length === 0) return null;
        if (isPreview) {
          return (
            <CatalogCarousel
              key={kind}
              loc={loc}
              title={copy[titleKey]}
              items={items}
              framed={false}
              actions={showAllButton(kind)}
              onPlayItem={onPlaySingle}
              onOpenCollection={onOpenCollection}
            />
          );
        }
        return (
          <section key={kind} className="flex min-w-0 flex-col gap-4">
            <CatalogSectionHeader {...CATALOG_KIND_STYLE[kind]} title={copy[titleKey]} count={countLabel(items.length)} />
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
          </section>
        );
      })}

      {moreCursor && (
        <LoadMoreFooter
          loc={loc}
          cursor={moreCursor}
          isLoading={isLoadingMore}
          failed={loadMoreFailed}
          onLoadMore={onLoadMore}
        />
      )}
    </Card>
  );
});
