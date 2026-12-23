import React, { useCallback, useEffect, useRef } from 'react';
import { invoke } from '../api/ipc';
import { currentVolume, livePlayback, syncSpectrumEnabled } from '../state/livePlayback';
import { clearRecapCache } from '../state/recapCache';
import { shouldCommitStatus } from '../state/statusCommit';
import type { PlaybackProgress, PlaybackStatus } from '../types/playback';
import type { TrackRecord } from '../types/library';
import { isProviderUri } from '../utils/providerUri';
import { isStreamUri } from '../utils/radioStation';
import type { QueueStatusSyncPayload } from './usePlaybackQueue';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';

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
  setTracks: React.Dispatch<React.SetStateAction<TrackRecord[]>>;
  setReplaygainStatus: React.Dispatch<React.SetStateAction<[number, number, boolean]>>;
  onQueueStatusSync?: (payload: QueueStatusSyncPayload) => void;
  isSeekingRef: React.RefObject<boolean>;
  isVolumeInteractingRef: React.RefObject<boolean>;
  enforceSectionLoop: (positionMs: number, state: PlaybackStatus['state']) => void;
  followLoopTrack: (track: PlaybackStatus['current_track']) => void;
  /** Called with each status of a library track. */
  trackListen: (status: PlaybackStatus, trackId: number) => void;
}

/**
 * Follows the engine. The backend (setup/playback_ticker.rs) emits
 * - `auralune://playback-progress` ~20×/s while playing: position and spectrum, which go to
 *   `livePlayback` without touching the React state,
 * - `auralune://playback-status` when anything else changes, and at least once a second; the
 *   React state is updated only on meaningful changes (`shouldCommitStatus`).
 */
export function usePlaybackStatusSync(options: UsePlaybackStatusSyncOptions) {
  const { statusRef, isSeekingRef, isVolumeInteractingRef, enforceSectionLoop, followLoopTrack, setTracks } = options;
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
    // "Live" frame: position (unless seeking), spectrum, and volume (unless dragging).
    const volume = isVolumeInteractingRef.current ? currentVolume(statusRef.current.volume) : res.volume;
    if (isSeekingRef.current) {
      livePlayback.publish({ spectrum: res.spectrum, volume });
    } else {
      livePlayback.publish({ positionMs: res.position_ms, spectrum: res.spectrum, volume });
      statusRef.current = { ...statusRef.current, ...res, volume };
    }

    followLoopTrack(res.current_track);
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
    if (track.track_id) {
      applyActiveTrackId(track.track_id);
      options.trackListen(res, track.track_id);
    } else if (isStreamUri(track.uri) || isProviderUri(track.uri)) {
      applyActiveTrackId(null);
    }
  });

  // The backend ticker records plays (even with the window hidden) and reports each new one.
  useTauriEvent<PlayRecordedPayload>('auralune://play-recorded', (payload) => {
    clearRecapCache();
    setTracks((prev) =>
      prev.map((t) =>
        t.id === payload.track_id
          ? { ...t, play_count: payload.play_count, last_played_at: payload.last_played_at }
          : t
      )
    );
  });

  useTauriEvent<PlaybackProgress>('auralune://playback-progress', ({ position_ms: positionMs, spectrum }) => {
    lastEventAtRef.current = Date.now();
    if (isSeekingRef.current) {
      livePlayback.publish({ spectrum });
    } else {
      livePlayback.publish({ positionMs, spectrum });
      statusRef.current = { ...statusRef.current, position_ms: positionMs };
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

  // Start-up and fallback: the first status is fetched right away; if events stop
  // arriving (e.g. an environment without the ticker), the status is polled while visible.
  useEffect(() => {
    let cancelled = false;
    syncSpectrumEnabled();
    const fetchOnce = () => {
      invoke<PlaybackStatus>('get_status')
        .then((res) => {
          if (!cancelled && res) applyStatus(res);
        })
        .catch(() => {
          // The backend is still initialising
        });
    };
    fetchOnce();
    const watchdog = setInterval(() => {
      if (!document.hidden && Date.now() - lastEventAtRef.current > EVENTS_STOPPED_MS) fetchOnce();
    }, 1000);
    return () => {
      cancelled = true;
      clearInterval(watchdog);
    };
  }, [applyStatus]);

  return { refreshStatus };
}
