import React, { useCallback } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type {
  PlaybackQueue,
  QueueItem,
  QueueMutationAck,
} from '../../types/queue';
import { fmt } from '../../utils/fmt';
import {
  applyOptimisticRemoveIds,
} from '../../views/player/sections/queue/queueModel';
import type { QueueMirror } from './useQueueMirror';

/** How long the Undo button stays on the toast after a removal. */
const UNDO_WINDOW_MS = 6000;

/** Removes rows from the queue, with an Undo button on the message. */
export function useQueueRemoval({
  queueRef,
  tRef,
  pendingMutationsRef,
  notify,
  commitQueue,
  refreshQueue,
  applyAck,
}: QueueMirror) {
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
    [notify, refreshQueue, queueRef.current.items_revision, tRef.current.queue.undoUnavailable, tRef.current.notifications.queueRemoveError, pendingMutationsRef],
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
    [notify, undoRemoval, tRef.current.queue.undo],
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
    [commitQueue, applyAck, notify, notifyRemoval, queueRef, tRef.current.notifications.trackRemovedFromQueue, tRef.current.notifications.queueRemoveError, pendingMutationsRef],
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
    [commitQueue, applyAck, notify, notifyRemoval, queueRef, tRef.current.notifications.queueRemoveError, tRef.current.queue.removedMultiple, pendingMutationsRef, tRef.current.notifications.trackRemovedFromQueue],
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
  }, [commitQueue, applyAck, notify, notifyRemoval, queueRef, tRef.current.notifications.queueClearError, tRef.current.notifications.queueCleared, pendingMutationsRef]);

  return {
    removeFromQueue,
    removeQueueItems,
    clearQueue,
  };
}
