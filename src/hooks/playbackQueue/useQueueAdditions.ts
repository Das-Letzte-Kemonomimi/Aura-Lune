import React, { useCallback } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type {
  QueueItem,
  QueueMutationAck,
} from '../../types/queue';
import type { TrackRecord } from '../../types/player';
import { fmt } from '../../utils/fmt';
import type { QueueMirror } from './useQueueMirror';

/** Adds tracks to the end of the queue or right after the current one. */
export function useQueueAdditions({
  queueRef,
  albumsRef,
  tRef,
  pendingMutationsRef,
  notify,
  commitQueue,
  refreshQueue,
  refreshShuffleOrder,
  applyAck,
}: QueueMirror) {
  const addToQueue = useCallback(
    async (item: QueueItem) => {
      const snapshot = queueRef.current;
      const nextItems = [...snapshot.items, item];
      pendingMutationsRef.current += 1;
      commitQueue((prev) => ({
        ...prev,
        items: nextItems,
        current_index: prev.current_index ?? 0,
      }));
      try {
        const ack = await invoke<QueueMutationAck>('add_to_queue', { item });
        if (!applyAck(ack, nextItems.length)) {
          await refreshQueue();
        } else if (queueRef.current.shuffle) {
          void refreshShuffleOrder();
        }
        notify(fmt(tRef.current.notifications.addedToQueueEndMsg, item.title));
      } catch (err: unknown) {
        commitQueue(snapshot);
        notify(fmt(tRef.current.notifications.queueAddError, errorMessage(err)), true);
      } finally {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      }
    },
    [commitQueue, applyAck, refreshQueue, refreshShuffleOrder, notify, tRef.current.notifications.queueAddError, pendingMutationsRef, tRef.current.notifications.addedToQueueEndMsg, queueRef],
  );

  const enqueueNextItem = useCallback(
    async (item: QueueItem, successMessage: string | null) => {
      const snapshot = queueRef.current;
      const insertAt = snapshot.current_index !== null ? snapshot.current_index + 1 : snapshot.items.length;
      const nextItems = snapshot.items.slice();
      nextItems.splice(insertAt, 0, item);
      pendingMutationsRef.current += 1;
      commitQueue((prev) => ({
        ...prev,
        items: nextItems,
        current_index: prev.current_index ?? 0,
      }));
      try {
        const ack = await invoke<QueueMutationAck>('add_next_to_queue', { item });
        // Without a current row (its song was removed and still plays) the backend puts the item where
        // that song sat, which the local mirror cannot know: take the real order.
        const slotUnknown = snapshot.current_index === null && snapshot.items.length > 0;
        if (!applyAck(ack, nextItems.length) || slotUnknown) {
          await refreshQueue();
        } else if (queueRef.current.shuffle) {
          void refreshShuffleOrder();
        }
        if (successMessage) {
          notify(successMessage);
        }
      } catch (err: unknown) {
        commitQueue(snapshot);
        notify(fmt(tRef.current.notifications.queueAddNextError, errorMessage(err)), true);
      } finally {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      }
    },
    [commitQueue, applyAck, refreshQueue, refreshShuffleOrder, notify, tRef.current.notifications.queueAddNextError, pendingMutationsRef, queueRef],
  );

  const addNextToQueue = useCallback(
    async (item: QueueItem) => {
      await enqueueNextItem(item, fmt(tRef.current.notifications.setAsNextTrack, item.title));
    },
    [enqueueNextItem, tRef.current.notifications.setAsNextTrack],
  );

  const setEntireQueue = useCallback(
    async (items: QueueItem[], startIndex = 0) => {
      try {
        await invoke('set_queue', { items, startIndex });
        await refreshQueue();
      } catch (err: unknown) {
        notify(fmt(tRef.current.notifications.queueSetError, errorMessage(err)), true);
      }
    },
    [refreshQueue, notify, tRef.current.notifications.queueSetError],
  );

  const addUrisToQueue = useCallback(
    async (uris: string[]) => {
      if (uris.length === 0) return;
      try {
        await invoke('add_uris_to_queue', { uris });
        await refreshQueue();
        notify(fmt(tRef.current.notifications.loadedTracksToQueueMsg, String(uris.length)));
      } catch (err: unknown) {
        notify(fmt(tRef.current.notifications.queueAddTracksError, errorMessage(err)), true);
      }
    },
    [refreshQueue, notify, tRef.current.notifications.queueAddTracksError, tRef.current.notifications.loadedTracksToQueueMsg],
  );

  const addTrackToQueue = useCallback(
    async (track: TrackRecord, e?: React.MouseEvent) => {
      e?.stopPropagation();
      const matchingAlb =
        track.album_id && albumsRef.current ? albumsRef.current.find((a) => a.id === track.album_id) : null;
      const item: QueueItem = {
        id: `q-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        track_id: track.id,
        uri: track.path,
        title: track.title,
        artist: track.artist,
        album: matchingAlb?.title || null,
        duration_ms: track.duration_ms,
      };
      await addToQueue(item);
    },
    [addToQueue, albumsRef],
  );

  const addItemsToQueue = useCallback(
    async (items: QueueItem[], successMessage?: string) => {
      if (items.length === 0) return;
      try {
        await invoke('add_items_to_queue', { items });
        await refreshQueue();
        if (successMessage) {
          notify(successMessage);
        }
      } catch (err: unknown) {
        notify(fmt(tRef.current.notifications.queueAddError, errorMessage(err)), true);
      }
    },
    [refreshQueue, notify, tRef.current.notifications.queueAddError],
  );

  const addTrackNextToQueue = useCallback(
    async (track: TrackRecord, e?: React.MouseEvent) => {
      e?.stopPropagation();
      const matchingAlb =
        track.album_id && albumsRef.current ? albumsRef.current.find((a) => a.id === track.album_id) : null;
      const item: QueueItem = {
        id: `q-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        track_id: track.id,
        uri: track.path,
        title: track.title,
        artist: track.artist,
        album: matchingAlb?.title || null,
        duration_ms: track.duration_ms,
      };
      await enqueueNextItem(item, fmt(tRef.current.notifications.setAsNextMsg, track.title));
    },
    [enqueueNextItem, albumsRef, tRef.current.notifications.setAsNextMsg],
  );

  const enqueueMixNextTrack = useCallback(
    async (track: TrackRecord) => {
      const matchingAlbum =
        track.album_id && albumsRef.current ? albumsRef.current.find((a) => a.id === track.album_id) : null;
      const queueItem: QueueItem = {
        id: `mix-${track.id}-${Date.now()}`,
        track_id: track.id,
        uri: track.path,
        title: track.title,
        artist: track.artist,
        album: matchingAlbum?.title || null,
        duration_ms: track.duration_ms || 0,
      };
      await enqueueNextItem(queueItem, null);
    },
    [enqueueNextItem, albumsRef],
  );

  return {
    addToQueue,
    addNextToQueue,
    setEntireQueue,
    addUrisToQueue,
    addTrackToQueue,
    addItemsToQueue,
    addTrackNextToQueue,
    enqueueMixNextTrack,
  };
}
