import React, { useMemo, useState } from 'react';
import { errorMessage } from '../../../api/ipc';
import { AlbumCard, albumGridClass } from '../../../components/library/AlbumCard';
import { Badge, Button, Card, DetailHero } from '../../../components/ui';
import { Clock, Disc, Flame, Mic2, Play, Plus, Shuffle, Users } from '../../../components/ui/icons';
import { isMergeableArtist, useArtistMerges } from '../../../hooks/useArtistMerges';
import type { ArtistLibraryItem } from '../../../hooks/useArtistsIndex';
import { playableTracks, useArtistTracks } from '../../../hooks/useArtistTracks';
import type { TrackRecord } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import type { LibraryViewProps } from '../LibraryView';
import { ArtistMergeModal } from './ArtistMergeModal';
import { ArtistTrackTable } from './ArtistTrackTable';

export type LibraryArtistDetailProps = Pick<
  LibraryViewProps,
  | 'activeTrackId'
  | 'albums'
  | 'currentPlayingTrack'
  | 'formatTime'
  | 'handleAddTrackToQueue'
  | 'handleOpenAlbumDetail'
  | 'handlePlayLibraryTrack'
  | 'handleShuffleAll'
  | 'handleToggleFavorite'
  | 'libraryArtists'
  | 'libraryVersion'
  | 'loadLibrary'
  | 'loc'
  | 'setLibrarySubView'
  | 'setSelectedArtistName'
  | 'showMessage'
  | 'status'
> & {
  artist: ArtistLibraryItem;
  onQueueTracks: (tracks: TrackRecord[]) => void;
};

const NO_TRACKS: TrackRecord[] = [];

/** One artist: totals, albums, own tracks and guest tracks. The tracks are read when it opens. */
export const LibraryArtistDetail: React.FC<LibraryArtistDetailProps> = ({
  activeTrackId,
  albums,
  artist,
  currentPlayingTrack,
  formatTime,
  handleAddTrackToQueue,
  handleOpenAlbumDetail,
  handlePlayLibraryTrack,
  handleShuffleAll,
  handleToggleFavorite,
  libraryArtists,
  libraryVersion,
  loadLibrary,
  loc,
  onQueueTracks,
  setLibrarySubView,
  setSelectedArtistName,
  showMessage,
  status,
}) => {
  const tracks = useArtistTracks(artist.key, libraryVersion, (e) => showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true));
  const artistTracks = tracks?.own ?? NO_TRACKS;
  const otherTracks = tracks?.guest ?? NO_TRACKS;
  const playTracks = tracks ? playableTracks(tracks) : NO_TRACKS;
  const albumById = useMemo(() => new Map(albums.map((album) => [album.id, album])), [albums]);
  const artistAlbums = useMemo(() => {
    const ids = new Set(artistTracks.map((track) => track.album_id));
    return albums.filter((album) => ids.has(album.id));
  }, [albums, artistTracks]);

  const merges = useArtistMerges({ artists: libraryArtists, loadLibrary, showMessage, loc });
  const [isMergeOpen, setIsMergeOpen] = useState(false);
  const mergedHere = merges.mergedArtists.filter((merged) => merged.shown_as === artist.name);
  const mergeInto = async (into: string) => {
    if (!(await merges.merge(artist.name, into))) return;
    setIsMergeOpen(false);
    setSelectedArtistName(into);
  };
  const tableProps = { activeTrackId, albumById, currentPlayingTrack, formatTime, handleAddTrackToQueue, handlePlayLibraryTrack, handleToggleFavorite, loc, status };

  return (
    <div className="flex flex-col gap-5">
      <DetailHero
        onBack={() => setSelectedArtistName(null)}
        backLabel={loc.library.artists}
        backdrop
        coverShape="round"
        coverUrl={artist.sampleCover}
        fallbackIcon={<Mic2 />}
        eyebrow={
          <>
            <Badge className="tracking-wider uppercase">{loc.library.artists}</Badge>
            {artist.totalPlays > 0 && (
              <Badge mono>
                <Flame size={11} /> {artist.totalPlays}
              </Badge>
            )}
          </>
        }
        title={artist.name}
        meta={
          <>
            <span>{fmt(loc.library.artistTracksCount, String(artist.trackCount + artist.guestCount))}</span>
            {artist.albumCount > 0 && (
              <>
                <span aria-hidden="true">•</span>
                <span>{fmt(loc.library.artistAlbumsCount, String(artist.albumCount))}</span>
              </>
            )}
            <span aria-hidden="true">•</span>
            <span className="flex items-center gap-1 font-mono tabular-nums">
              <Clock size={14} /> {formatTime(artist.totalDurationMs)}
            </span>
          </>
        }
        actions={
          <>
            <Button variant="primary" disabled={playTracks.length === 0} onClick={() => handlePlayLibraryTrack(playTracks[0], playTracks)}>
              <Play fill="currentColor" /> {loc.player.play}
            </Button>
            <Button variant="secondary" disabled={playTracks.length === 0} onClick={() => handleShuffleAll(playTracks)}>
              <Shuffle /> {loc.library.shuffleAll}
            </Button>
            <Button variant="secondary" disabled={playTracks.length === 0} onClick={() => onQueueTracks(playTracks)}>
              <Plus /> {loc.library.addToQueue}
            </Button>
            {artist.key !== '' && isMergeableArtist(artist.name) && (
              <Button variant="secondary" onClick={() => setIsMergeOpen(true)}>
                <Users /> {loc.library.artistMerge.open}
              </Button>
            )}
          </>
        }
      />

      {isMergeOpen && (
        <ArtistMergeModal
          name={artist.name}
          artists={libraryArtists ?? []}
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
};
