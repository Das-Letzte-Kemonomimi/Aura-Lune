import type { MouseEvent } from 'react';
import { errorMessage, invoke, logFailure } from '../../api/ipc';
import type { TrackRecord } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { useAttempt } from '../useAttempt';
import type { UseLibraryPlaybackActionsOptions } from '../useLibraryPlaybackActions';
import { useStableCallback } from '../useStableCallback';

type Options = Pick<UseLibraryPlaybackActionsOptions, 'updateTracks' | 'setStatsModalTrack' | 'showMessage' | 'loc'>;

/** Ratings, favourites, play counts and the folder of a single track. */
export function useTrackActions({ updateTracks, setStatsModalTrack, showMessage, loc }: Options) {
  const attempt = useAttempt({ showMessage, loc });
  const changeTrack = (trackId: number, change: Partial<TrackRecord>) =>
    updateTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, ...change } : t)));

  const handleResetTrackPlays = useStableCallback(async (trackId: number) => {
    await attempt(async () => {
      await invoke('reset_track_plays', { trackId });
      const neverPlayed = { play_count: 0, last_played_at: null };
      changeTrack(trackId, neverPlayed);
      setStatsModalTrack((shown) => (shown?.id === trackId ? { ...shown, ...neverPlayed } : shown));
      showMessage(loc.notifications.trackStatsReset);
    });
  });

  const handleOpenContainingFolder = useStableCallback(async (rawPath: string, e?: MouseEvent) => {
    e?.stopPropagation();
    if (!rawPath) return;
    try {
      const folder = await invoke<string>('open_containing_folder', { filePath: rawPath });
      showMessage(fmt(loc.notifications.openedFolder, folder));
    } catch (err: unknown) {
      showMessage(fmt(loc.notifications.openFolderError, errorMessage(err)), true);
    }
  });

  /** Sets the star rating (0-5). */
  const handleSetTrackRating = useStableCallback((trackId: number, rating: number) =>
    invoke('set_track_rating', { trackId, rating })
      .then(() => changeTrack(trackId, { rating }))
      .catch(logFailure('Failed to save the track rating')),
  );

  const handleToggleFavorite = useStableCallback((trackId: number, e?: MouseEvent) => {
    e?.stopPropagation();
    return invoke<boolean>('toggle_favorite', { trackId })
      .then((isFavorite) => {
        changeTrack(trackId, { is_favorite: isFavorite });
        showMessage(isFavorite ? loc.notifications.addedFavorite : loc.notifications.removedFavorite);
      })
      .catch(logFailure('Failed to toggle the favourite'));
  });

  return { handleResetTrackPlays, handleOpenContainingFolder, handleSetTrackRating, handleToggleFavorite };
}
