import type { TrackRecord } from '../types/library';
import type { QueueItem } from '../types/queue';

export function newQueueItemId(): string {
  return `q-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
}

/** The queue item of a library track. */
export function libraryQueueItem(track: TrackRecord, id: string, albumTitle?: string | null): QueueItem {
  return {
    id,
    track_id: track.id,
    uri: track.path,
    title: track.title,
    artist: track.artist,
    album: albumTitle || null,
    duration_ms: track.duration_ms || 0,
  };
}
