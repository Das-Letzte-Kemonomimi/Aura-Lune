import { useRef, useState } from 'react';
import { errorMessage, invoke, logFailure } from '../../api/ipc';
import type { PlaybackQueue, QueueMutationAck, QueueShuffleOrderDto } from '../../types/queue';
import { fmt } from '../../utils/fmt';
import type { Messenger } from '../useAttempt';
import { useStableCallback } from '../useStableCallback';

const EMPTY_QUEUE: PlaybackQueue = {
  items: [],
  current_index: null,
  loop_mode: 'None',
  shuffle: false,
  shuffle_order: [],
  shuffle_cursor: 0,
  items_revision: 0,
};

/** What a status says about the queue. */
export type QueueStatus = Partial<Omit<PlaybackQueue, 'items' | 'shuffle_order'>>;

interface QueueEdit {
  /** The queue as it will be, shown before the backend has answered. */
  show: PlaybackQueue;
  send: () => Promise<QueueMutationAck>;
  /** Shown with the reason when the backend refuses. */
  errorText: string;
  /** For an edit whose result only the backend knows: the queue is loaded again. */
  isResultUnknown?: boolean;
}

export type QueueMirror = ReturnType<typeof useQueueMirror>;

/**
 * The local copy of the backend queue. Changes show here first and are confirmed by the backend's
 * acknowledgement; anything unexpected fetches the queue again.
 */
export function useQueueMirror({ showMessage }: Pick<Messenger, 'showMessage'>) {
  const [queue, setQueue] = useState(EMPTY_QUEUE);
  /** The newest queue: several changes can come before React renders one. */
  const queueRef = useRef(queue);
  // Edits still waiting for the backend, so concurrent status ticks don't trigger stale refetches.
  const pendingEditsRef = useRef(0);
  // Edits started so far. A reply to a request sent before the latest one shows the queue without it.
  const editCountRef = useRef(0);
  // The rows may differ from the backend's even when the revisions match.
  const needsReloadRef = useRef(false);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);

  const changeQueue = useStableCallback((change: Partial<PlaybackQueue>) => {
    queueRef.current = { ...queueRef.current, ...change };
    setQueue(queueRef.current);
  });

  const fetchQueue = async () => {
    // Goes round again only when the user edited the queue while a request was on its way.
    for (;;) {
      const editsBefore = editCountRef.current;
      const fetched = await invoke<PlaybackQueue>('get_queue');
      if (editCountRef.current === editsBefore) {
        needsReloadRef.current = false;
        changeQueue(fetched);
        return;
      }
      needsReloadRef.current = true;
      // The last pending edit asks again when it is done.
      if (pendingEditsRef.current > 0) return;
    }
  };

  const refreshQueue = useStableCallback((): Promise<void> => {
    refreshInFlightRef.current ??= fetchQueue()
      .catch(logFailure('Failed to fetch the queue'))
      .finally(() => {
        refreshInFlightRef.current = null;
      });
    return refreshInFlightRef.current;
  });

  /** Shows an edit and sends it. A refused one is taken back and reported. Answers whether it was done. */
  const editQueue = useStableCallback(async ({ show, send, errorText, isResultUnknown = false }: QueueEdit) => {
    const before = queueRef.current;
    pendingEditsRef.current += 1;
    editCountRef.current += 1;
    changeQueue(show);
    try {
      const { item_count: itemCount, ...state } = await send();
      if (isResultUnknown || itemCount !== show.items.length) needsReloadRef.current = true;
      else changeQueue(state);
      return true;
    } catch (e: unknown) {
      changeQueue(before);
      // The rows from before the edit may be out of date by now.
      needsReloadRef.current = true;
      showMessage(fmt(errorText, errorMessage(e)), true);
      return false;
    } finally {
      pendingEditsRef.current -= 1;
      if (pendingEditsRef.current === 0 && needsReloadRef.current) await refreshQueue();
    }
  });

  const refreshShuffleOrder = useStableCallback(async (): Promise<void> => {
    const editsBefore = editCountRef.current;
    const order = await invoke<QueueShuffleOrderDto>('get_queue_shuffle_order').catch(
      logFailure('Failed to fetch shuffle order'),
    );
    if (!order) return;
    const isOutdated = editCountRef.current !== editsBefore;
    if (isOutdated) needsReloadRef.current = true;
    if (!isOutdated && order.items_revision === queueRef.current.items_revision) changeQueue(order);
    else if (!isOutdated || pendingEditsRef.current === 0) await refreshQueue();
  });

  const syncQueueFromStatus = useStableCallback((status: QueueStatus) => {
    if (pendingEditsRef.current > 0) return;
    const shown = queueRef.current;
    const {
      items_revision = shown.items_revision,
      current_index = shown.current_index,
      shuffle_cursor = shown.shuffle_cursor,
      shuffle = shown.shuffle,
      loop_mode = shown.loop_mode,
    } = status;
    if (items_revision !== shown.items_revision || needsReloadRef.current) {
      void refreshQueue();
      return;
    }

    const hasChanged =
      current_index !== shown.current_index ||
      shuffle_cursor !== shown.shuffle_cursor ||
      shuffle !== shown.shuffle ||
      loop_mode !== shown.loop_mode;
    if (hasChanged) {
      const shuffle_order = shuffle ? shown.shuffle_order : [];
      changeQueue({ current_index, shuffle_cursor, shuffle, loop_mode, shuffle_order });
    }
    if (shuffle && shown.shuffle_order.length !== shown.items.length) void refreshShuffleOrder();
  });

  return { queue, queueRef, changeQueue, editQueue, refreshQueue, refreshShuffleOrder, syncQueueFromStatus };
}
