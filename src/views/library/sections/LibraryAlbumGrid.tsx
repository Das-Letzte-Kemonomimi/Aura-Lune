import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search } from '../../../components/ui/icons';
import { invoke } from '../../../api/ipc';
import type { LibraryViewProps } from '../LibraryView';
import type { AlbumRecord, AlbumWithStatsRecord, TrackRecord } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import { AddMusicState } from '../../../components/library/AddMusicState';
import { Button, EmptyState } from '../../../components/ui';
import { usePersistedState } from '../../../hooks/usePersistedState';
import { AlphaJumpRail } from './AlphaJumpRail';
import { buildLetterIndex } from './alphaIndexModel';
import { LibraryPagination } from './LibraryPagination';
import { clampPage, pageOfIndex, pageRange, parsePageSize } from './paginationModel';
import { buildAlbumStats, type AlbumStats } from './albumModel';
import { AlbumRow, AlbumTile, type AlbumActions } from './AlbumTiles';

const DEFAULT_ALBUM_PAGE_SIZE = 50;

export type LibraryAlbumGridProps = Pick<LibraryViewProps, 'sortedAlbums' | 'albums' | 'loc' | 'setAlbumCoverFilter' | 'albumSortField' | 'albumViewMode' | 'albumGridSize' | 'librarySearch' | 'setLibrarySearch' | 'tracks' | 'handleOpenAlbumDetail' | 'handlePlayAlbum' | 'handleAddAlbumToQueue' | 'handleOpenCoverPicker' | 'handleOpenMbModal' | 'currentPlayingTrack' | 'status' | 'libraryRefresh' | 'handlePickFolder' | 'handlePickFiles'> & {
  formatAlbumDuration: (ms: number) => string;
};

/** Fluid grid tracks without right-edge max-width caps. */
const GRID_LAYOUT = {
  compact: 'grid-cols-[repeat(auto-fill,minmax(--spacing(38),1fr))] gap-3',
  medium: 'grid-cols-[repeat(auto-fill,minmax(--spacing(46),1fr))] gap-4',
  large: 'grid-cols-[repeat(auto-fill,minmax(--spacing(56),1fr))] gap-4.5',
} as const;

const EMPTY_STATS: AlbumStats = { trackCount: 0, durationMs: 0, format: '', hiRes: false, playCount: 0, heardCount: 0, years: [] };

/** Albums in grid or list layout. */
export const LibraryAlbumGrid: React.FC<LibraryAlbumGridProps> = ({
  albumGridSize,
  albumSortField,
  albumViewMode,
  albums,
  currentPlayingTrack,
  formatAlbumDuration,
  handleAddAlbumToQueue,
  handleOpenAlbumDetail,
  handleOpenCoverPicker,
  handleOpenMbModal,
  handlePickFiles,
  handlePickFolder,
  handlePlayAlbum,
  libraryRefresh,
  librarySearch,
  loc,
  setAlbumCoverFilter,
  setLibrarySearch,
  sortedAlbums,
  status,
  tracks,
}) => {
  const hasPrecomputedStats = albums.length > 0 && 'track_count' in albums[0];
  const statsByAlbum = useMemo(() => {
    if (hasPrecomputedStats) {
      const m = new Map<number, AlbumStats>();
      for (const a of albums as AlbumWithStatsRecord[]) {
        m.set(a.id, {
          trackCount: a.track_count,
          durationMs: a.duration_ms,
          format: a.format,
          hiRes: a.hi_res,
          playCount: a.play_count,
          heardCount: a.heard_count,
          years: a.min_year && a.min_year > 0 ? [a.min_year] : a.year && a.year > 0 ? [a.year] : [],
        });
      }
      return m;
    }
    return buildAlbumStats(tracks);
  }, [albums, hasPrecomputedStats, tracks]);

  const total = sortedAlbums.length;
  const [pageSize, setPageSize] = usePersistedState('auralune_library_album_page_size', DEFAULT_ALBUM_PAGE_SIZE, { parse: parsePageSize });
  const listKey = `${albumSortField}|${albumViewMode}|${albumGridSize}|${librarySearch}|${total}|${pageSize}`;
  const [pageState, setPageState] = useState({ key: listKey, page: 1 });
  const page = clampPage(pageState.key === listKey ? pageState.page : 1, total, pageSize);
  const { start, end } = pageRange(page, total, pageSize);
  const visibleAlbums = useMemo(() => sortedAlbums.slice(start, end), [sortedAlbums, start, end]);
  const [pendingJump, setPendingJump] = useState<number | null>(null);
  const topRef = useRef<HTMLDivElement | null>(null);
  const itemsRef = useRef<HTMLDivElement | null>(null);
  const playingAlbumId = currentPlayingTrack?.album_id ?? null;
  const playingState = status.state === 'Playing' ? 'playing' : 'paused';

  const goToPage = useCallback((next: number) => {
    setPageState({ key: listKey, page: next });
    topRef.current?.scrollIntoView({ block: 'start' });
  }, [listKey]);

  // The rail applies only while albums are ordered alphabetically by title or artist.
  const letterIndex = useMemo(() => {
    if (albumSortField !== 'title' && albumSortField !== 'artist') return null;
    return buildLetterIndex(sortedAlbums, (a) => (albumSortField === 'title' ? a.title : a.album_artist));
  }, [albumSortField, sortedAlbums]);

  const jumpToAlbum = useCallback((index: number) => {
    setPageState({ key: listKey, page: pageOfIndex(index, pageSize) });
    setPendingJump(index);
  }, [listKey, pageSize]);

  // Once the target page is mounted, scroll the target tile into view.
  useEffect(() => {
    if (pendingJump === null || page !== pageOfIndex(pendingJump, pageSize)) return;
    itemsRef.current?.children[pendingJump - start]?.scrollIntoView({ block: 'start' });
    setPendingJump(null);
  }, [pendingJump, page, pageSize, start]);

  // Tiles are memoized: the actions keep one identity and read the latest handlers from a ref.
  const handlersRef = useRef({ handleAddAlbumToQueue, handleOpenAlbumDetail, handleOpenCoverPicker, handleOpenMbModal, handlePlayAlbum, tracks });
  useEffect(() => {
    handlersRef.current = { handleAddAlbumToQueue, handleOpenAlbumDetail, handleOpenCoverPicker, handleOpenMbModal, handlePlayAlbum, tracks };
  });
  const actions = useMemo<AlbumActions>(() => {
    const loadTracksOf = async (album: AlbumRecord): Promise<TrackRecord[]> => {
      if (handlersRef.current.tracks.length > 0) {
        return handlersRef.current.tracks.filter((t) => t.album_id === album.id);
      }
      return (await invoke<TrackRecord[]>('get_album_tracks', { albumId: album.id })) ?? [];
    };
    return {
      open: (album) => handlersRef.current.handleOpenAlbumDetail(album),
      play: (album) => {
        void loadTracksOf(album).then((list) => handlersRef.current.handlePlayAlbum(list));
      },
      queue: (album) => {
        void loadTracksOf(album).then((list) => handlersRef.current.handleAddAlbumToQueue(list));
      },
      coverPicker: (album) => handlersRef.current.handleOpenCoverPicker(album),
      musicBrainz: (album) => handlersRef.current.handleOpenMbModal(album),
    };
  }, []);
  const tileProps = (album: AlbumRecord) => {
    const stats = statsByAlbum.get(album.id) ?? EMPTY_STATS;
    return {
      album,
      stats,
      durText: formatAlbumDuration(stats.durationMs),
      playback: playingAlbumId === album.id ? playingState : null,
      loc,
      actions,
    } as const;
  };

  return (
    <div ref={topRef} className="scroll-mt-2">
      {total > 0 && (
        <div className="mb-2">
          <LibraryPagination page={page} pageSize={pageSize} total={total} onPageChange={goToPage} onPageSizeChange={setPageSize} loc={loc} />
        </div>
      )}
      {/* Content: empty state, list or tiles, with the A–Z rail beside it */}
      <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
      {sortedAlbums.length === 0 ? (
        albums.length === 0 ? (
          <AddMusicState
            loc={loc}
            scan={libraryRefresh}
            onAddFolder={() => void handlePickFolder()}
            onAddFiles={() => void handlePickFiles()}
          />
        ) : (
          <EmptyState
            icon={<Search size={28} />}
            title={fmt(loc.library.emptySearchAlbums, librarySearch)}
            action={
              <Button
                onClick={() => {
                  setLibrarySearch('');
                  setAlbumCoverFilter('all');
                }}
              >
                {loc.library.clearSearch}
              </Button>
            }
          />
        )
      ) : albumViewMode === 'list' ? (
        <div ref={itemsRef} className="flex flex-col gap-2">
          {visibleAlbums.map((album) => (
            <AlbumRow key={album.id} {...tileProps(album)} />
          ))}
        </div>
      ) : (
        <div ref={itemsRef} className={cn('grid', GRID_LAYOUT[albumGridSize])}>
          {visibleAlbums.map((album) => (
            <AlbumTile key={album.id} {...tileProps(album)} size={albumGridSize} />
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
          <LibraryPagination page={page} pageSize={pageSize} total={total} onPageChange={goToPage} onPageSizeChange={setPageSize} loc={loc} />
        </div>
      )}
    </div>
  );
};
