import React from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { useStableCallback } from '../useStableCallback';
import type { TrackStatsData } from '../../components/modals/TrackStatsModal';
import { fmt } from '../../utils/fmt';
import type { UseLibraryPlaybackActionsOptions } from '../useLibraryPlaybackActions';

type Options = Pick<
  UseLibraryPlaybackActionsOptions,
  | 'updateTracks'
  | 'statsModalTrack'
  | 'setStatsModalTrack'
  | 'showMessage'
  | 'loc'
>;

/** Ratings, favourites, play counts and the folder of a single track. */
export function useTrackActions({
  updateTracks,
  statsModalTrack,
  setStatsModalTrack,
  showMessage,
  loc,
}: Options) {
  // Reset the track's play count
  const handleResetTrackPlays = useStableCallback(async (trackId: number) => {
    try {
      await invoke('reset_track_plays', { trackId });
      updateTracks((prev) =>
        prev.map((t) =>
          t.id === trackId
            ? { ...t, play_count: 0, last_played_at: null }
            : t
        )
      );
      if (statsModalTrack && statsModalTrack.id === trackId) {
        setStatsModalTrack((prev: TrackStatsData | null) => (prev ? { ...prev, play_count: 0, last_played_at: null } : null));
      }
      showMessage(loc.notifications.trackStatsReset);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  // Open the parent folder
  const handleOpenContainingFolder = useStableCallback(async (rawPath: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!rawPath) return;
    try {
      const folder = await invoke<string>('open_containing_folder', { filePath: rawPath });
      showMessage(fmt(loc.notifications.openedFolder, folder));
    } catch (err: unknown) {
      console.error('Failed to open containing folder:', errorMessage(err));
      showMessage(fmt(loc.notifications.openFolderError, errorMessage(err)), true);
    }
  });

  // Set the star rating (0-5)
  const handleSetTrackRating = useStableCallback(async (trackId: number, rating: number) => {
    try {
      await invoke('set_track_rating', { trackId, rating });
      updateTracks((prev) =>
        prev.map((t) => (t.id === trackId ? { ...t, rating } : t))
      );
    } catch (err: unknown) {
      console.error('Failed to save the track rating:', errorMessage(err));
    }
  });

  // Toggle a favourite (Favorites ❤️)
  const handleToggleFavorite = useStableCallback(async (trackId: number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      const isFav = await invoke<boolean>('toggle_favorite', { trackId });
      updateTracks((prev) =>
        prev.map((t) => (t.id === trackId ? { ...t, is_favorite: isFav } : t))
      );
      showMessage(isFav ? loc.notifications.addedFavorite : loc.notifications.removedFavorite);
    } catch (err: unknown) {
      console.error('Failed to toggle the favourite:', errorMessage(err));
    }
  });

  return { handleResetTrackPlays, handleOpenContainingFolder, handleSetTrackRating, handleToggleFavorite };
}
