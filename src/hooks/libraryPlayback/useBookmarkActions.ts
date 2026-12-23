import React from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { currentPositionMs } from '../../state/livePlayback';
import { useStableCallback } from '../useStableCallback';
import { formatTime, formatTimeMs } from '../../utils/timeFormat';
import { fmt } from '../../utils/fmt';
import type { UseLibraryPlaybackActionsOptions } from '../useLibraryPlaybackActions';

type Options = Pick<
  UseLibraryPlaybackActionsOptions,
  | 'activeTrackId'
  | 'status'
  | 'setCurrentBookmark'
  | 'handleSeek'
  | 'showMessage'
  | 'loc'
>;

/** Saves, deletes and jumps to the bookmark of the active track. */
export function useBookmarkActions({
  activeTrackId,
  status,
  setCurrentBookmark,
  handleSeek,
  showMessage,
  loc,
}: Options) {
  // Save a bookmark for the active track
  const handleSaveBookmark = useStableCallback(async () => {
    if (!activeTrackId) {
      showMessage(loc.notifications.firstSelectTrack, true);
      return;
    }
    const positionMs = currentPositionMs(status.position_ms);
    try {
      await invoke('save_bookmark', {
        trackId: activeTrackId,
        positionMs,
      });
      setCurrentBookmark(positionMs);
      showMessage(fmt(loc.notifications.bookmarkSaved, formatTimeMs(positionMs)));
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // Delete a bookmark for the active track
  const handleDeleteBookmark = useStableCallback(async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!activeTrackId) return;
    try {
      await invoke('delete_bookmark', { trackId: activeTrackId });
      setCurrentBookmark(null);
      showMessage(loc.player.bookmarkDeleted);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // Jump to a saved bookmark
  const handleJumpToBookmark = useStableCallback(async (pos: number) => {
    await handleSeek(pos);
    showMessage(fmt(loc.player.bookmarkJump, formatTime(pos)));
  });

  return { handleSaveBookmark, handleDeleteBookmark, handleJumpToBookmark };
}
