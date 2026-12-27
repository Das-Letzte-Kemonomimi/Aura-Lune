import React, { useCallback, useEffect, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { currentVolume, livePlayback } from '../state/livePlayback';
import { clearRecapCache } from '../state/recapCache';
import { shouldCommitStatus } from '../state/statusCommit';
import { stopStaleVisualizer } from '../state/visualizerFeed';
import type { TrackListUpdater } from '../state/trackUpdates';
import type { PlaybackProgress, PlaybackStatus } from '../types/playback';
import type { QueueStatusSyncPayload } from './usePlaybackQueue';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';
import { useVisibleInterval } from './useVisibleInterval';

/** Payload of `auralune://play-recorded`. */
interface PlayRecordedPayload {
  track_id: number;
  play_count: number;
  last_played_at: number | null;
}

/** Without an event for this long, the status is read instead. */
const EVENTS_STOPPED_MS = 3000;

export interface UsePlaybackStatusSyncOptions {
  statusRef: React.RefObject<PlaybackStatus>;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  setFilePath: (path: string) => void;
  setActiveTrackId: React.Dispatch<React.SetStateAction<number | null>>;
  updateTracks: (updater: TrackListUpdater) => void;
  setReplaygainStatus: React.Dispatch<React.SetStateAction<[number, number, boolean]>>;
  onQueueStatusSync?: (payload: QueueStatusSyncPayload) => void;
  isSeekingRef: React.RefObject<boolean>;
  isVolumeInteractingRef: React.RefObject<boolean>;
  enforceSectionLoop: (positionMs: number, state: PlaybackStatus['state']) => void;
  followLoopTrack: (status: PlaybackStatus) => void;
  /** Called with each status of a library track. */
  trackListen: (status: PlaybackStatus, trackId: number) => void;
}

/**
 * Follows the engine. The backend (setup/playback_ticker.rs) emits
 * - `auralune://playback-progress` ~20×/s while playing: the position, which goes to
 *   `livePlayback` without touching the React state,
 * - `auralune://playback-status` when anything else changes, and at least once a second; the
 *   React state is updated only on meaningful changes (`shouldCommitStatus`).
 */
export function usePlaybackStatusSync(options: UsePlaybackStatusSyncOptions) {
  const { statusRef, isSeekingRef, isVolumeInteractingRef, enforceSectionLoop, followLoopTrack, updateTracks } = options;
  const lastAppliedFilePathRef = useRef<string | null>(null);
  const lastAppliedActiveTrackIdRef = useRef<number | null | undefined>(undefined);
  const lastEventAtRef = useRef(0);
  const firstStatusLoggedRef = useRef(false);

  const applyActiveTrackId = (trackId: number | null) => {
    if (lastAppliedActiveTrackIdRef.current === trackId) return;
    lastAppliedActiveTrackIdRef.current = trackId;
    options.setActiveTrackId(trackId);
  };

  const applyStatus = useStableCallback((res: PlaybackStatus) => {
    // "Live" frame: position (unless seeking) and volume (unless dragging).
    const volume = isVolumeInteractingRef.current ? currentVolume(statusRef.current.volume) : res.volume;
    if (isSeekingRef.current) {
      livePlayback.publish({ volume });
    } else {
      livePlayback.publish({ positionMs: res.position_ms, volume });
      statusRef.current = { ...statusRef.current, ...res, volume };
    }

    followLoopTrack(res);
    enforceSectionLoop(res.position_ms, res.state);

    options.setStatus((prev) => {
      // While the listener drags a slider, its local value stays.
      const merged = {
        ...res,
        position_ms: isSeekingRef.current ? prev.position_ms : res.position_ms,
        volume: isVolumeInteractingRef.current ? prev.volume : res.volume,
      };
      return shouldCommitStatus(prev, merged) ? merged : prev;
    });

    const rg = res.replaygain_status;
    if (rg) {
      options.setReplaygainStatus((prev) =>
        prev[0] === rg[0] && prev[1] === rg[1] && prev[2] === rg[2] ? prev : rg,
      );
    }

    if (res.queue_items_revision !== undefined || res.current_index !== undefined) {
      options.onQueueStatusSync?.({
        currentIndex: res.current_index,
        shuffleCursor: res.shuffle_cursor,
        shuffle: res.shuffle,
        loopMode: res.loop_mode,
        itemsRevision: res.queue_items_revision,
      });
    }

    const track = res.current_track;
    if (!track) return;
    if (track.uri && lastAppliedFilePathRef.current !== track.uri) {
      lastAppliedFilePathRef.current = track.uri;
      options.setFilePath(track.uri);
    }
    // Without an id of its own, the song before must not stand in for it.
    applyActiveTrackId(track.track_id || null);
    if (track.track_id) options.trackListen(res, track.track_id);
  });

  // The backend ticker records plays (even with the window hidden) and reports each new one.
  useTauriEvent<PlayRecordedPayload>('auralune://play-recorded', (payload) => {
    clearRecapCache();
    updateTracks((prev) =>
      prev.some((t) => t.id === payload.track_id)
        ? prev.map((t) =>
            t.id === payload.track_id
              ? { ...t, play_count: payload.play_count, last_played_at: payload.last_played_at }
              : t,
          )
        : prev,
    );
  });

  useTauriEvent<PlaybackProgress>('auralune://playback-progress', ({ position_ms: positionMs }) => {
    lastEventAtRef.current = Date.now();
    if (!isSeekingRef.current) {
      livePlayback.publish({ positionMs });
    }
    enforceSectionLoop(positionMs, statusRef.current.state);
  });

  useTauriEvent<PlaybackStatus>('auralune://playback-status', (res) => {
    if (!firstStatusLoggedRef.current) {
      firstStatusLoggedRef.current = true;
      console.info(`[perf] first playback-status event at ${performance.now().toFixed(1)} ms`);
    }
    lastEventAtRef.current = Date.now();
    applyStatus(res);
  });

  const refreshStatus = useCallback(async () => {
    try {
      const res = await invoke<PlaybackStatus>('get_status');
      if (res) applyStatus(res);
    } catch {
      // The backend is still initialising
    }
  }, [applyStatus]);

  /**
   * After a song failed to start: takes the id and path back from the engine, also when it still
   * plays the song that was applied last. Does nothing once `isWanted` says no.
   */
  const restoreActiveTrack = useStableCallback(async (isWanted: () => boolean) => {
    try {
      const res = await invoke<PlaybackStatus | null>('get_status');
      if (!res || !isWanted()) return;
      lastAppliedFilePathRef.current = null;
      lastAppliedActiveTrackIdRef.current = undefined;
      if (!res.current_track) {
        options.setFilePath('');
        options.setActiveTrackId(null);
      }
      applyStatus(res);
    } catch (e: unknown) {
      console.warn('Failed to read the playing song:', errorMessage(e));
    }
  });

  // Start-up: the first status is fetched right away, also when the app starts hidden in the tray.
  useEffect(() => {
    let cancelled = false;
    stopStaleVisualizer();
    invoke<PlaybackStatus>('get_status')
      .then((res) => {
        if (!cancelled && res) applyStatus(res);
      })
      .catch(() => {
        // The backend is still initialising
      });
    return () => {
      cancelled = true;
    };
  }, [applyStatus]);

  // Fallback: if events stop arriving (e.g. an environment without the ticker), the status is
  // polled while the window can be seen.
  useVisibleInterval(() => {
    if (Date.now() - lastEventAtRef.current > EVENTS_STOPPED_MS) void refreshStatus();
  }, 1000);

  return { refreshStatus, restoreActiveTrack };
}
