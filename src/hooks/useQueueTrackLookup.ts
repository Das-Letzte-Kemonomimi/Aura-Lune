import { useEffect, useMemo, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { subscribeTrackUpdates } from '../state/trackUpdates';
import type { AlbumRecord, FoundTrack, TrackRecord } from '../types/library';
import type { QueueItem } from '../types/queue';
import { isProviderUri } from '../utils/providerUri';
import { isStreamUri } from '../utils/radioStation';
import { buildQueueTrackLookup, type QueueTrackLookup } from '../views/player/queueTrackMeta';

/** Queue items without a track id: the library track each uri belongs to. */
type TracksByUri = ReadonlyArray<readonly [uri: string, track: TrackRecord]>;

const NO_TRACKS: TrackRecord[] = [];
const NO_URIS: TracksByUri = [];
const NO_ALBUMS: AlbumRecord[] = [];

async function fetchById(trackIds: number[]): Promise<TrackRecord[]> {
  if (trackIds.length === 0) return NO_TRACKS;
  return (await invoke<TrackRecord[] | null>('get_library_tracks_by_ids', { trackIds })) ?? NO_TRACKS;
}

async function fetchByUri(uris: string[]): Promise<TracksByUri> {
  if (uris.length === 0) return NO_URIS;
  const found = await invoke<Array<FoundTrack | null> | null>('find_library_tracks', { paths: uris });
  return (found ?? []).flatMap((entry, index) => (entry ? [[uris[index], entry.track] as const] : []));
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
  const [tracksById, setTracksById] = useState(NO_TRACKS);
  const [tracksByUri, setTracksByUri] = useState(NO_URIS);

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
    let cancelled = false;
    const warn = (e: unknown) => console.warn('Failed to load the queued tracks:', errorMessage(e));
    // Each on its own: looking for a file on a stalled drive must not hold back the other songs.
    fetchById(trackIds)
      .then((fetched) => {
        if (!cancelled) setTracksById(fetched);
      })
      .catch(warn);
    fetchByUri(uris)
      .then((fetched) => {
        if (!cancelled) setTracksByUri(fetched);
      })
      .catch(warn);
    return () => {
      cancelled = true;
    };
  }, [requestKey, albums]);

  useEffect(
    () =>
      subscribeTrackUpdates((updater) => {
        setTracksById(updater);
        setTracksByUri((prev) => {
          const tracks = new Map(updater(prev.map(([, track]) => track)).map((track) => [track.id, track]));
          return prev.map(([uri, track]) => [uri, tracks.get(track.id) ?? track] as const);
        });
      }),
    [],
  );

  return useMemo(() => {
    const tracks = [...tracksById, ...tracksByUri.map(([, track]) => track)];
    const lookup = buildQueueTrackLookup(tracks, enabled ? albums : NO_ALBUMS);
    for (const [uri, track] of tracksByUri) lookup.trackByPath.set(uri, track);
    return lookup;
  }, [enabled, tracksById, tracksByUri, albums]);
}
