import { useLayoutEffect, useRef } from 'react';
import { invoke } from '../api/ipc';
import type { PlaybackStatus } from '../types/playback';
import type { PlaybackQueue, QueueItem } from '../types/queue';
import { fmt } from '../utils/fmt';
import { useAttempt } from './useAttempt';
import { usePlaybackStatusSync, type UsePlaybackStatusSyncOptions } from './usePlaybackStatusSync';
import { useScrobbleTracker, type UseScrobbleTrackerOptions } from './useScrobbleTracker';
import { useSeekAndLoop } from './useSeekAndLoop';
import { useStableCallback } from './useStableCallback';
import { useTrackBookmarks } from './useTrackBookmarks';
import { useVolumeController } from './useVolumeController';

const LOOP_MODES = ['None', 'Queue', 'Track'] as const;

export interface UsePlaybackControllerOptions
  extends UseScrobbleTrackerOptions,
    Pick<
      UsePlaybackStatusSyncOptions,
      'setStatus' | 'setFilePath' | 'setActiveTrackId' | 'updateTracks' | 'setReplaygainStatus' | 'syncQueueFromStatus'
    > {
  status: PlaybackStatus;
  activeTrackId: number | null;
  queue: PlaybackQueue;
  refreshShuffleOrder: () => Promise<void>;
  seekFadeEnabled: boolean;
  instantVolume: boolean;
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
    syncQueueFromStatus,
    refreshShuffleOrder,
    showMessage,
    loc,
  } = options;
  const attempt = useAttempt(options);

  const statusRef = useRef(status);
  useLayoutEffect(() => {
    statusRef.current = status;
  }, [status]);

  const bookmarks = useTrackBookmarks(activeTrackId);
  const { isVolumeInteractingRef, ...volume } = useVolumeController({ ...options, statusRef });
  const { isSeekingRef, enforceSectionLoop, followLoopTrack, ...seekAndLoop } = useSeekAndLoop(options);
  const trackListen = useScrobbleTracker(options);
  const { refreshStatus, restoreActiveTrack } = usePlaybackStatusSync({
    ...options,
    statusRef,
    isSeekingRef,
    isVolumeInteractingRef,
    enforceSectionLoop,
    followLoopTrack,
    trackListen,
  });

  const handlePlayPause = useStableCallback(async () => {
    // The player decides: it knows when the next song is still on its way, and the status
    // here can be a moment old.
    await attempt(() => invoke('play_pause'));
  });

  const handleStop = useStableCallback(async () => {
    await attempt(() => invoke('stop'));
  });

  const showStarted = (item: QueueItem, message: string) => {
    showMessage(fmt(message, item.title));
    if (item.uri) setFilePath(item.uri);
    setActiveTrackId(item.track_id);
  };

  const handleNext = useStableCallback(async () => {
    await attempt(async () => {
      const item = await invoke<QueueItem | null>('play_next');
      if (item) showStarted(item, loc.notifications.nextTrackMsg);
      else showMessage(loc.notifications.queueEndMsg);
    });
  });

  const handlePrevious = useStableCallback(async () => {
    await attempt(async () => {
      const item = await invoke<QueueItem | null>('play_previous');
      if (item) showStarted(item, loc.notifications.prevTrackMsg);
    });
  });

  const handleToggleShuffle = useStableCallback(async () => {
    await attempt(async () => {
      const shuffle = await invoke<boolean>('toggle_shuffle');
      syncQueueFromStatus({ shuffle });
      if (shuffle) await refreshShuffleOrder();
      showMessage(shuffle ? loc.notifications.shuffleOnMsg : loc.notifications.shuffleOffMsg);
    });
  });

  const handleCycleLoopMode = useStableCallback(async () => {
    const mode = LOOP_MODES[(LOOP_MODES.indexOf(queue.loop_mode) + 1) % LOOP_MODES.length];
    const labels = { None: loc.queue.loopNone, Queue: loc.queue.loopQueue, Track: loc.queue.loopTrack };
    await attempt(async () => {
      await invoke('set_loop_mode', { mode });
      syncQueueFromStatus({ loop_mode: mode });
      showMessage(fmt(loc.notifications.loopModeMsg, labels[mode]));
    });
  });

  const handleToggleStopAfterCurrent = useStableCallback(async () => {
    await attempt(async () => {
      const stops = await invoke<boolean>('toggle_stop_after_current');
      setStatus((prev) => ({ ...prev, stop_after_current: stops }));
      showMessage(stops ? loc.notifications.stopAfterCurrentOn : loc.notifications.stopAfterCurrentOff);
    });
  });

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
