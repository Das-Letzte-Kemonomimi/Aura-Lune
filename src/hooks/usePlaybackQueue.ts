import { errorMessage, invoke } from '../api/ipc';
import type { AlbumRecord } from '../types/library';
import type { QueueItem } from '../types/queue';
import { fmt } from '../utils/fmt';
import { useQueueAdditions } from './playbackQueue/useQueueAdditions';
import { useQueueMirror } from './playbackQueue/useQueueMirror';
import { useQueueOrder } from './playbackQueue/useQueueOrder';
import { useQueueRemoval } from './playbackQueue/useQueueRemoval';
import type { Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';

export interface UsePlaybackQueueOptions extends Messenger {
  /** Called when a row that the user picked starts to play. */
  onTrackSelected: (item: QueueItem) => void;
  albums: AlbumRecord[];
  onPlaylistSaved: () => Promise<unknown>;
}

export function usePlaybackQueue(options: UsePlaybackQueueOptions) {
  const { onTrackSelected, onPlaylistSaved, showMessage, loc } = options;
  const mirror = useQueueMirror(options);
  const { queue, queueRef, changeQueue, refreshQueue, refreshShuffleOrder, syncQueueFromStatus } = mirror;

  const playQueueIndex = useStableCallback(async (index: number, expectedItem?: QueueItem | null) => {
    if (index < 0) return null;
    const { current_index, shuffle_cursor, shuffle, shuffle_order: order, items } = queueRef.current;
    const isOrderKnown = shuffle && order.length === items.length;
    changeQueue({
      current_index: index,
      shuffle_cursor: isOrderKnown ? Math.max(0, order.indexOf(index)) : shuffle_cursor,
    });
    // The row did not play: show the playing one again, and drop rows that are gone.
    const revert = async () => {
      changeQueue({ current_index, shuffle_cursor });
      await refreshQueue();
    };
    try {
      const item = await invoke<QueueItem | null>('play_queue_index', { index, expectedId: expectedItem?.id ?? null });
      if (!item) {
        await revert();
        return null;
      }
      if (expectedItem && item.id !== expectedItem.id) await refreshQueue();
      onTrackSelected(item);
      return item;
    } catch (e: unknown) {
      await revert();
      showMessage(fmt(loc.notifications.queuePlayError, errorMessage(e)), true);
      return null;
    }
  });

  const confirmSaveQueueAsPlaylist = useStableCallback(async (name: string) => {
    try {
      await invoke('save_queue_as_playlist', { name });
      await onPlaylistSaved();
      showMessage(fmt(loc.queue.savedToPlaylist, name));
    } catch (e: unknown) {
      showMessage(fmt(loc.notifications.queueSavePlaylistError, errorMessage(e)), true);
    }
  });

  return {
    queue,
    refreshQueue,
    refreshShuffleOrder,
    syncQueueFromStatus,
    playQueueIndex,
    confirmSaveQueueAsPlaylist,
    ...useQueueRemoval(mirror, options),
    ...useQueueOrder(mirror, options),
    ...useQueueAdditions(mirror, options),
  };
}
