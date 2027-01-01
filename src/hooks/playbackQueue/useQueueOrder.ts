import type { MouseEvent } from 'react';
import { invoke, type CommandName } from '../../api/ipc';
import type { PlaybackQueue, QueueCleanupAction, QueueMutationAck } from '../../types/queue';
import {
  applyOptimisticMoveItem,
  applyOptimisticMoveItems,
  applyOptimisticMoveShuffleItems,
} from '../../views/player/sections/queue/queueModel';
import type { UsePlaybackQueueOptions } from '../usePlaybackQueue';
import { useStableCallback } from '../useStableCallback';
import type { QueueMirror } from './useQueueMirror';

/** Reorders and cleans up the queue. */
export function useQueueOrder({ queueRef, editQueue }: QueueMirror, { loc }: UsePlaybackQueueOptions) {
  const errorText = loc.notifications.queueReorderError;

  const move = async (show: PlaybackQueue, command: CommandName, args: Record<string, unknown>) => {
    if (show === queueRef.current) return;
    await editQueue({ show, send: () => invoke<QueueMutationAck>(command, args), errorText });
  };

  const moveQueueItem = useStableCallback((fromIdx: number, toIdx: number, e?: MouseEvent) => {
    e?.stopPropagation();
    return move(applyOptimisticMoveItem(queueRef.current, fromIdx, toIdx), 'reorder_queue', { fromIdx, toIdx });
  });

  const moveQueueItems = useStableCallback((fromIndices: number[], insertSlot: number) =>
    move(applyOptimisticMoveItems(queueRef.current, fromIndices, insertSlot), 'move_queue_items', {
      fromIndices,
      insertSlot,
    }),
  );

  const moveShuffleItems = useStableCallback((fromPositions: number[], insertSlot: number) =>
    move(applyOptimisticMoveShuffleItems(queueRef.current, fromPositions, insertSlot), 'move_shuffle_items', {
      fromPositions,
      insertSlot,
    }),
  );

  const cleanupQueue = useStableCallback(async (action: QueueCleanupAction) => {
    await editQueue({
      show: queueRef.current,
      send: () => invoke<QueueMutationAck>('cleanup_queue', { action }),
      errorText,
      isResultUnknown: true,
    });
  });

  return { moveQueueItem, moveQueueItems, moveShuffleItems, cleanupQueue };
}
