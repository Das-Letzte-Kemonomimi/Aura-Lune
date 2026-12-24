import type { TrackRecord } from '../types/library';

export type TrackListUpdater = (prev: TrackRecord[]) => TrackRecord[];
type Listener = (updater: TrackListUpdater) => void;

const listeners = new Set<Listener>();

/** Notifies mounted views that hold fetched tracks (Now Playing, album detail, playlists) of a single-track patch. */
export function broadcastTrackUpdate(updater: TrackListUpdater): void {
  for (const listener of listeners) listener(updater);
}

/** Subscribes to single-track updates (favourite, rating, play count, key/BPM, ReplayGain). */
export function subscribeTrackUpdates(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
