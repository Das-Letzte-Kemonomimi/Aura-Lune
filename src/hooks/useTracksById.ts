import { useEffect, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { subscribeTrackUpdates } from '../state/trackUpdates';
import type { TrackRecord } from '../types/library';

const NO_TRACKS: TrackRecord[] = [];

/** Loads the library tracks with these ids and keeps them up to date (favourites, ratings, play counts). */
export function useTracksById(ids: readonly number[]): ReadonlyMap<number, TrackRecord> {
  const [tracks, setTracks] = useState<TrackRecord[]>(NO_TRACKS);
  const key = useMemo(() => [...new Set(ids)].sort((a, b) => a - b).join(','), [ids]);

  useEffect(() => {
    if (!key) {
      setTracks(NO_TRACKS);
      return;
    }
    let cancelled = false;
    invoke<TrackRecord[] | null>('get_library_tracks_by_ids', { trackIds: key.split(',').map(Number) })
      .then((fetched) => {
        if (!cancelled) setTracks(Array.isArray(fetched) ? fetched : NO_TRACKS);
      })
      .catch((e: unknown) => console.warn('Failed to load tracks by id:', errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [key]);

  useEffect(() => subscribeTrackUpdates((updater) => setTracks((prev) => updater(prev))), []);

  return useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);
}
