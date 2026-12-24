import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Clock, Disc, Flame, Mic2, Play, Plus, Shuffle, Users } from '../../../components/ui/icons';
import { errorMessage, invoke } from '../../../api/ipc';
import type { ArtistLibraryItem, LibraryViewProps } from '../LibraryView';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import type { TrackRecord } from '../../../types/library';
import { Badge, Button, Card, DetailHero, EmptyState, IconButton } from '../../../components/ui';
import { isMergeableArtist, useArtistMerges } from '../../../hooks/useArtistMerges';
import { usePersistedState } from '../../../hooks/usePersistedState';
import type { ArtistSortField } from './LibraryToolbar';
import { ArtistMergeModal } from './ArtistMergeModal';
import { ArtistTrackTable } from './ArtistTrackTable';
import { AddMusicState } from '../../../components/library/AddMusicState';
import { AlbumCard, albumGridClass } from '../../../components/library/AlbumCard';
import { LibraryPagination } from './LibraryPagination';
import { clampPage, pageRange, parsePageSize } from './paginationModel';

const DEFAULT_ARTIST_PAGE_SIZE = 50;

/** Off-screen artist cards skip layout and paint until scrolled near (height estimate of one card). */
const CARD_OFFSCREEN_SKIP = '[content-visibility:auto] [contain-intrinsic-size:auto_9rem]';

export type LibraryArtistsViewProps = Pick<
  LibraryViewProps,
  | 'albums'
  | 'activeTrackId'
  | 'artistIndex'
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
  | 'librarySummary'
  | 'loadLibrary'
  | 'loc'
  | 'refreshQueue'
  | 'setLibrarySearch'
  | 'setLibrarySubView'
  | 'showMessage'
  | 'status'
> & {
  t: LibraryViewProps['loc'];
  filteredArtists: ArtistLibraryItem[];
  artistSortField: ArtistSortField;
  artistSortOrder: 'asc' | 'desc';
  selectedArtistName: string | null;
  setSelectedArtistName: (name: string | null) => void;
};

/** Album order: disc, then track number. */
const byDiscAndTrack = (tracks: TrackRecord[]) =>
  [...tracks].sort((a, b) => (a.disc_no || 1) - (b.disc_no || 1) || (a.track_no || 0) - (b.track_no || 0));

/** Own tracks in album order; an artist with only guest credits plays those instead. */
const playableTracks = (artist: ArtistLibraryItem) =>
  byDiscAndTrack(artist.tracks.length > 0 ? artist.tracks : artist.otherTracks);

/** Artist cards with sorting and inline Artist Detail view (albums + tracks). */
export const LibraryArtistsView: React.FC<LibraryArtistsViewProps> = ({
  activeTrackId,
  albums,
  artistIndex,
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
  librarySummary,
  loadLibrary,
  loc,
  refreshQueue,
  selectedArtistName,
  setLibrarySearch,
  setLibrarySubView,
  setSelectedArtistName,
  showMessage,
  status,
  t,
}) => {
  const sortedArtists = useMemo(() => {
    const dir = artistSortOrder === 'asc' ? 1 : -1;
    return [...filteredArtists].sort((a, b) => {
      if (artistSortField === 'tracks') return (a.tracks.length - b.tracks.length) * dir;
      if (artistSortField === 'albums') return (a.albumIds.size - b.albumIds.size) * dir;
      if (artistSortField === 'plays') return (a.totalPlays - b.totalPlays) * dir;
      return a.name.localeCompare(b.name) * dir;
    });
  }, [artistSortField, artistSortOrder, filteredArtists]);

  const selectedArtist = useMemo(
    () => (selectedArtistName ? sortedArtists.find((a) => a.name === selectedArtistName) ?? null : null),
    [selectedArtistName, sortedArtists],
  );

  const albumById = useMemo(() => new Map(albums.map((a) => [a.id, a])), [albums]);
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

  const merges = useArtistMerges({ artistIndex, loadLibrary, showMessage, loc });
  const [isMergeOpen, setIsMergeOpen] = useState(false);

  if (selectedArtist) {
    const mergedHere = merges.mergedArtists.filter((artist) => artist.shown_as === selectedArtist.name);
    const mergeInto = async (into: string) => {
      if (!(await merges.merge(selectedArtist.name, into))) return;
      setIsMergeOpen(false);
      setSelectedArtistName(into);
    };
    const artistTracks = byDiscAndTrack(selectedArtist.tracks);
    const otherTracks = byDiscAndTrack(selectedArtist.otherTracks);
    const playTracks = playableTracks(selectedArtist);
    const tableProps = { activeTrackId, albumById, currentPlayingTrack, formatTime, handleAddTrackToQueue, handlePlayLibraryTrack, handleToggleFavorite, loc, status };
    const artistAlbums = albums.filter((a) => selectedArtist.albumIds.has(a.id));

    return (
      <div className="flex flex-col gap-5">
        <DetailHero
          onBack={() => setSelectedArtistName(null)}
          backLabel={loc.library.artists}
          backdrop
          coverShape="round"
          coverUrl={selectedArtist.sampleCover}
          fallbackIcon={<Mic2 />}
          eyebrow={
            <>
              <Badge className="tracking-wider uppercase">{loc.library.artists}</Badge>
              {selectedArtist.totalPlays > 0 && (
                <Badge mono>
                  <Flame size={11} /> {selectedArtist.totalPlays}
                </Badge>
              )}
            </>
          }
          title={selectedArtist.name}
          meta={
            <>
              <span>{fmt(loc.library.artistTracksCount, String(artistTracks.length + otherTracks.length))}</span>
              {artistAlbums.length > 0 && (
                <>
                  <span aria-hidden="true">•</span>
                  <span>{fmt(loc.library.artistAlbumsCount, String(artistAlbums.length))}</span>
                </>
              )}
              <span aria-hidden="true">•</span>
              <span className="flex items-center gap-1 font-mono tabular-nums">
                <Clock size={14} /> {formatTime(selectedArtist.totalDurationMs)}
              </span>
            </>
          }
          actions={
            <>
              <Button variant="primary" onClick={() => playTracks.length > 0 && handlePlayLibraryTrack(playTracks[0], playTracks)}>
                <Play fill="currentColor" /> {loc.player.play}
              </Button>
              <Button variant="secondary" onClick={() => handleShuffleAll(playTracks)}>
                <Shuffle /> {loc.library.shuffleAll}
              </Button>
              <Button
                variant="secondary"
                onClick={async () => {
                  if (playTracks.length === 0) return;
                  try {
                    await invoke('add_uris_to_queue', { uris: playTracks.map((track) => track.path) });
                    await refreshQueue();
                    showMessage(fmt(t.notifications.loadedTracksToQueueMsg, String(playTracks.length)));
                  } catch (e: unknown) {
                    showMessage(`${t.common.errorPrefix} ${errorMessage(e)}`, true);
                  }
                }}
              >
                <Plus /> {loc.library.addToQueue}
              </Button>
              {isMergeableArtist(selectedArtist.name) && (
                <Button variant="secondary" onClick={() => setIsMergeOpen(true)}>
                  <Users /> {loc.library.artistMerge.open}
                </Button>
              )}
            </>
          }
        />

        {isMergeOpen && (
          <ArtistMergeModal
            name={selectedArtist.name}
            artists={artistIndex ?? []}
            isBusy={merges.isBusy}
            onPick={(into) => void mergeInto(into)}
            onClose={() => setIsMergeOpen(false)}
            loc={loc}
          />
        )}

        {mergedHere.length > 0 && (
          <Card
            variant="panel"
            padding="row"
            role="group"
            aria-label={loc.library.artistMerge.alsoListed}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 text-ui"
          >
            <span className="text-fg-muted">{loc.library.artistMerge.alsoListed}</span>
            {mergedHere.map(({ name }) => (
              <span key={name} className="flex min-w-0 items-center gap-2">
                <span className="truncate font-semibold text-fg">{name}</span>
                <Button
                  size="xs"
                  disabled={merges.isBusy}
                  aria-label={`${loc.library.artistMerge.separate}: ${name}`}
                  onClick={() => void merges.separate(name)}
                >
                  {loc.library.artistMerge.separate}
                </Button>
              </span>
            ))}
          </Card>
        )}

        {artistAlbums.length > 0 && (
          <Card variant="panel" padding="md">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-fg">
              <Disc size={16} /> {loc.library.albums} ({artistAlbums.length})
            </h3>
            <div className={albumGridClass}>
              {artistAlbums.map((album) => (
                <AlbumCard
                  key={album.id}
                  title={album.title}
                  subtitle={album.year}
                  coverUrl={album.cover_path}
                  fallbackIcon={<Disc />}
                  onOpen={() => {
                    setLibrarySubView('albums');
                    handleOpenAlbumDetail(album);
                  }}
                />
              ))}
            </div>
          </Card>
        )}

        {artistTracks.length > 0 && <ArtistTrackTable {...tableProps} tracks={artistTracks} />}

        {otherTracks.length > 0 && (
          <ArtistTrackTable
            {...tableProps}
            tracks={otherTracks}
            title={
              <>
                <Users size={16} /> {loc.library.alsoAppearsOn} ({otherTracks.length})
              </>
            }
          />
        )}
      </div>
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
              key={artist.name}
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
                    <Badge>{fmt(loc.library.artistTracksCount, String(artist.tracks.length + artist.otherTracks.length))}</Badge>
                    {artist.albumIds.size > 0 && (
                      <Badge>{fmt(loc.library.artistAlbumsCount, String(artist.albumIds.size))}</Badge>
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
                  onClick={() => {
                    const sorted = playableTracks(artist);
                    if (sorted.length > 0) void handlePlayLibraryTrack(sorted[0], sorted);
                  }}
                >
                  <Play fill="currentColor" /> {loc.player.play}
                </Button>
                <IconButton
                  variant="secondary"
                  size="sm"
                  label={loc.library.addToQueue}
                  onClick={async () => {
                    const sorted = playableTracks(artist);
                    if (sorted.length === 0) return;
                    await invoke('add_uris_to_queue', { uris: sorted.map((track) => track.path) });
                    await refreshQueue();
                    showMessage(fmt(t.notifications.loadedTracksToQueueMsg, String(sorted.length)));
                  }}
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
