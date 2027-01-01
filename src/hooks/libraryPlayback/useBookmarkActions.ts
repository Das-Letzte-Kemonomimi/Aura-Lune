import type { MouseEvent } from 'react';
import { invoke } from '../../api/ipc';
import { currentPositionMs } from '../../state/livePlayback';
import { formatTimeMs } from '../../utils/timeFormat';
import { fmt } from '../../utils/fmt';
import { useAttempt } from '../useAttempt';
import type { UseLibraryPlaybackActionsOptions } from '../useLibraryPlaybackActions';
import { useStableCallback } from '../useStableCallback';

type Options = Pick<
  UseLibraryPlaybackActionsOptions,
  'activeTrackId' | 'status' | 'setCurrentBookmark' | 'showMessage' | 'loc'
>;

/** Saves and deletes the bookmark of the active track. */
export function useBookmarkActions({
  activeTrackId,
  status,
  setCurrentBookmark,
  showMessage,
  loc,
}: Options) {
  const attempt = useAttempt({ showMessage, loc });

  const handleSaveBookmark = useStableCallback(async () => {
    if (!activeTrackId) {
      showMessage(loc.notifications.firstSelectTrack, true);
      return;
    }
    const positionMs = currentPositionMs(status.position_ms);
    await attempt(async () => {
      await invoke('save_bookmark', { trackId: activeTrackId, positionMs });
      setCurrentBookmark(positionMs);
      showMessage(fmt(loc.notifications.bookmarkSaved, formatTimeMs(positionMs)));
    });
  });

  const handleDeleteBookmark = useStableCallback(async (e?: MouseEvent) => {
    e?.stopPropagation();
    if (!activeTrackId) return;
    await attempt(async () => {
      await invoke('delete_bookmark', { trackId: activeTrackId });
      setCurrentBookmark(null);
      showMessage(loc.player.bookmarkDeleted);
    });
  });

  return { handleSaveBookmark, handleDeleteBookmark };
}
