import { useEffect, useMemo, useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import { subscribeTrackUpdates } from '../state/trackUpdates';
import type { TrackRecord } from '../types/library';
import { useLoad } from './useLoad';

/** Loads the library tracks with these ids and keeps them up to date (favourites, ratings, play counts). */
export function useTracksById(ids: readonly number[]): ReadonlyMap<number, TrackRecord> {
  const [tracks, setTracks] = useState<TrackRecord[]>([]);
  const trackIds = useMemo(() => [...new Set(ids)].toSorted((a, b) => a - b), [ids]);
  useLoad(
    trackIds.join(','),
    async () => (trackIds.length > 0 ? invoke<TrackRecord[]>('get_library_tracks_by_ids', { trackIds }) : []),
    setTracks,
    logFailure('Failed to load tracks by id'),
  );
  useEffect(() => subscribeTrackUpdates((updater) => setTracks((prev) => updater(prev))), []);

  return useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);
}
