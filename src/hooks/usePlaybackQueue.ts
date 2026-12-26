import { useCallback } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type {
  QueueItem,
} from '../types/queue';
import type { AlbumRecord } from '../types/player';
import { type Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import type { ToastAction } from './useToasts';

import { useQueueAdditions } from './playbackQueue/useQueueAdditions';
import { useQueueMirror } from './playbackQueue/useQueueMirror';
import { useQueueOrder } from './playbackQueue/useQueueOrder';
import { useQueueRemoval } from './playbackQueue/useQueueRemoval';

export type { QueueStatusSyncPayload } from './playbackQueue/useQueueMirror';

export interface UsePlaybackQueueProps {
  onNotify?: (message: string, isError?: boolean, action?: ToastAction) => void;
  onTrackSelected?: (track: { uri: string; trackId: number | null; title: string }) => void;
  albums?: AlbumRecord[];
  loc?: Translations;
  onPlaylistSaved?: () => Promise<unknown> | unknown;
}

export function usePlaybackQueue(props: UsePlaybackQueueProps = {}) {
  const mirror = useQueueMirror(props);
  const {
    queue,
    queueRef,
    tRef,
    onTrackSelectedRef,
    onPlaylistSavedRef,
    notify,
    commitQueue,
    refreshQueue,
    refreshShuffleOrder,
    syncQueueFromStatus,
  } = mirror;
  const { removeFromQueue, removeQueueItems, clearQueue } = useQueueRemoval(mirror);
  const { moveQueueItem, moveQueueItems, moveShuffleItems, cleanupQueue } = useQueueOrder(mirror);
  const {
    addToQueue,
    addNextToQueue,
    setEntireQueue,
    addUrisToQueue,
    addTrackToQueue,
    addItemsToQueue,
    addTrackNextToQueue,
    enqueueMixNextTrack,
  } = useQueueAdditions(mirror);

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
      // The row did not play: show the playing one again, and drop rows that are gone.
      const revert = async () => {
        commitQueue((prev) => ({
          ...prev,
          current_index: prevIdx,
          shuffle_cursor: prevCursor,
        }));
        await refreshQueue();
      };
      try {
        const item = await invoke<QueueItem | null>('play_queue_index', {
          index: targetIndex,
          expectedId: expectedItem?.id ?? null,
        });
        if (!item) {
          await revert();
          return null;
        }
        if (expectedItem && item.id !== expectedItem.id) {
          await refreshQueue();
        }
        if (onTrackSelectedRef.current) {
          onTrackSelectedRef.current({
            uri: item.uri,
            trackId: item.track_id,
            title: item.title,
          });
        }
        return item;
      } catch (e: unknown) {
        await revert();
        notify(fmt(tRef.current.notifications.queuePlayError, errorMessage(e)), true);
        return null;
      }
    },
    [commitQueue, refreshQueue, notify, onTrackSelectedRef, queueRef, tRef],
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
    [notify, onPlaylistSavedRef, tRef],
  );

  return {
    queue,
    setQueue: commitQueue,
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
