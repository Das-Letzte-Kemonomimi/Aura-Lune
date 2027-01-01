import { invoke, logFailure } from '../api/ipc';
import { libraryQueueItem, newQueueItemId } from '../utils/queueItem';
import type { DownloadPlaybackActions } from './useDownloadsManager';

/** The window has nowhere to show a message, so a failed command is only logged. */
async function attempt(action: Promise<unknown>): Promise<void> {
  await action.catch(logFailure('Downloads window action failed'));
}

async function loadAndPlay(path: string): Promise<void> {
  const loaded = await invoke<boolean>('load_file', { path });
  // Another file was opened since: `play` would reach that one.
  if (loaded) await invoke('play');
}

function playPath(path: string): void {
  void attempt(loadAndPlay(path));
}

/** Playback actions of the pop-out Downloads window, which has no `AppProviders`. */
export const DOWNLOADS_WINDOW_ACTIONS: DownloadPlaybackActions = {
  onPlayTrack: (track) => playPath(track.path),
  onPlayPath: playPath,
  onAddToQueue: (track) => attempt(invoke('add_uris_to_queue', { uris: [track.path] })),
  onAddTrackNext: (track) => void attempt(invoke('add_next_to_queue', { item: libraryQueueItem(track, newQueueItemId()) })),
  onAddUriToQueue: (path) => attempt(invoke('add_uris_to_queue', { uris: [path] })),
};
