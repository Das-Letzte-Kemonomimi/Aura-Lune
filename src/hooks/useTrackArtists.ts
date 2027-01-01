import { useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { TrackArtist } from '../types/library';
import { useLoad } from './useLoad';
import { useTauriEvent } from './useTauriEvent';

const NO_ARTISTS: readonly TrackArtist[] = [];

/** The artists credited on a single track. Reloads when `trackId` changes and when the library was regrouped. */
export function useTrackArtists(trackId: number | null | undefined): readonly TrackArtist[] {
  const [loaded, setLoaded] = useState<{ trackId: number | null | undefined; artists: TrackArtist[] } | null>(null);
  const [revision, setRevision] = useState(0);
  useTauriEvent('auralune://library-tags-refreshed', () => setRevision((previous) => previous + 1));

  useLoad(
    trackId == null ? null : `${trackId}|${revision}`,
    () => invoke<TrackArtist[]>('get_track_artists', { trackId }),
    (artists) => setLoaded({ trackId, artists }),
    (e) => {
      logFailure('Failed to load the artists of the track')(e);
      setLoaded(null);
    },
  );

  return loaded && loaded.trackId === trackId ? loaded.artists : NO_ARTISTS;
}
