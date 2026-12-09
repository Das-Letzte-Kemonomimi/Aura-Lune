import { useCallback } from 'react';
import { errorMessage } from '../api/ipc';
import { setSetting } from '../api/settings';
import type { PlaybackStatus } from '../types/playback';
import type { PlaybackQueue } from '../types/queue';
import type { TrackRecord, AlbumRecord } from '../types/library';
import type { Translations } from '../i18n';
import { parseBoolean, usePersistedState } from './usePersistedState';

export interface UseInfinityQueueOptions {
  status?: PlaybackStatus;
  queue?: PlaybackQueue;
  currentPlayingTrack?: TrackRecord | null;
  tracks?: TrackRecord[];
  albums?: AlbumRecord[];
  refreshQueue?: () => Promise<void>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/**
 * Exposes the toolbar Auto-DJ / Infinity Queue toggle backed by the Rust backend `AutoplayFiller`
 * (`src-tauri/src/setup/autoplay.rs`) so queue filling runs in a single place without races.
 */
export function useInfinityQueue({
  showMessage,
  loc,
}: UseInfinityQueueOptions) {
  const [infinityQueue, setInfinityQueue] = usePersistedState<boolean>('auralune_infinity_queue', false, {
    parse: parseBoolean,
  });

  const handleToggleInfinityQueue = useCallback(() => {
    const next = !infinityQueue;
    setInfinityQueue(next);
    if (next) {
      setSetting('autoplay_enabled', 'true').catch((err: unknown) =>
        console.warn('Failed to enable backend autoplay for Infinity Queue:', errorMessage(err)),
      );
    }
    showMessage(
      next
        ? loc.notifications.infinityQueueActive
        : loc.notifications.infinityQueueDisabled,
    );
  }, [
    infinityQueue,
    loc.notifications.infinityQueueActive,
    loc.notifications.infinityQueueDisabled,
    setInfinityQueue,
    showMessage,
  ]);

  return {
    infinityQueue,
    setInfinityQueue,
    handleToggleInfinityQueue,
  };
}
