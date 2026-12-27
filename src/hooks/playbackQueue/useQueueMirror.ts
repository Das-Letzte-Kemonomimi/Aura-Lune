import { useState, useCallback, useLayoutEffect, useRef } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type {
  PlaybackQueue,
  QueueMutationAck,
  QueueShuffleOrderDto,
} from '../../types/queue';
import { getTranslations } from '../../i18n';
import type { ToastAction } from '../useToasts';
import type { UsePlaybackQueueProps } from '../usePlaybackQueue';

export interface QueueStatusSyncPayload {
  currentIndex?: number | null;
  shuffleCursor?: number;
  shuffle?: boolean;
  loopMode?: 'None' | 'Track' | 'Queue';
  itemsRevision?: number;
}

export function isAck(val: unknown): val is QueueMutationAck {
  return Boolean(
    val &&
      typeof val === 'object' &&
      'items_revision' in val &&
      typeof (val as QueueMutationAck).items_revision === 'number',
  );
}

export type QueueMirror = ReturnType<typeof useQueueMirror>;

/**
 * The local copy of the backend queue. Changes show here first and are confirmed by the backend's
 * acknowledgement; anything unexpected fetches the queue again.
 */
export function useQueueMirror({ onNotify, onTrackSelected, albums, loc, onPlaylistSaved }: UsePlaybackQueueProps) {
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

  // Edits still waiting for the backend, so concurrent status ticks don't trigger stale refetches.
  const pendingEditsRef = useRef(0);
  // Edits started so far. A reply to a request sent before the latest one shows the queue without it.
  const editCountRef = useRef(0);
  // The rows may differ from the backend's even when the revisions match.
  const needsReloadRef = useRef(false);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);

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
        // Goes round again only when the user edited the queue while a request was on its way.
        for (;;) {
          const editsBefore = editCountRef.current;
          const q = await invoke<PlaybackQueue>('get_queue');
          if (editCountRef.current === editsBefore) {
            needsReloadRef.current = false;
            if (q) commitQueue(q);
            return;
          }
          needsReloadRef.current = true;
          // The last pending edit asks again when it is done.
          if (pendingEditsRef.current > 0) return;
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

  /** Marks the start of an edit; every call needs an `endEdit`. */
  const beginEdit = useCallback(() => {
    pendingEditsRef.current += 1;
    editCountRef.current += 1;
  }, []);

  const endEdit = useCallback(() => {
    pendingEditsRef.current = Math.max(0, pendingEditsRef.current - 1);
    if (pendingEditsRef.current === 0 && needsReloadRef.current) void refreshQueue();
  }, [refreshQueue]);

  /** Takes back a failed edit. The rows from before it may be out of date by now, so they are loaded again. */
  const revertEdit = useCallback(
    (snapshot: PlaybackQueue) => {
      commitQueue(snapshot);
      needsReloadRef.current = true;
    },
    [commitQueue],
  );

  const refreshShuffleOrder = useCallback(async (): Promise<void> => {
    try {
      const editsBefore = editCountRef.current;
      const dto = await invoke<QueueShuffleOrderDto>('get_queue_shuffle_order');
      if (!dto) return;
      if (editCountRef.current !== editsBefore) {
        needsReloadRef.current = true;
        if (pendingEditsRef.current === 0) await refreshQueue();
        return;
      }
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
      if (pendingEditsRef.current > 0) return;
      const cur = queueRef.current;

      const revChanged =
        payload.itemsRevision !== undefined &&
        payload.itemsRevision !== (cur.items_revision ?? 0);

      if (revChanged || needsReloadRef.current) {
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

  return {
    queue,
    queueRef,
    albumsRef,
    tRef,
    onTrackSelectedRef,
    onPlaylistSavedRef,
    beginEdit,
    endEdit,
    revertEdit,
    notify,
    commitQueue,
    refreshQueue,
    refreshShuffleOrder,
    syncQueueFromStatus,
    applyAck,
  };
}
