import { useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { TrackArtist } from '../types/library';
import { useTauriEvent } from './useTauriEvent';

const NO_ARTISTS: readonly TrackArtist[] = [];

/** The artists credited on a single track. Reloads when `trackId` changes and when the library was regrouped. */
export function useTrackArtists(trackId: number | null | undefined): readonly TrackArtist[] {
  const [state, setState] = useState<{ trackId: number; artists: readonly TrackArtist[] } | null>(null);
  const [revision, setRevision] = useState(0);

  useTauriEvent('auralune://library-tags-refreshed', () => setRevision((previous) => previous + 1));

  useEffect(() => {
    if (trackId == null) return;
    let cancelled = false;
    invoke<TrackArtist[] | undefined>('get_track_artists', { trackId })
      .then((artists) => {
        if (!cancelled) setState({ trackId, artists: artists ?? NO_ARTISTS });
      })
      .catch((e: unknown) => {
        console.warn('Failed to load the artists of the track:', errorMessage(e));
        if (!cancelled) setState({ trackId, artists: NO_ARTISTS });
      });
    return () => {
      cancelled = true;
    };
  }, [trackId, revision]);

  return trackId != null && state?.trackId === trackId ? state.artists : NO_ARTISTS;
}
