import React, { useMemo } from 'react';
import { Mic2, Play, Plus } from '../../../components/ui/icons';
import { fetchArtistTracks, playableTracks } from '../../../hooks/useArtistTracks';
import type { ArtistLibraryItem } from '../../../hooks/useArtistsIndex';
import type { LibraryViewProps } from '../LibraryView';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import type { TrackRecord } from '../../../types/library';
import { Button, Card, CardOpenButton, CoverImage, EmptyState, IconButton } from '../../../components/ui';
import type { ArtistSortField } from './LibraryToolbar';
import { LibraryArtistDetail, type LibraryArtistDetailProps } from './LibraryArtistDetail';
import { AddMusicState } from '../../../components/library/AddMusicState';
import { LibraryPagination } from './LibraryPagination';
import { useListPages } from './useListPages';
import { whenRead } from './whenRead';

/** Off-screen artist cards skip layout and paint until scrolled near (height estimate of one card). */
const CARD_OFFSCREEN_SKIP = '[content-visibility:auto] [contain-intrinsic-size:auto_9rem]';

const ARTIST_ORDER: Record<ArtistSortField, (a: ArtistLibraryItem, b: ArtistLibraryItem) => number> = {
  name: (a, b) => a.name.localeCompare(b.name),
  tracks: (a, b) => a.trackCount - b.trackCount,
  albums: (a, b) => a.albumCount - b.albumCount,
  plays: (a, b) => a.totalPlays - b.totalPlays,
};

export type LibraryArtistsViewProps = Omit<LibraryArtistDetailProps, 'artist'> &
  Pick<
    LibraryViewProps,
    | 'handlePickFiles'
    | 'handlePickFolder'
    | 'libraryRefresh'
    | 'librarySearch'
    | 'librarySummary'
    | 'selectedArtistName'
    | 'setLibrarySearch'
  > & {
    filteredArtists: ArtistLibraryItem[];
    artistSortField: ArtistSortField;
    artistSortOrder: 'asc' | 'desc';
  };

/** Artist cards with sorting and inline Artist Detail view (albums + tracks). */
export const LibraryArtistsView: React.FC<LibraryArtistsViewProps> = (props) => {
  const { artistSortField, artistSortOrder, filteredArtists, librarySearch, loc, selectedArtistName } = props;
  const sortedArtists = useMemo(() => {
    const dir = artistSortOrder === 'asc' ? 1 : -1;
    const compare = ARTIST_ORDER[artistSortField];
    return [...filteredArtists].sort((a, b) => compare(a, b) * dir);
  }, [artistSortField, artistSortOrder, filteredArtists]);

  const total = sortedArtists.length;
  const { start, end, topRef, pagination } = useListPages(
    'auralune_library_artist_page_size',
    `${artistSortField}|${artistSortOrder}|${librarySearch}`,
    total,
  );

  /** Runs an action on the tracks of an artist card, which are read only now. */
  const withTracks = (artist: ArtistLibraryItem, action: (tracks: TrackRecord[]) => unknown) =>
    void whenRead(props, fetchArtistTracks(artist.key).then(playableTracks), (tracks) => tracks.length > 0 && action(tracks));

  const selectedArtist = selectedArtistName ? sortedArtists.find((artist) => artist.name === selectedArtistName) : undefined;
  if (selectedArtist) return <LibraryArtistDetail {...props} key={selectedArtist.key} artist={selectedArtist} />;

  const renderEmpty = () =>
    props.librarySummary.total_tracks === 0 ? (
      <AddMusicState
        loc={loc}
        scan={props.libraryRefresh}
        onAddFolder={() => void props.handlePickFolder()}
        onAddFiles={() => void props.handlePickFiles()}
      />
    ) : (
      <EmptyState
        icon={<Mic2 />}
        title={fmt(loc.library.emptySearchArtists, librarySearch)}
        action={librarySearch && <Button onClick={() => props.setLibrarySearch('')}>{loc.library.clearSearch}</Button>}
      />
    );

  return (
    <Card variant="panel" padding="md">
      <div ref={topRef} className="scroll-mt-2">
        {total === 0 && renderEmpty()}
        {total > 0 && (
          <>
            <div className="mb-3">
              <LibraryPagination {...pagination} loc={loc} />
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(64),1fr))] gap-4">
              {sortedArtists.slice(start, end).map((artist) => (
                <Card
                  key={artist.key}
                  interactive
                  padding="sm"
                  className={cn('relative flex flex-col gap-3', CARD_OFFSCREEN_SKIP)}
                >
                  <CardOpenButton label={artist.name} onClick={() => props.setSelectedArtistName(artist.name)} />
                  <div className="flex items-center gap-3.5">
                    <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-cover-placeholder text-fg-muted">
                      <CoverImage src={artist.sampleCover} loading="lazy" className="size-full object-cover" fallback={<Mic2 size={26} />} />
                    </div>

                    <div className="min-w-0 flex-1">
                      <h4 className="truncate text-base font-bold text-fg">{artist.name}</h4>
                      <p className="mt-1 text-xs text-fg-muted tabular-nums">
                        {[
                          fmt(loc.library.artistTracksCount, String(artist.trackCount + artist.guestCount)),
                          artist.albumCount > 0 && fmt(loc.library.artistAlbumsCount, String(artist.albumCount)),
                          artist.totalPlays > 0 && `${artist.totalPlays} ${loc.stats.playsUnit}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>

                  <div className="relative z-2 mt-auto flex gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="flex-1"
                      onClick={() => withTracks(artist, (tracks) => props.handlePlayLibraryTrack(tracks[0], tracks))}
                    >
                      <Play fill="currentColor" /> {loc.player.play}
                    </Button>
                    <IconButton
                      variant="secondary"
                      size="sm"
                      label={loc.library.addToQueue}
                      onClick={() => withTracks(artist, props.onQueueTracks)}
                    >
                      <Plus />
                    </IconButton>
                  </div>
                </Card>
              ))}
            </div>
            <div className="mt-3">
              <LibraryPagination {...pagination} loc={loc} />
            </div>
          </>
        )}
      </div>
    </Card>
  );
};
