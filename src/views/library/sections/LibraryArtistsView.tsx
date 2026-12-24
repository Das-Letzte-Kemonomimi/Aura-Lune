import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Flame, Mic2, Play, Plus } from '../../../components/ui/icons';
import { errorMessage, invoke } from '../../../api/ipc';
import { fetchArtistTracks, playableTracks } from '../../../hooks/useArtistTracks';
import type { ArtistLibraryItem } from '../../../hooks/useArtistsIndex';
import type { LibraryViewProps } from '../LibraryView';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import type { TrackRecord } from '../../../types/library';
import { Badge, Button, Card, EmptyState, IconButton } from '../../../components/ui';
import { usePersistedState } from '../../../hooks/usePersistedState';
import type { ArtistSortField } from './LibraryToolbar';
import { LibraryArtistDetail } from './LibraryArtistDetail';
import { AddMusicState } from '../../../components/library/AddMusicState';
import { LibraryPagination } from './LibraryPagination';
import { clampPage, pageRange, parsePageSize } from './paginationModel';

const DEFAULT_ARTIST_PAGE_SIZE = 50;

/** Off-screen artist cards skip layout and paint until scrolled near (height estimate of one card). */
const CARD_OFFSCREEN_SKIP = '[content-visibility:auto] [contain-intrinsic-size:auto_9rem]';

export type LibraryArtistsViewProps = Pick<
  LibraryViewProps,
  | 'albums'
  | 'activeTrackId'
  | 'currentPlayingTrack'
  | 'formatTime'
  | 'handleAddTrackToQueue'
  | 'handleOpenAlbumDetail'
  | 'handlePickFiles'
  | 'handlePickFolder'
  | 'handlePlayLibraryTrack'
  | 'handleShuffleAll'
  | 'handleToggleFavorite'
  | 'libraryRefresh'
  | 'librarySearch'
  | 'libraryArtists'
  | 'librarySummary'
  | 'libraryVersion'
  | 'loadLibrary'
  | 'loc'
  | 'refreshQueue'
  | 'setLibrarySearch'
  | 'setLibrarySubView'
  | 'showMessage'
  | 'status'
> & {
  filteredArtists: ArtistLibraryItem[];
  artistSortField: ArtistSortField;
  artistSortOrder: 'asc' | 'desc';
  selectedArtistName: string | null;
  setSelectedArtistName: (name: string | null) => void;
};

/** Artist cards with sorting and inline Artist Detail view (albums + tracks). */
export const LibraryArtistsView: React.FC<LibraryArtistsViewProps> = ({
  activeTrackId,
  albums,
  artistSortField,
  artistSortOrder,
  currentPlayingTrack,
  filteredArtists,
  formatTime,
  handleAddTrackToQueue,
  handleOpenAlbumDetail,
  handlePickFiles,
  handlePickFolder,
  handlePlayLibraryTrack,
  handleShuffleAll,
  handleToggleFavorite,
  libraryRefresh,
  librarySearch,
  libraryArtists,
  librarySummary,
  libraryVersion,
  loadLibrary,
  loc,
  refreshQueue,
  selectedArtistName,
  setLibrarySearch,
  setLibrarySubView,
  setSelectedArtistName,
  showMessage,
  status,
}) => {
  const sortedArtists = useMemo(() => {
    const dir = artistSortOrder === 'asc' ? 1 : -1;
    return [...filteredArtists].sort((a, b) => {
      if (artistSortField === 'tracks') return (a.trackCount - b.trackCount) * dir;
      if (artistSortField === 'albums') return (a.albumCount - b.albumCount) * dir;
      if (artistSortField === 'plays') return (a.totalPlays - b.totalPlays) * dir;
      return a.name.localeCompare(b.name) * dir;
    });
  }, [artistSortField, artistSortOrder, filteredArtists]);

  const selectedArtist = useMemo(
    () => (selectedArtistName ? sortedArtists.find((a) => a.name === selectedArtistName) ?? null : null),
    [selectedArtistName, sortedArtists],
  );

  // Paginate artist cards so large libraries never mount thousands of DOM nodes.
  const totalArtists = sortedArtists.length;
  const [pageSize, setPageSize] = usePersistedState('auralune_library_artist_page_size', DEFAULT_ARTIST_PAGE_SIZE, { parse: parsePageSize });
  const listKey = `${artistSortField}|${artistSortOrder}|${librarySearch}|${totalArtists}|${pageSize}`;
  const [pageState, setPageState] = useState({ key: listKey, page: 1 });
  const page = clampPage(pageState.key === listKey ? pageState.page : 1, totalArtists, pageSize);
  const { start, end } = pageRange(page, totalArtists, pageSize);
  const visibleArtists = useMemo(() => sortedArtists.slice(start, end), [sortedArtists, start, end]);
  const topRef = useRef<HTMLDivElement | null>(null);
  const goToPage = useCallback((next: number) => {
    setPageState({ key: listKey, page: next });
    topRef.current?.scrollIntoView({ block: 'start' });
  }, [listKey]);

  const reporting = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  };
  const queueTracks = async (tracks: TrackRecord[]) => {
    if (tracks.length === 0) return;
    await invoke('add_uris_to_queue', { uris: tracks.map((track) => track.path) });
    await refreshQueue();
    showMessage(fmt(loc.notifications.loadedTracksToQueueMsg, String(tracks.length)));
  };
  /** Runs an action on the tracks of an artist card, which are read only now. */
  const withTracks = (artist: ArtistLibraryItem, action: (tracks: TrackRecord[]) => unknown) =>
    reporting(async () => {
      const tracks = playableTracks(await fetchArtistTracks(artist.key));
      if (tracks.length > 0) await action(tracks);
    });

  if (selectedArtist) {
    return (
      <LibraryArtistDetail
        key={selectedArtist.key}
        artist={selectedArtist}
        activeTrackId={activeTrackId}
        albums={albums}
        currentPlayingTrack={currentPlayingTrack}
        formatTime={formatTime}
        handleAddTrackToQueue={handleAddTrackToQueue}
        handleOpenAlbumDetail={handleOpenAlbumDetail}
        handlePlayLibraryTrack={handlePlayLibraryTrack}
        handleShuffleAll={handleShuffleAll}
        handleToggleFavorite={handleToggleFavorite}
        libraryArtists={libraryArtists}
        libraryVersion={libraryVersion}
        loadLibrary={loadLibrary}
        loc={loc}
        onQueueTracks={(tracks) => void reporting(() => queueTracks(tracks))}
        setLibrarySubView={setLibrarySubView}
        setSelectedArtistName={setSelectedArtistName}
        showMessage={showMessage}
        status={status}
      />
    );
  }

  return (
    <Card variant="panel" padding="md">
      <div ref={topRef} className="scroll-mt-2">
      {totalArtists > 0 && (
        <div className="mb-3">
          <LibraryPagination page={page} pageSize={pageSize} total={totalArtists} onPageChange={goToPage} onPageSizeChange={setPageSize} loc={loc} />
        </div>
      )}
      {sortedArtists.length === 0 && librarySummary?.total_tracks === 0 ? (
        <AddMusicState
          loc={loc}
          scan={libraryRefresh}
          onAddFolder={() => void handlePickFolder()}
          onAddFiles={() => void handlePickFiles()}
        />
      ) : sortedArtists.length === 0 ? (
        <EmptyState
          icon={<Mic2 size={28} />}
          title={fmt(loc.library.emptySearchArtists, librarySearch)}
          action={librarySearch && <Button onClick={() => setLibrarySearch('')}>{loc.library.clearSearch}</Button>}
        />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(64),1fr))] gap-4">
          {visibleArtists.map((artist) => (
            <Card
              key={artist.key}
              interactive
              padding="sm"
              onClick={() => setSelectedArtistName(artist.name)}
              className={cn('flex cursor-pointer flex-col gap-3', CARD_OFFSCREEN_SKIP)}
            >
              <div className="flex items-center gap-3.5">
                <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-2 border-accent-pink/40 bg-linear-135 from-accent-pink/25 to-accent-purple/25 shadow-lift shadow-accent-pink/20">
                  {artist.sampleCover ? (
                    // A lazy, async-decoded <img> (not a CSS background): off-screen covers are not fetched or decoded up front
                    <img src={artist.sampleCover} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
                  ) : (
                    <Mic2 size={26} />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <h4 className="truncate text-base font-bold text-fg" title={artist.name}>
                    {artist.name}
                  </h4>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Badge>{fmt(loc.library.artistTracksCount, String(artist.trackCount + artist.guestCount))}</Badge>
                    {artist.albumCount > 0 && (
                      <Badge>{fmt(loc.library.artistAlbumsCount, String(artist.albumCount))}</Badge>
                    )}
                    {artist.totalPlays > 0 && (
                      <Badge>
                        <Flame size={10} /> {artist.totalPlays}
                      </Badge>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-auto flex gap-2" onClick={(e) => e.stopPropagation()}>
                <Button
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                  onClick={() => void withTracks(artist, (tracks) => handlePlayLibraryTrack(tracks[0], tracks))}
                >
                  <Play fill="currentColor" /> {loc.player.play}
                </Button>
                <IconButton
                  variant="secondary"
                  size="sm"
                  label={loc.library.addToQueue}
                  onClick={() => void withTracks(artist, queueTracks)}
                >
                  <Plus />
                </IconButton>
              </div>
            </Card>
          ))}
        </div>
      )}
      {totalArtists > 0 && (
        <div className="mt-3">
          <LibraryPagination page={page} pageSize={pageSize} total={totalArtists} onPageChange={goToPage} onPageSizeChange={setPageSize} loc={loc} />
        </div>
      )}
      </div>
    </Card>
  );
};
