import React, { useState, useCallback, useLayoutEffect, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type {
  PlaybackQueue,
  QueueCleanupAction,
  QueueItem,
  QueueMutationAck,
  QueueShuffleOrderDto,
} from '../types/queue';
import type { TrackRecord, AlbumRecord } from '../types/player';
import { getTranslations, type Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import type { ToastAction } from './useToasts';
import {
  applyOptimisticMoveItem,
  applyOptimisticMoveItems,
  applyOptimisticMoveShuffleItems,
  applyOptimisticRemoveIds,
} from '../views/player/sections/queue/queueModel';

/** How long the Undo button stays on the toast after a removal. */
const UNDO_WINDOW_MS = 6000;

export interface QueueStatusSyncPayload {
  currentIndex?: number | null;
  shuffleCursor?: number;
  shuffle?: boolean;
  loopMode?: 'None' | 'Track' | 'Queue';
  itemsRevision?: number;
}

export interface UsePlaybackQueueProps {
  onNotify?: (message: string, isError?: boolean, action?: ToastAction) => void;
  onTrackSelected?: (track: { uri: string; trackId: number | null; title: string }) => void;
  albums?: AlbumRecord[];
  loc?: Translations;
  onPlaylistSaved?: () => Promise<unknown> | unknown;
}

function isAck(val: unknown): val is QueueMutationAck {
  return Boolean(
    val &&
      typeof val === 'object' &&
      'items_revision' in val &&
      typeof (val as QueueMutationAck).items_revision === 'number',
  );
}

export function usePlaybackQueue({
  onNotify,
  onTrackSelected,
  albums,
  loc,
  onPlaylistSaved,
}: UsePlaybackQueueProps = {}) {
  const t = loc ?? getTranslations();
  const [queue, setQueue] = useState<PlaybackQueue>({
    items: [],
    current_index: null,
    loop_mode: 'None',
    shuffle: false,
    shuffle_order: [],
    shuffle_cursor: 0,
    items_revision: 0,
  });

  const queueRef = useRef<PlaybackQueue>(queue);
  const albumsRef = useRef(albums);
  const tRef = useRef(t);
  const onTrackSelectedRef = useRef(onTrackSelected);
  const onPlaylistSavedRef = useRef(onPlaylistSaved);

  useLayoutEffect(() => {
    queueRef.current = queue;
    albumsRef.current = albums;
    tRef.current = t;
    onTrackSelectedRef.current = onTrackSelected;
    onPlaylistSavedRef.current = onPlaylistSaved;
  }, [queue, albums, t, onTrackSelected, onPlaylistSaved]);

  // Tracks in-flight optimistic mutations so concurrent status ticks don't trigger stale refetches.
  const pendingMutationsRef = useRef(0);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);

  const [isQueueOpen, setIsQueueOpen] = useState(false);

  const notify = useCallback(
    (msg: string, isError = false, action?: ToastAction) => {
      if (onNotify) {
        onNotify(msg, isError, action);
      }
    },
    [onNotify],
  );

  const commitQueue = useCallback((updater: PlaybackQueue | ((prev: PlaybackQueue) => PlaybackQueue)) => {
    setQueue((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      queueRef.current = next;
      return next;
    });
  }, []);

  const refreshQueue = useCallback(async (): Promise<void> => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }
    const promise = (async () => {
      try {
        const q = await invoke<PlaybackQueue>('get_queue');
        if (q) {
          commitQueue(q);
        }
      } catch (e: unknown) {
        console.warn('Failed to fetch the queue:', errorMessage(e));
      } finally {
        refreshInFlightRef.current = null;
      }
    })();
    refreshInFlightRef.current = promise;
    return promise;
  }, [commitQueue]);

  const refreshShuffleOrder = useCallback(async (): Promise<void> => {
    try {
      const dto = await invoke<QueueShuffleOrderDto>('get_queue_shuffle_order');
      if (!dto) return;
      if (
        queueRef.current.items_revision !== undefined &&
        dto.items_revision !== queueRef.current.items_revision
      ) {
        await refreshQueue();
        return;
      }
      commitQueue((prev) => ({
        ...prev,
        shuffle_order: dto.shuffle_order,
        shuffle_cursor: dto.shuffle_cursor,
        items_revision: dto.items_revision,
      }));
    } catch (e: unknown) {
      console.warn('Failed to fetch shuffle order:', errorMessage(e));
    }
  }, [commitQueue, refreshQueue]);

  const syncQueueFromStatus = useCallback(
    (payload: QueueStatusSyncPayload) => {
      if (pendingMutationsRef.current > 0) return;
      const cur = queueRef.current;

      const revChanged =
        payload.itemsRevision !== undefined &&
        payload.itemsRevision !== (cur.items_revision ?? 0);

      if (revChanged) {
        void refreshQueue();
        return;
      }

      const nextIndex = payload.currentIndex !== undefined ? payload.currentIndex : cur.current_index;
      const nextCursor = payload.shuffleCursor !== undefined ? payload.shuffleCursor : cur.shuffle_cursor;
      const nextShuffle = payload.shuffle !== undefined ? payload.shuffle : cur.shuffle;
      const nextLoop = payload.loopMode !== undefined ? payload.loopMode : cur.loop_mode;

      const scalarChanged =
        nextIndex !== cur.current_index ||
        nextCursor !== cur.shuffle_cursor ||
        nextShuffle !== cur.shuffle ||
        nextLoop !== cur.loop_mode;

      if (scalarChanged) {
        commitQueue((prev) => ({
          ...prev,
          current_index: nextIndex,
          shuffle_cursor: nextCursor,
          shuffle: nextShuffle,
          loop_mode: nextLoop,
          shuffle_order: nextShuffle ? prev.shuffle_order : [],
        }));
      }

      if (nextShuffle && cur.items.length > 0 && cur.shuffle_order.length !== cur.items.length) {
        void refreshShuffleOrder();
      }
    },
    [commitQueue, refreshQueue, refreshShuffleOrder],
  );

  const applyAck = useCallback(
    (ack: unknown, expectedCount?: number) => {
      if (!isAck(ack)) {
        return false;
      }
      if (expectedCount !== undefined && ack.item_count !== expectedCount) {
        void refreshQueue();
        return true;
      }
      commitQueue((prev) => ({
        ...prev,
        items_revision: ack.items_revision,
        current_index: ack.current_index,
        shuffle_cursor: ack.shuffle_cursor,
      }));
      return true;
    },
    [commitQueue, refreshQueue],
  );

  const playQueueIndex = useCallback(
    async (targetIndex: number, expectedItem?: QueueItem | null) => {
      if (targetIndex < 0) return null;
      const prevIdx = queueRef.current.current_index;
      const prevCursor = queueRef.current.shuffle_cursor;
      commitQueue((prev) => {
        const nextCursor =
          prev.shuffle && prev.shuffle_order.length === prev.items.length
            ? Math.max(0, prev.shuffle_order.indexOf(targetIndex))
            : prev.shuffle_cursor;
        return {
          ...prev,
          current_index: targetIndex,
          shuffle_cursor: nextCursor,
        };
      });
      try {
        const item = await invoke<QueueItem | null>('play_queue_index', {
          index: targetIndex,
          expectedId: expectedItem?.id ?? null,
        });
        if (item && expectedItem && item.id !== expectedItem.id) {
          await refreshQueue();
        }
        if (item && onTrackSelectedRef.current) {
          onTrackSelectedRef.current({
            uri: item.uri,
            trackId: item.track_id,
            title: item.title,
          });
        }
        return item;
      } catch (e: unknown) {
        commitQueue((prev) => ({
          ...prev,
          current_index: prevIdx,
          shuffle_cursor: prevCursor,
        }));
        notify(fmt(tRef.current.notifications.queuePlayError, errorMessage(e)), true);
        return null;
      }
    },
    [commitQueue, refreshQueue, notify],
  );

  /** Puts back the rows of `snapshot` unless the queue changed after the removal that offered the undo. */
  const undoRemoval = useCallback(
    async (snapshot: QueueItem[], revisionAfter: number | undefined) => {
      if (queueRef.current.items_revision !== revisionAfter) {
        notify(tRef.current.queue.undoUnavailable, true);
        return;
      }
      pendingMutationsRef.current += 1;
      try {
        await invoke<QueueMutationAck>('restore_queue_items', { items: snapshot });
        await refreshQueue();
      } catch (e: unknown) {
        notify(fmt(tRef.current.notifications.queueRemoveError, errorMessage(e)), true);
      } finally {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      }
    },
    [notify, refreshQueue],
  );

  /** A message about a removal, with an Undo button while the rows are still known. */
  const notifyRemoval = useCallback(
    (message: string, snapshot: PlaybackQueue, revisionAfter: number) => {
      if (snapshot.items.length === 0) {
        notify(message);
        return;
      }
      notify(message, false, {
        label: tRef.current.queue.undo,
        onClick: () => void undoRemoval(snapshot.items, revisionAfter),
        durationMs: UNDO_WINDOW_MS,
      });
    },
    [notify, undoRemoval],
  );

  const removeFromQueue = useCallback(
    async (id: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (!id) return;
      const snapshot = queueRef.current;
      const optimistic = applyOptimisticRemoveIds(snapshot, new Set([id]));
      pendingMutationsRef.current += 1;
      commitQueue(optimistic);
      try {
        const ack = await invoke<QueueMutationAck>('remove_from_queue', { id });
        applyAck(ack, optimistic.items.length);
        notifyRemoval(tRef.current.notifications.trackRemovedFromQueue, snapshot, ack.items_revision);
      } catch (err: unknown) {
        commitQueue(snapshot);
        notify(fmt(tRef.current.notifications.queueRemoveError, errorMessage(err)), true);
      } finally {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      }
    },
    [commitQueue, applyAck, notify, notifyRemoval],
  );

  const removeQueueItems = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      const snapshot = queueRef.current;
      const idSet = new Set(ids);
      const optimistic = applyOptimisticRemoveIds(snapshot, idSet);
      const removedCount = snapshot.items.length - optimistic.items.length;
      if (removedCount === 0) return;

      pendingMutationsRef.current += 1;
      commitQueue(optimistic);
      try {
        const ack = await invoke<QueueMutationAck>('remove_queue_items', { ids });
        applyAck(ack, optimistic.items.length);
        notifyRemoval(
          removedCount === 1
            ? tRef.current.notifications.trackRemovedFromQueue
            : fmt(tRef.current.queue.removedMultiple, String(removedCount)),
          snapshot,
          ack.items_revision,
        );
      } catch (err: unknown) {
        commitQueue(snapshot);
        notify(fmt(tRef.current.notifications.queueRemoveError, errorMessage(err)), true);
      } finally {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      }
    },
    [commitQueue, applyAck, notify, notifyRemoval],
  );

  const moveQueueItem = useCallback(
    async (fromIdx: number, toIdx: number, e?: React.MouseEvent) => {
      e?.stopPropagation();
      const snapshot = queueRef.current;
      if (fromIdx === toIdx) return;
      if (fromIdx < 0 || toIdx < 0) return;
      if (fromIdx >= snapshot.items.length || toIdx >= snapshot.items.length) return;

      const optimistic = applyOptimisticMoveItem(snapshot, fromIdx, toIdx);
      pendingMutationsRef.current += 1;
      commitQueue(optimistic);
      try {
        const ack = await invoke<QueueMutationAck>('reorder_queue', { fromIdx, toIdx });
        applyAck(ack, optimistic.items.length);
      } catch (err: unknown) {
        commitQueue(snapshot);
        notify(fmt(tRef.current.notifications.queueReorderError, errorMessage(err)), true);
      } finally {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      }
    },
    [commitQueue, applyAck, notify],
  );

  const moveQueueItems = useCallback(
    async (fromIndices: number[], insertSlot: number) => {
      const snapshot = queueRef.current;
      if (fromIndices.length === 0) return;
      const optimistic = applyOptimisticMoveItems(snapshot, fromIndices, insertSlot);
      if (optimistic === snapshot) return;

      pendingMutationsRef.current += 1;
      commitQueue(optimistic);
      try {
        const ack = await invoke<QueueMutationAck>('move_queue_items', { fromIndices, insertSlot });
        applyAck(ack, optimistic.items.length);
      } catch (err: unknown) {
        commitQueue(snapshot);
        notify(fmt(tRef.current.notifications.queueReorderError, errorMessage(err)), true);
      } finally {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      }
    },
    [commitQueue, applyAck, notify],
  );

  const moveShuffleItems = useCallback(
    async (fromPositions: number[], insertSlot: number) => {
      const snapshot = queueRef.current;
      if (fromPositions.length === 0) return;
      const optimistic = applyOptimisticMoveShuffleItems(snapshot, fromPositions, insertSlot);
      if (optimistic === snapshot) return;

      pendingMutationsRef.current += 1;
      commitQueue(optimistic);
      try {
        const ack = await invoke<QueueMutationAck>('move_shuffle_items', { fromPositions, insertSlot });
        applyAck(ack, optimistic.items.length);
      } catch (err: unknown) {
        commitQueue(snapshot);
        notify(fmt(tRef.current.notifications.queueReorderError, errorMessage(err)), true);
      } finally {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      }
    },
    [commitQueue, applyAck, notify],
  );

  const cleanupQueue = useCallback(
    async (action: QueueCleanupAction) => {
      pendingMutationsRef.current += 1;
      try {
        const ack = await invoke<QueueMutationAck>('cleanup_queue', { action });
        await refreshQueue();
        if (isAck(ack)) {
          commitQueue((prev) => ({ ...prev, items_revision: ack.items_revision }));
        }
      } catch (err: unknown) {
        notify(fmt(tRef.current.notifications.queueReorderError, errorMessage(err)), true);
      } finally {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      }
    },
    [refreshQueue, commitQueue, notify],
  );

  const clearQueue = useCallback(async () => {
    const snapshot = queueRef.current;
    pendingMutationsRef.current += 1;
    commitQueue((prev) => ({
      ...prev,
      items: [],
      current_index: null,
      shuffle_order: [],
      shuffle_cursor: 0,
    }));
    try {
      const ack = await invoke<QueueMutationAck>('clear_queue');
      applyAck(ack, 0);
      notifyRemoval(tRef.current.notifications.queueCleared, snapshot, ack.items_revision);
    } catch (e: unknown) {
      commitQueue(snapshot);
      notify(fmt(tRef.current.notifications.queueClearError, errorMessage(e)), true);
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
    }
  }, [commitQueue, applyAck, notify, notifyRemoval]);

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
    [commitQueue, applyAck, refreshQueue, refreshShuffleOrder, notify],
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
    [commitQueue, applyAck, refreshQueue, refreshShuffleOrder, notify],
  );

  const addNextToQueue = useCallback(
    async (item: QueueItem) => {
      await enqueueNextItem(item, fmt(tRef.current.notifications.setAsNextTrack, item.title));
    },
    [enqueueNextItem],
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
    [refreshQueue, notify],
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
    [refreshQueue, notify],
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
    [addToQueue],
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
    [refreshQueue, notify],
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
    [enqueueNextItem],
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
    [enqueueNextItem],
  );

  const confirmSaveQueueAsPlaylist = useCallback(
    async (name: string) => {
      try {
        await invoke('save_queue_as_playlist', { name });
        if (onPlaylistSavedRef.current) {
          await onPlaylistSavedRef.current();
        }
        notify(fmt(tRef.current.queue.savedToPlaylist, name));
      } catch (err: unknown) {
        notify(fmt(tRef.current.notifications.queueSavePlaylistError, errorMessage(err)), true);
      }
    },
    [notify],
  );

  return {
    queue,
    setQueue: commitQueue,
    isQueueOpen,
    setIsQueueOpen,
    refreshQueue,
    refreshShuffleOrder,
    syncQueueFromStatus,
    playQueueIndex,
    removeFromQueue,
    removeQueueItems,
    moveQueueItem,
    moveQueueItems,
    moveShuffleItems,
    cleanupQueue,
    clearQueue,
    addToQueue,
    addNextToQueue,
    setEntireQueue,
    addUrisToQueue,
    addTrackToQueue,
    addTrackNextToQueue,
    enqueueMixNextTrack,
    addItemsToQueue,
    confirmSaveQueueAsPlaylist,
  };
}
