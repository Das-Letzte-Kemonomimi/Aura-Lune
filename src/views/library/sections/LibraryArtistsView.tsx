import React, { useMemo } from 'react';
import { Flame, Mic2, Play, Plus } from '../../../components/ui/icons';
import { fetchArtistTracks, playableTracks } from '../../../hooks/useArtistTracks';
import type { ArtistLibraryItem } from '../../../hooks/useArtistsIndex';
import type { LibraryViewProps } from '../LibraryView';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import type { TrackRecord } from '../../../types/library';
import { Badge, Button, Card, EmptyState, IconButton } from '../../../components/ui';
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
        icon={<Mic2 size={28} />}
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
                  onClick={() => props.setSelectedArtistName(artist.name)}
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
