import { useCallback } from 'react';
import {
  useDspActions,
  useDspState,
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
  const { queue } = usePlaybackState();
  const { autoplayEnabled } = useDspState();
  const { handleToggleAutoplay } = useDspActions();
  const { clearQueue, playQueueIndex, moveQueueItem, removeFromQueue } = usePlaybackActions();
  const { albums } = useLibraryState();
  const close = useCallback(() => setIsQueueOpen(false), [setIsQueueOpen]);
  // The dialog takes the place of the drawer instead of opening over it.
  const openSaveQueue = useCallback(() => {
    close();
    setIsSaveQueueModalOpen(true);
  }, [close, setIsSaveQueueModalOpen]);

  return (
    <QueueDrawer
      isOpen={isQueueOpen}
      onClose={close}
      queue={queue}
      albums={albums}
      infinityQueue={autoplayEnabled}
      onToggleInfinityQueue={handleToggleAutoplay}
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
