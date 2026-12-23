import { useCallback } from 'react';
import {
  useLibraryState,
  useModalActions,
  useModalState,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesState,
} from '../../../contexts/appContexts';
import { formatTime } from '../../../utils/timeFormat';
import { QueueDrawer } from '../QueueDrawer';

/** The queue as a drawer, for every view but Now Playing. */
export function QueueDrawerHost() {
  const { loc } = usePreferencesState();
  const { isQueueOpen } = useModalState();
  const { setIsQueueOpen, setIsSaveQueueModalOpen } = useModalActions();
  const { queue, status, infinityQueue } = usePlaybackState();
  const { handleToggleInfinityQueue, clearQueue, playQueueIndex, moveQueueItem, removeFromQueue } = usePlaybackActions();
  const { tracks, albums } = useLibraryState();
  const close = useCallback(() => setIsQueueOpen(false), [setIsQueueOpen]);
  const openSaveQueue = useCallback(() => setIsSaveQueueModalOpen(true), [setIsSaveQueueModalOpen]);

  return (
    <QueueDrawer
      isOpen={isQueueOpen}
      onClose={close}
      queue={queue}
      status={status}
      tracks={tracks}
      albums={albums}
      infinityQueue={infinityQueue}
      onToggleInfinityQueue={handleToggleInfinityQueue}
      onClearQueue={clearQueue}
      onPlayQueueIndex={playQueueIndex}
      onMoveQueueItem={moveQueueItem}
      onRemoveFromQueue={removeFromQueue}
      onSaveQueue={openSaveQueue}
      formatTime={formatTime}
      loc={loc}
    />
  );
}
