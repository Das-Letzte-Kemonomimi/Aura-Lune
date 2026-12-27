import { useCallback, useLayoutEffect, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { PlaybackStatus } from '../types/playback';
import type { PlaybackQueue, QueueItem } from '../types/queue';
import { fmt } from '../utils/fmt';
import type { QueueStatusSyncPayload } from './usePlaybackQueue';
import { usePlaybackStatusSync, type UsePlaybackStatusSyncOptions } from './usePlaybackStatusSync';
import { useScrobbleTracker, type UseScrobbleTrackerOptions } from './useScrobbleTracker';
import { useSeekAndLoop } from './useSeekAndLoop';
import { useTrackBookmarks } from './useTrackBookmarks';
import { useVolumeController } from './useVolumeController';

export { INSTANT_VOLUME_RAMP_MS, VOLUME_SAVE_DEBOUNCE_MS } from './useVolumeController';

export interface UsePlaybackControllerOptions
  extends UseScrobbleTrackerOptions,
    Pick<
      UsePlaybackStatusSyncOptions,
      'setStatus' | 'setFilePath' | 'setActiveTrackId' | 'updateTracks' | 'setReplaygainStatus'
    > {
  status: PlaybackStatus;
  activeTrackId: number | null;
  queue: PlaybackQueue;
  refreshQueue: () => Promise<void>;
  onQueueStatusSync?: (payload: QueueStatusSyncPayload) => void;
  onRefreshShuffleOrder?: () => Promise<void>;
  seekFadeEnabled: boolean;
  instantVolume?: boolean;
}

/** The transport: play, pause, track changes, seeking, the A-B loop, volume and bookmarks. */
export function usePlaybackController(options: UsePlaybackControllerOptions) {
  const {
    status,
    setStatus,
    setFilePath,
    activeTrackId,
    setActiveTrackId,
    queue,
    refreshQueue,
    onQueueStatusSync,
    onRefreshShuffleOrder,
    seekFadeEnabled,
    instantVolume = true,
    updateTracks,
    setReplaygainStatus,
    showMessage,
    loc,
  } = options;

  const statusRef = useRef(status);
  useLayoutEffect(() => {
    statusRef.current = status;
  }, [status]);

  const bookmarks = useTrackBookmarks(activeTrackId);
  const { isVolumeInteractingRef, ...volume } = useVolumeController({ statusRef, instantVolume, showMessage, loc });
  const { isSeekingRef, enforceSectionLoop, followLoopTrack, ...seekAndLoop } = useSeekAndLoop({ seekFadeEnabled, showMessage, loc });
  const trackListen = useScrobbleTracker(options);
  const { refreshStatus, restoreActiveTrack } = usePlaybackStatusSync({
    statusRef,
    setStatus,
    setFilePath,
    setActiveTrackId,
    updateTracks,
    setReplaygainStatus,
    onQueueStatusSync,
    isSeekingRef,
    isVolumeInteractingRef,
    enforceSectionLoop,
    followLoopTrack,
    trackListen,
  });

  const handlePlayPause = useCallback(async () => {
    try {
      // The player decides: it knows when the next song is still on its way, and the status
      // here can be a moment old.
      await invoke('play_pause');
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [showMessage, loc]);

  const handleStop = useCallback(async () => {
    try {
      await invoke('stop');
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [showMessage, loc]);

  const handleNext = useCallback(async () => {
    try {
      const nextItem = await invoke<QueueItem | null>('play_next');
      if (!onQueueStatusSync) {
        await refreshQueue();
      }
      if (nextItem) {
        showMessage(fmt(loc.notifications.nextTrackMsg, nextItem.title));
        if (nextItem.uri) setFilePath(nextItem.uri);
        setActiveTrackId(nextItem.track_id ?? null);
      } else {
        showMessage(loc.notifications.queueEndMsg);
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [onQueueStatusSync, refreshQueue, setFilePath, setActiveTrackId, showMessage, loc]);

  const handlePrevious = useCallback(async () => {
    try {
      const prevItem = await invoke<QueueItem | null>('play_previous');
      if (!onQueueStatusSync) {
        await refreshQueue();
      }
      if (prevItem) {
        showMessage(fmt(loc.notifications.prevTrackMsg, prevItem.title));
        if (prevItem.uri) setFilePath(prevItem.uri);
        setActiveTrackId(prevItem.track_id ?? null);
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [onQueueStatusSync, refreshQueue, setFilePath, setActiveTrackId, showMessage, loc]);

  const handleToggleShuffle = useCallback(async () => {
    try {
      const newShuffle = await invoke<boolean>('toggle_shuffle');
      if (onQueueStatusSync) {
        onQueueStatusSync({ shuffle: newShuffle });
        if (newShuffle && onRefreshShuffleOrder) {
          await onRefreshShuffleOrder();
        }
      } else {
        await refreshQueue();
      }
      showMessage(newShuffle ? loc.notifications.shuffleOnMsg : loc.notifications.shuffleOffMsg);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [onQueueStatusSync, onRefreshShuffleOrder, refreshQueue, showMessage, loc]);

  const handleCycleLoopMode = useCallback(async () => {
    try {
      const modes: ('None' | 'Queue' | 'Track')[] = ['None', 'Queue', 'Track'];
      const currentIdx = modes.indexOf(queue.loop_mode);
      const nextMode = modes[(currentIdx + 1) % modes.length];
      await invoke('set_loop_mode', { mode: nextMode });
      if (onQueueStatusSync) {
        onQueueStatusSync({ loopMode: nextMode });
      } else {
        await refreshQueue();
      }
      const loopLabel =
        nextMode === 'None'
          ? loc.queue.loopNone
          : nextMode === 'Track'
          ? loc.queue.loopTrack
          : loc.queue.loopQueue;
      showMessage(fmt(loc.notifications.loopModeMsg, loopLabel));
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [queue.loop_mode, onQueueStatusSync, refreshQueue, showMessage, loc]);

  const handleToggleStopAfterCurrent = useCallback(async () => {
    try {
      const newVal = await invoke<boolean>('toggle_stop_after_current');
      setStatus((prev) => ({ ...prev, stop_after_current: newVal }));
      if (newVal) {
        showMessage(loc.notifications.stopAfterCurrentOn);
      } else {
        showMessage(loc.notifications.stopAfterCurrentOff);
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [setStatus, showMessage, loc]);

  return {
    ...bookmarks,
    ...volume,
    ...seekAndLoop,
    statusRef,
    refreshStatus,
    restoreActiveTrack,
    handlePlayPause,
    handleStop,
    handleNext,
    handlePrevious,
    handleCycleLoopMode,
    handleToggleShuffle,
    handleToggleStopAfterCurrent,
  };
}
