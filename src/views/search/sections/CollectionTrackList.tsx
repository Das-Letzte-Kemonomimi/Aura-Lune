import React from 'react';
import { Clock } from '../../../components/ui/icons';
import { Card } from '../../../components/ui';
import type { CatalogItem, CollectionDetail, QueueInsertMode } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { buildProviderTrackUri } from '../../../utils/providerUri';
import { resolveSearchCopy } from '../searchCopy';
import { CatalogSectionHeader } from './CatalogSectionHeader';
import { CatalogTrackRow } from './CatalogTrackRow';
import type { DownloadTarget } from './DownloadButton';
import type { OpenServerPlaylist } from './ServerTrackMenu';
import { CATALOG_KIND_STYLE } from './catalogKindStyle';
import { catalogRowColumns } from './catalogRowColumns';

interface CollectionTrackListProps {
  loc: Translations;
  collection: CollectionDetail;
  tracks: CatalogItem[];
  /** The addresses of the playing song, see `usePlayingCatalogUris`. */
  playingUris?: readonly string[];
  startingItemId?: string | null;
  playlist?: OpenServerPlaylist;
  onPlay: (index: number) => void;
  onQueue: (track: CatalogItem, mode: QueueInsertMode) => void;
  onDownload?: (target: DownloadTarget) => void;
}

/** The tracks of an album, playlist or artist page, under column headings. */
export const CollectionTrackList: React.FC<CollectionTrackListProps> = ({
  loc,
  collection,
  tracks,
  playingUris,
  startingItemId,
  playlist,
  onPlay,
  onQueue,
  onDownload,
}) => {
  const copy = resolveSearchCopy(loc);
  // On an album page the artwork and the album name would repeat on every row.
  const isAlbum = collection.kind === 'album';
  const showAlbum = !isAlbum && tracks.some((t) => t.album && t.album !== collection.title);

  return (
    <Card variant="panel" padding="md" className="@container flex flex-col gap-3">
      <CatalogSectionHeader {...CATALOG_KIND_STYLE.track} title={copy.songsSection} count={tracks.length} />

      <div>
        <div aria-hidden="true" className={cn(catalogRowColumns(showAlbum), 'label-caps border-b border-line pb-2')}>
          <span className="text-center">#</span>
          <span>{loc.library.sortTitle}</span>
          {showAlbum && <span className="hidden @2xl:block">{loc.library.sortAlbum}</span>}
          <Clock size={14} className="justify-self-end" />
        </div>

        <ol className="flex flex-col gap-0.5 pt-1.5">
          {tracks.map((track, idx) => (
            <CatalogTrackRow
              key={`${track.id}-${idx}`}
              loc={loc}
              copy={copy}
              playlist={playlist}
              track={track}
              index={idx}
              isCurrent={playingUris?.includes(buildProviderTrackUri(track.provider_id, track.id)) ?? false}
              isStarting={startingItemId === track.id}
              showCover={!isAlbum}
              album={showAlbum ? 'column' : 'hidden'}
              onPlay={onPlay}
              onQueue={onQueue}
              onDownload={onDownload}
            />
          ))}
        </ol>
      </div>
    </Card>
  );
};
