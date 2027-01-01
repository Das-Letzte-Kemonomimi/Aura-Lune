import type { MouseEvent } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type { TrackRecord } from '../../types/library';
import type { QueueItem, QueueMutationAck } from '../../types/queue';
import { albumsById } from '../../utils/albumLookup';
import { fmt } from '../../utils/fmt';
import { libraryQueueItem, newQueueItemId } from '../../utils/queueItem';
import type { UsePlaybackQueueOptions } from '../usePlaybackQueue';
import { useStableCallback } from '../useStableCallback';
import type { QueueMirror } from './useQueueMirror';

/** Adds tracks to the end of the queue or right after the current one. */
export function useQueueAdditions(
  { queueRef, editQueue, refreshQueue, refreshShuffleOrder }: QueueMirror,
  { albums, showMessage, loc }: UsePlaybackQueueOptions,
) {
  const queueItemFor = (track: TrackRecord, id = newQueueItemId()) => {
    const album = track.album_id === null ? undefined : albumsById(albums).get(track.album_id);
    return libraryQueueItem(track, id, album?.title);
  };

  /** Adds one row and shows it at once. */
  const addRow = async (where: 'end' | 'next', item: QueueItem, message: string | null) => {
    const shown = queueRef.current;
    const { items, current_index: current } = shown;
    const insertAt = where === 'end' || current === null ? items.length : current + 1;
    const isAdded = await editQueue({
      show: { ...shown, items: items.toSpliced(insertAt, 0, item), current_index: current ?? 0 },
      send: () => invoke<QueueMutationAck>(where === 'end' ? 'add_to_queue' : 'add_next_to_queue', { item }),
      errorText: where === 'end' ? loc.notifications.queueAddError : loc.notifications.queueAddNextError,
      // Without a current row (its song was removed and still plays) the backend puts the item where
      // that song sat, which the local mirror cannot know: take the real order.
      isResultUnknown: where === 'next' && current === null && items.length > 0,
    });
    if (!isAdded) return;
    if (queueRef.current.shuffle) void refreshShuffleOrder();
    if (message) showMessage(message);
  };

  /** Adds many rows at once and loads the queue again. */
  const addMany = async (send: () => Promise<unknown>, message: string | undefined, errorText: string) => {
    try {
      await send();
      await refreshQueue();
      if (message) showMessage(message);
    } catch (e: unknown) {
      showMessage(fmt(errorText, errorMessage(e)), true);
    }
  };

  const addTrackToQueue = useStableCallback((track: TrackRecord, e?: MouseEvent) => {
    e?.stopPropagation();
    return addRow('end', queueItemFor(track), fmt(loc.notifications.addedToQueueEndMsg, track.title));
  });

  const addTrackNextToQueue = useStableCallback((track: TrackRecord, e?: MouseEvent) => {
    e?.stopPropagation();
    return addRow('next', queueItemFor(track), fmt(loc.notifications.setAsNextMsg, track.title));
  });

  const enqueueMixNextTrack = useStableCallback((track: TrackRecord) =>
    addRow('next', queueItemFor(track, `mix-${track.id}-${Date.now()}`), null),
  );

  const addUrisToQueue = useStableCallback(async (uris: string[]) => {
    if (uris.length === 0) return;
    await addMany(
      () => invoke('add_uris_to_queue', { uris }),
      fmt(loc.notifications.loadedTracksToQueueMsg, String(uris.length)),
      loc.notifications.queueAddTracksError,
    );
  });

  const addItemsToQueue = useStableCallback(async (items: QueueItem[], message?: string) => {
    if (items.length === 0) return;
    await addMany(() => invoke('add_items_to_queue', { items }), message, loc.notifications.queueAddError);
  });

  return { addTrackToQueue, addTrackNextToQueue, enqueueMixNextTrack, addUrisToQueue, addItemsToQueue };
}
