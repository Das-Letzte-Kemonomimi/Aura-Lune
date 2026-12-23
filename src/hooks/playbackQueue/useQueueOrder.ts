import React, { useCallback } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type {
  QueueCleanupAction,
  QueueMutationAck,
} from '../../types/queue';
import { fmt } from '../../utils/fmt';
import {
  applyOptimisticMoveItem,
  applyOptimisticMoveItems,
  applyOptimisticMoveShuffleItems,
} from '../../views/player/sections/queue/queueModel';
import { isAck, type QueueMirror } from './useQueueMirror';

/** Reorders and cleans up the queue. */
export function useQueueOrder({
  queueRef,
  tRef,
  pendingMutationsRef,
  notify,
  commitQueue,
  refreshQueue,
  applyAck,
}: QueueMirror) {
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
    [commitQueue, applyAck, notify, pendingMutationsRef, queueRef, tRef.current.notifications.queueReorderError],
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
    [commitQueue, applyAck, notify, pendingMutationsRef, queueRef, tRef.current.notifications.queueReorderError],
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
    [commitQueue, applyAck, notify, pendingMutationsRef, queueRef, tRef.current.notifications.queueReorderError],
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
    [refreshQueue, commitQueue, notify, pendingMutationsRef, tRef.current.notifications.queueReorderError],
  );

  return {
    moveQueueItem,
    moveQueueItems,
    moveShuffleItems,
    cleanupQueue,
  };
}
