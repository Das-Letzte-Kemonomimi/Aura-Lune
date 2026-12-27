import { useEffect, useMemo, useState } from 'react';
import { invoke } from '../api/ipc';
import type { TrackRecord, AlbumRecord, PlaybackStatus } from '../types/player';
import { albumsById, albumsByName, findAlbum } from '../utils/albumLookup';
import { isProviderUri } from '../utils/providerUri';
import { subscribeTrackUpdates } from '../state/trackUpdates';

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

  // A playing file without an id is looked up by its path: the selected id may be an earlier song's.
  const trackId = (status.current_track ? status.current_track.track_id : activeTrackId) ?? null;
  const trackUri = status.current_track?.uri || filePath || '';
  useEffect(() => {
    const isRemote = isProviderUri(trackUri) || trackUri.startsWith('http://') || trackUri.startsWith('https://');
    if (isRemote || (!trackId && !trackUri)) {
      setLibraryTrack(null);
      return;
    }
    let cancelled = false;
    invoke<TrackRecord | null>('get_library_track', { trackId, path: trackUri || null })
      .then((res) => {
        if (!cancelled) setLibraryTrack(res ?? null);
      })
      .catch(() => {
        if (!cancelled) setLibraryTrack(null);
      });
    return () => {
      cancelled = true;
    };
  }, [trackId, trackUri, libraryVersion]);

  useEffect(
    () =>
      subscribeTrackUpdates((updater) => {
        setLibraryTrack((prev) => (prev ? (updater([prev])[0] ?? prev) : prev));
      }),
    [],
  );

  // Resolve matching AlbumRecord (O(1) by ID; never fall back to title-only matching across different artists)
  const currentAlbum = useMemo(() => {
    if (libraryTrack?.album_id) {
      const found = albumsById(albums).get(libraryTrack.album_id);
      if (found) return found;
    }
    return findAlbum(
      albumsByName(albums),
      status.current_track?.album,
      libraryTrack?.album_artist || libraryTrack?.artist || status.current_track?.artist,
    );
  }, [
    albums,
    libraryTrack,
    status.current_track?.album,
    status.current_track?.artist,
  ]);

  return { currentPlayingTrack: libraryTrack, currentAlbum };
}
