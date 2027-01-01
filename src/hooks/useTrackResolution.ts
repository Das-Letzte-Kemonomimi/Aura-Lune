import { useEffect, useMemo, useState } from 'react';
import { invoke } from '../api/ipc';
import { subscribeTrackUpdates } from '../state/trackUpdates';
import type { AlbumRecord, TrackRecord } from '../types/library';
import type { PlaybackStatus } from '../types/playback';
import { albumsById, albumsByName, findAlbum } from '../utils/albumLookup';
import { isRemoteUri } from '../utils/providerUri';
import { useLoad } from './useLoad';

export interface UseTrackResolutionOptions {
  albums: AlbumRecord[];
  status: PlaybackStatus;
  filePath: string;
  activeTrackId: number | null;
  libraryVersion: number;
}

/** The library's record of the current track, and its album. */
export function useTrackResolution({ albums, status, filePath, activeTrackId, libraryVersion }: UseTrackResolutionOptions) {
  // The library track that is playing, or else the selected one; none for radio and streams
  const [libraryTrack, setLibraryTrack] = useState<TrackRecord | null>(null);
  const playing = status.current_track;

  // A playing file without an id is looked up by its path: the selected id may be an earlier song's.
  const trackId = playing ? playing.track_id : activeTrackId;
  const path = playing?.uri || filePath || null;
  useLoad(
    [trackId, libraryVersion, path].join('|'),
    async () =>
      isRemoteUri(path) || (!trackId && !path)
        ? null
        : invoke<TrackRecord | null>('get_library_track', { trackId, path }),
    setLibraryTrack,
    () => setLibraryTrack(null),
  );

  useEffect(
    () =>
      subscribeTrackUpdates((updater) => {
        setLibraryTrack((prev) => (prev ? (updater([prev]).at(0) ?? prev) : prev));
      }),
    [],
  );

  // By id first; by name only together with the artist, as different artists share album titles.
  const currentAlbum = useMemo(() => {
    const ownAlbum = libraryTrack?.album_id ? albumsById(albums).get(libraryTrack.album_id) : undefined;
    if (ownAlbum) return ownAlbum;
    const artist = libraryTrack?.album_artist || libraryTrack?.artist || playing?.artist;
    return findAlbum(albumsByName(albums), playing?.album, artist);
  }, [albums, libraryTrack, playing?.album, playing?.artist]);

  return { currentPlayingTrack: libraryTrack, currentAlbum };
}
