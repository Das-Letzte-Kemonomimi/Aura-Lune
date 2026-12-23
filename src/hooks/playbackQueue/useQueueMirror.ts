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

  // Tracks in-flight optimistic mutations so concurrent status ticks don't trigger stale refetches.
  const pendingMutationsRef = useRef(0);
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

  return {
    queue,
    queueRef,
    albumsRef,
    tRef,
    onTrackSelectedRef,
    onPlaylistSavedRef,
    pendingMutationsRef,
    notify,
    commitQueue,
    refreshQueue,
    refreshShuffleOrder,
    syncQueueFromStatus,
    applyAck,
  };
}
