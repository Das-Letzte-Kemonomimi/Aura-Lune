import type { MouseEvent } from 'react';
import { invoke } from '../../api/ipc';
import type { PlaybackQueue, QueueItem, QueueMutationAck } from '../../types/queue';
import { fmt } from '../../utils/fmt';
import { applyOptimisticRemoveIds } from '../../views/player/sections/queue/queueModel';
import type { UsePlaybackQueueOptions } from '../usePlaybackQueue';
import { useStableCallback } from '../useStableCallback';
import type { QueueMirror } from './useQueueMirror';

/** How long the Undo button stays on the toast after a removal. */
const UNDO_WINDOW_MS = 6000;

/** Removes rows from the queue, with an Undo button on the message. */
export function useQueueRemoval({ queueRef, editQueue }: QueueMirror, { showMessage, loc }: UsePlaybackQueueOptions) {
  /** Puts back the rows from before a removal, unless the queue changed after it. */
  const undoRemoval = useStableCallback(async (items: QueueItem[], revisionAfter: number | undefined) => {
    if (queueRef.current.items_revision !== revisionAfter) {
      showMessage(loc.queue.undoUnavailable, true);
      return;
    }
    await editQueue({
      show: queueRef.current,
      send: () => invoke<QueueMutationAck>('restore_queue_items', { items }),
      errorText: loc.notifications.queueRemoveError,
      isResultUnknown: true,
    });
  });

  /** Removes rows and says so, with an Undo button when there were any. */
  const remove = async (
    show: PlaybackQueue,
    send: () => Promise<QueueMutationAck>,
    message: string,
    errorText: string = loc.notifications.queueRemoveError,
  ) => {
    const { items } = queueRef.current;
    let revisionAfter: number | undefined;
    const isRemoved = await editQueue({
      show,
      send: async () => {
        const ack = await send();
        revisionAfter = ack.items_revision;
        return ack;
      },
      errorText,
    });
    if (!isRemoved) return;
    const undo = {
      label: loc.queue.undo,
      onClick: () => void undoRemoval(items, revisionAfter),
      durationMs: UNDO_WINDOW_MS,
    };
    showMessage(message, false, items.length > 0 ? undo : undefined);
  };

  const removeFromQueue = useStableCallback((id: string, e?: MouseEvent) => {
    e?.stopPropagation();
    return remove(
      applyOptimisticRemoveIds(queueRef.current, new Set([id])),
      () => invoke<QueueMutationAck>('remove_from_queue', { id }),
      loc.notifications.trackRemovedFromQueue,
    );
  });

  const removeQueueItems = useStableCallback(async (ids: string[]) => {
    const show = applyOptimisticRemoveIds(queueRef.current, new Set(ids));
    const removedCount = queueRef.current.items.length - show.items.length;
    if (removedCount === 0) return;
    await remove(
      show,
      () => invoke<QueueMutationAck>('remove_queue_items', { ids }),
      removedCount === 1
        ? loc.notifications.trackRemovedFromQueue
        : fmt(loc.queue.removedMultiple, String(removedCount)),
    );
  });

  const clearQueue = useStableCallback(() =>
    remove(
      { ...queueRef.current, items: [], current_index: null, shuffle_order: [], shuffle_cursor: 0 },
      () => invoke<QueueMutationAck>('clear_queue'),
      loc.notifications.queueCleared,
      loc.notifications.queueClearError,
    ),
  );

  return { removeFromQueue, removeQueueItems, clearQueue };
}
