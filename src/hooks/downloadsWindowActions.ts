import { errorMessage, invoke } from '../api/ipc';
import { libraryQueueItem, newQueueItemId } from '../utils/queueItem';
import type { UseDownloadsManagerOptions } from './useDownloadsManager';

/** The window has nowhere to show a message, so a failed command is only logged. */
function logFailure(action: Promise<unknown>): Promise<void> {
  return action.then(
    () => {},
    (e: unknown) => console.warn('Downloads window action failed:', errorMessage(e)),
  );
}

async function loadAndPlay(path: string): Promise<void> {
  const loaded = await invoke<boolean>('load_file', { path });
  // Another file was opened since: `play` would reach that one.
  if (loaded === false) return;
  await invoke('play');
}

function playPath(path: string): void {
  void logFailure(loadAndPlay(path));
}

/**
 * Playback actions of the pop-out Downloads window, which has no `AppProviders`.
 * A module constant, so `useDownloadsManager` sees the same callbacks on every render.
 */
export const DOWNLOADS_WINDOW_ACTIONS: UseDownloadsManagerOptions = {
  onPlayTrack: (track) => playPath(track.path),
  onPlayPath: playPath,
  onAddToQueue: (track) => void logFailure(invoke('add_uris_to_queue', { uris: [track.path] })),
  onAddTrackNext: (track) => void logFailure(invoke('add_next_to_queue', { item: libraryQueueItem(track, newQueueItemId()) })),
  onAddUriToQueue: (path) => logFailure(invoke('add_uris_to_queue', { uris: [path] })),
};
