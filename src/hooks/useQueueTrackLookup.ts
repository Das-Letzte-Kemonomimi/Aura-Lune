import { useEffect, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { subscribeTrackUpdates } from '../state/trackUpdates';
import type { AlbumRecord, FoundTrack, TrackRecord } from '../types/library';
import type { QueueItem } from '../types/queue';
import { isProviderUri } from '../utils/providerUri';
import { isStreamUri } from '../utils/radioStation';
import { buildQueueTrackLookup, type QueueTrackLookup } from '../views/player/queueTrackMeta';

interface QueueTracks {
  tracks: TrackRecord[];
  /** Queue items without a track id: the library track each uri belongs to. */
  idByUri: ReadonlyArray<readonly [uri: string, trackId: number]>;
}

const NO_TRACKS: QueueTracks = { tracks: [], idByUri: [] };
const NO_ALBUMS: AlbumRecord[] = [];

async function fetchQueueTracks(trackIds: number[], uris: string[]): Promise<QueueTracks> {
  const [byId, byUri] = await Promise.all([
    trackIds.length > 0 ? invoke<TrackRecord[] | null>('get_library_tracks_by_ids', { trackIds }) : null,
    uris.length > 0 ? invoke<Array<FoundTrack | null> | null>('find_library_tracks', { paths: uris }) : null,
  ]);
  const tracks = [...(byId ?? [])];
  const idByUri: Array<readonly [string, number]> = [];
  byUri?.forEach((found, index) => {
    if (!found) return;
    tracks.push(found.track);
    idByUri.push([uris[index], found.track.id]);
  });
  return { tracks, idByUri };
}

/**
 * The library tracks and albums behind queue items, for `resolveQueueTrackMetaFromLookup`.
 * Fetches only the queued tracks: when the set of items changes, and when `albums` does, which
 * every library reload replaces. Follows favourites, ratings and other single-track updates.
 */
export function useQueueTrackLookup(
  items: readonly QueueItem[],
  albums: AlbumRecord[],
  enabled = true,
): QueueTrackLookup {
  const [queueTracks, setQueueTracks] = useState<QueueTracks>(NO_TRACKS);

  // A key of the set, so that reordering the queue or moving to the next track fetches nothing.
  const requestKey = useMemo(() => {
    const trackIds = new Set<number>();
    const uris = new Set<string>();
    if (enabled) {
      for (const { track_id: trackId, uri } of items) {
        if (trackId != null) trackIds.add(trackId);
        else if (uri && !isProviderUri(uri) && !isStreamUri(uri)) uris.add(uri);
      }
    }
    return JSON.stringify([[...trackIds].sort((a, b) => a - b), [...uris].sort()]);
  }, [enabled, items]);

  useEffect(() => {
    const [trackIds, uris] = JSON.parse(requestKey) as [number[], string[]];
    if (trackIds.length === 0 && uris.length === 0) {
      setQueueTracks(NO_TRACKS);
      return;
    }
    let cancelled = false;
    fetchQueueTracks(trackIds, uris)
      .then((fetched) => {
        if (!cancelled) setQueueTracks(fetched);
      })
      .catch((e: unknown) => console.warn('Failed to load the queued tracks:', errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [requestKey, albums]);

  useEffect(
    () => subscribeTrackUpdates((updater) => setQueueTracks((prev) => ({ ...prev, tracks: updater(prev.tracks) }))),
    [],
  );

  return useMemo(() => {
    const lookup = buildQueueTrackLookup(queueTracks.tracks, enabled ? albums : NO_ALBUMS);
    for (const [uri, trackId] of queueTracks.idByUri) {
      const track = lookup.trackById.get(trackId);
      if (track) lookup.trackByPath.set(uri, track);
    }
    return lookup;
  }, [enabled, queueTracks, albums]);
}
