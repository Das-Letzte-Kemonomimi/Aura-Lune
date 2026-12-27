import { errorMessage } from '../api/ipc';
import { setSetting } from '../api/settings';
import type { AlbumPlaybackBehavior } from '../types/playback';

let lastSave: Promise<void> = Promise.resolve();

/**
 * Tells the backend how opened files join the queue. Saves run one after another, so that the
 * start-up sync cannot land after a newer choice.
 */
export function saveAlbumPlaybackMode(mode: AlbumPlaybackBehavior): void {
  lastSave = lastSave
    .then(() => setSetting('album_playback_mode', mode))
    .catch((e: unknown) => console.warn('Failed to save album_playback_mode:', errorMessage(e)));
}
