import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search } from '../../../components/ui/icons';
import { invoke } from '../../../api/ipc';
import type { LibraryViewProps } from '../LibraryView';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import { AddMusicState } from '../../../components/library/AddMusicState';
import { Button, EmptyState } from '../../../components/ui';
import { useStableCallback } from '../../../hooks/useStableCallback';
import { AlphaJumpRail } from './AlphaJumpRail';
import { buildLetterIndex } from './alphaIndexModel';
import { LibraryPagination } from './LibraryPagination';
import { pageOfIndex } from './paginationModel';
import { AlbumRow, AlbumTile, type AlbumActions } from './AlbumTiles';
import { useListPages } from './useListPages';
import { whenRead } from './whenRead';

export type LibraryAlbumGridProps = Pick<
  LibraryViewProps,
  | 'albumGridSize'
  | 'albumSortField'
  | 'albumViewMode'
  | 'albums'
  | 'currentPlayingTrack'
  | 'handleAddAlbumToQueue'
  | 'handleOpenAlbumDetail'
  | 'handleOpenCoverPicker'
  | 'handleOpenMbModal'
  | 'handlePickFiles'
  | 'handlePickFolder'
  | 'handlePlayAlbum'
  | 'libraryRefresh'
  | 'librarySearch'
  | 'loc'
  | 'setAlbumCoverFilter'
  | 'setLibrarySearch'
  | 'showMessage'
  | 'sortedAlbums'
>;

/** Fluid grid tracks without right-edge max-width caps. */
const GRID_LAYOUT = {
  compact: 'grid-cols-[repeat(auto-fill,minmax(--spacing(38),1fr))] gap-3',
  medium: 'grid-cols-[repeat(auto-fill,minmax(--spacing(46),1fr))] gap-4',
  large: 'grid-cols-[repeat(auto-fill,minmax(--spacing(56),1fr))] gap-4.5',
} as const;

/** Albums in grid or list layout. */
export const LibraryAlbumGrid: React.FC<LibraryAlbumGridProps> = (props) => {
  const { albumGridSize, albumSortField, albumViewMode, albums, currentPlayingTrack, librarySearch, loc, sortedAlbums } = props;
  const total = sortedAlbums.length;
  const { start, end, topRef, setPage, pagination } = useListPages(
    'auralune_library_album_page_size',
    `${albumSortField}|${albumViewMode}|${albumGridSize}|${librarySearch}`,
    total,
  );
  const { page, pageSize } = pagination;
  const [pendingJump, setPendingJump] = useState<number | null>(null);
  const itemsRef = useRef<HTMLDivElement>(null);

  // The rail applies only while albums are ordered alphabetically by title or artist.
  const letterIndex = useMemo(() => {
    if (albumSortField !== 'title' && albumSortField !== 'artist') return null;
    return buildLetterIndex(sortedAlbums, (a) => (albumSortField === 'title' ? a.title : a.album_artist));
  }, [albumSortField, sortedAlbums]);

  const jumpToAlbum = useCallback((index: number) => {
    setPage(pageOfIndex(index, pageSize));
    setPendingJump(index);
  }, [pageSize, setPage]);

  // Once the target page is mounted, scroll the target tile into view.
  useEffect(() => {
    if (pendingJump === null || page !== pageOfIndex(pendingJump, pageSize)) return;
    itemsRef.current?.children[pendingJump - start]?.scrollIntoView({ block: 'start' });
    setPendingJump(null);
  }, [pendingJump, page, pageSize, start]);

  // Tiles are memoized, so each action keeps one identity.
  const withTracks = (album: AlbumRecord, action: (tracks: TrackRecord[]) => unknown) =>
    void whenRead(props, invoke<TrackRecord[]>('get_album_tracks', { albumId: album.id }), action);
  const open = useStableCallback((album: AlbumRecord) => props.handleOpenAlbumDetail(album));
  const play = useStableCallback((album: AlbumRecord) => withTracks(album, (tracks) => props.handlePlayAlbum(tracks)));
  const queue = useStableCallback((album: AlbumRecord) => withTracks(album, props.handleAddAlbumToQueue));
  const coverPicker = useStableCallback(props.handleOpenCoverPicker);
  const musicBrainz = useStableCallback(props.handleOpenMbModal);
  const actions = useMemo<AlbumActions>(
    () => ({ open, play, queue, coverPicker, musicBrainz }),
    [open, play, queue, coverPicker, musicBrainz],
  );

  const renderEmpty = () =>
    albums.length === 0 ? (
      <AddMusicState
        loc={loc}
        scan={props.libraryRefresh}
        onAddFolder={() => void props.handlePickFolder()}
        onAddFiles={() => void props.handlePickFiles()}
      />
    ) : (
      <EmptyState
        icon={<Search size={28} />}
        title={fmt(loc.library.emptySearchAlbums, librarySearch)}
        action={
          <Button
            onClick={() => {
              props.setLibrarySearch('');
              props.setAlbumCoverFilter('all');
            }}
          >
            {loc.library.clearSearch}
          </Button>
        }
      />
    );

  const Album = albumViewMode === 'list' ? AlbumRow : AlbumTile;
  return (
    <div ref={topRef} className="scroll-mt-2">
      {total > 0 && (
        <div className="mb-2">
          <LibraryPagination {...pagination} loc={loc} />
        </div>
      )}
      {/* Content: empty state, list or tiles, with the A–Z rail beside it */}
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {total === 0 ? (
            renderEmpty()
          ) : (
            <div ref={itemsRef} className={albumViewMode === 'list' ? 'flex flex-col gap-2' : cn('grid', GRID_LAYOUT[albumGridSize])}>
              {sortedAlbums.slice(start, end).map((album) => (
                <Album
                  key={album.id}
                  album={album}
                  isCurrent={album.id === currentPlayingTrack?.album_id}
                  compact={albumGridSize === 'compact'}
                  loc={loc}
                  actions={actions}
                />
              ))}
            </div>
          )}
        </div>
        {letterIndex && letterIndex.size > 0 && (
          <AlphaJumpRail letterIndex={letterIndex} onJump={jumpToAlbum} label={loc.library.alphaJumpLabel} otherLabel={loc.library.alphaJumpOther} />
        )}
      </div>
      {total > 0 && (
        <div className="mt-3">
          <LibraryPagination {...pagination} loc={loc} />
        </div>
      )}
    </div>
  );
};
