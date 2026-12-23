import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { setSetting } from '../api/settings';
import { livePlayback, currentVolume, syncSpectrumEnabled } from '../state/livePlayback';
import { clearRecapCache } from '../state/recapCache';
import { shouldCommitStatus } from '../state/statusCommit';
import { useTauriEvent } from './useTauriEvent';
import type { PlaybackProgress, PlaybackStatus } from '../types/playback';
import type { PlaybackQueue, QueueItem } from '../types/queue';
import type { QueueStatusSyncPayload } from './usePlaybackQueue';
import type { TrackRecord, AlbumRecord } from '../types/library';
import type { TrackBookmarkDto } from '../types/player';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { clampSeekToLoop } from '../utils/abLoop';
import { isProviderUri } from '../utils/providerUri';
import { isStreamUri } from '../utils/radioStation';

/** Payload of `auralune://play-recorded`. */
interface PlayRecordedPayload {
  track_id: number;
  play_count: number;
  last_played_at: number | null;
}

export interface UsePlaybackControllerOptions {
  status: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  setFilePath: (path: string) => void;
  activeTrackId: number | null;
  setActiveTrackId: React.Dispatch<React.SetStateAction<number | null>>;
  queue: PlaybackQueue;
  refreshQueue: () => Promise<void>;
  onQueueStatusSync?: (payload: QueueStatusSyncPayload) => void;
  onRefreshShuffleOrder?: () => Promise<void>;
  seekFadeEnabled: boolean;
  instantVolume?: boolean;
  tracks: TrackRecord[];
  setTracks: React.Dispatch<React.SetStateAction<TrackRecord[]>>;
  albums: AlbumRecord[];
  setReplaygainStatus: React.Dispatch<React.SetStateAction<[number, number, boolean]>>;
  listenbrainzEnabled?: boolean;
  listenbrainzToken?: string;
  scrobbledTrackId?: number | null;
  setScrobbledTrackId?: React.Dispatch<React.SetStateAction<number | null>>;
  lastfmEnabled?: boolean;
  lastfmSessionKey?: string;
  lastfmCustomKey?: string;
  lastfmCustomSecret?: string;
  lastfmScrobbledTrackId?: number | null;
  setLastfmScrobbledTrackId?: React.Dispatch<React.SetStateAction<number | null>>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/** Engine ramp for "instant" volume: short enough to feel immediate, long enough to avoid clicks. */
export const INSTANT_VOLUME_RAMP_MS = 15;
/** The volume is saved this long after the last change, so a drag writes the database once. */
export const VOLUME_SAVE_DEBOUNCE_MS = 750;

export function usePlaybackController({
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
  tracks,
  setTracks,
  albums,
  setReplaygainStatus,
  listenbrainzEnabled = false,
  listenbrainzToken = '',
  scrobbledTrackId = null,
  setScrobbledTrackId,
  lastfmEnabled = false,
  lastfmSessionKey = '',
  lastfmCustomKey = '',
  lastfmCustomSecret = '',
  lastfmScrobbledTrackId = null,
  setLastfmScrobbledTrackId,
  showMessage,
  loc,
}: UsePlaybackControllerOptions) {
  // Volume reference for mute/unmute
  const lastNonZeroVolRef = useRef<number>(1.0);
  const instantVolumeRef = useRef<boolean>(instantVolume);
  useEffect(() => {
    instantVolumeRef.current = instantVolume;
  }, [instantVolume]);
  const smoothVolumeAnimRef = useRef<number | null>(null);

  // User gesture interaction guards to eliminate UI lag & rubberbanding
  const isSeekingRef = useRef<boolean>(false);
  const seekReleaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isVolumeInteractingRef = useRef<boolean>(false);
  const volumeInteractionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeThrottleTimerRef = useRef<number | ReturnType<typeof setTimeout> | null>(null);
  const pendingVolumeRef = useRef<number | null>(null);
  const volumeSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A-B Repeat Loop State
  const [loopPointA, setLoopPointA] = useState<number | null>(null);
  const [loopPointB, setLoopPointB] = useState<number | null>(null);

  // Track Bookmarks State
  const [currentBookmark, setCurrentBookmark] = useState<number | null>(null);
  const [currentTrackBookmarks, setCurrentTrackBookmarks] = useState<TrackBookmarkDto[]>([]);
  const [isBookmarksModalOpen, setIsBookmarksModalOpen] = useState(false);

  // Loop detection & synchronous duplicate-scrobble guards across 50 ms ticks
  const lastTrackPositionMsRef = useRef<number>(0);
  const scrobbledTrackIdRef = useRef<number | null>(scrobbledTrackId);
  const lastfmScrobbledTrackIdRef = useRef<number | null>(lastfmScrobbledTrackId);
  const lastAppliedFilePathRef = useRef<string | null>(null);
  const lastAppliedActiveTrackIdRef = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    scrobbledTrackIdRef.current = scrobbledTrackId;
  }, [scrobbledTrackId]);
  useEffect(() => {
    lastfmScrobbledTrackIdRef.current = lastfmScrobbledTrackId;
  }, [lastfmScrobbledTrackId]);

  const statusRef = useRef(status);
  useLayoutEffect(() => {
    statusRef.current = status;
  }, [status]);

  const pollingDepsRef = useRef({
    tracks,
    albums,
    listenbrainzEnabled,
    listenbrainzToken,
    setScrobbledTrackId,
    lastfmEnabled,
    lastfmSessionKey,
    lastfmCustomKey,
    lastfmCustomSecret,
    setLastfmScrobbledTrackId,
    showMessage,
    loc,
    setStatus,
    setFilePath,
    setActiveTrackId,
    setReplaygainStatus,
    setTracks,
    onQueueStatusSync,
  });

  useEffect(() => {
    pollingDepsRef.current = {
      tracks,
      albums,
      listenbrainzEnabled,
      listenbrainzToken,
      setScrobbledTrackId,
      lastfmEnabled,
      lastfmSessionKey,
      lastfmCustomKey,
      lastfmCustomSecret,
      setLastfmScrobbledTrackId,
      showMessage,
      loc,
      setStatus,
      setFilePath,
      setActiveTrackId,
      setReplaygainStatus,
      setTracks,
      onQueueStatusSync,
    };
  });

  // Clean up volume animation & timers on unmount
  useEffect(() => {
    return () => {
      if (smoothVolumeAnimRef.current) {
        if (typeof cancelAnimationFrame !== 'undefined') {
          cancelAnimationFrame(smoothVolumeAnimRef.current);
        } else {
          clearTimeout(smoothVolumeAnimRef.current);
        }
      }
      if (volumeThrottleTimerRef.current) {
        if (typeof cancelAnimationFrame !== 'undefined') {
          cancelAnimationFrame(volumeThrottleTimerRef.current);
        } else {
          clearTimeout(volumeThrottleTimerRef.current);
        }
      }
      if (volumeInteractionTimerRef.current) {
        clearTimeout(volumeInteractionTimerRef.current);
      }
      // Quitting saves the engine volume anyway (src-tauri/src/setup/shutdown.rs).
      if (volumeSaveTimerRef.current) {
        clearTimeout(volumeSaveTimerRef.current);
      }
    };
  }, []);

  // 1. Playback status: the backend (setup/playback_ticker.rs) emits
  //    - `auralune://playback-progress` ~20×/s while playing: position and spectrum, which go to
  //      `livePlayback` without touching the React state,
  //    - `auralune://playback-status` when anything else changes, and at least once a second; the
  //      React state is updated only on meaningful changes (`shouldCommitStatus`).
  const loopPointsRef = useRef<{ a: number | null; b: number | null }>({ a: null, b: null });
  useEffect(() => {
    loopPointsRef.current = { a: loopPointA, b: loopPointB };
  }, [loopPointA, loopPointB]);
  // The engine has to know, or it moves on to the next track before point B is reached.
  const hasSectionLoop = loopPointA !== null && loopPointB !== null && loopPointB > loopPointA;
  useEffect(() => {
    invoke('set_section_loop', { active: hasSectionLoop }).catch((e: unknown) => {
      console.error('set_section_loop failed:', errorMessage(e));
    });
  }, [hasSectionLoop]);
  const loopSeekPendingRef = useRef(false);
  // Identity of the track the A-B points belong to; they are cleared when it changes.
  const loopTrackKeyRef = useRef<string | null>(null);
  const handleSeekRef = useRef<((val: number) => Promise<void>) | null>(null);
  // Practice mode's hook into the loop: called at point B; `true` means it does the jump itself.
  const loopRestartRef = useRef<((loopStartMs: number) => boolean) | null>(null);
  const lastStatusEventAtRef = useRef(0);
  const firstStatusLoggedRef = useRef(false);

  /** Jumps back to point A at point B. Called with every position (~50 ms accuracy). */
  const enforceSectionLoop = useCallback((positionMs: number, state: PlaybackStatus['state']) => {
    const { a: loopA, b: loopB } = loopPointsRef.current;
    if (loopA === null || loopB === null || loopB <= loopA || state !== 'Playing') return;
    if (positionMs < loopB) {
      loopSeekPendingRef.current = false;
    } else if (!loopSeekPendingRef.current) {
      loopSeekPendingRef.current = true;
      if (!loopRestartRef.current?.(loopA)) handleSeekRef.current?.(loopA);
    }
  }, []);

  const applyProgress = useCallback((progress: PlaybackProgress) => {
    const { position_ms: positionMs, spectrum } = progress;
    if (isSeekingRef.current) {
      livePlayback.publish({ spectrum });
    } else {
      livePlayback.publish({ positionMs, spectrum });
      statusRef.current = { ...statusRef.current, position_ms: positionMs };
    }
    enforceSectionLoop(positionMs, statusRef.current.state);
  }, [enforceSectionLoop]);

  const applyStatus = useCallback((res: PlaybackStatus) => {
    const {
      tracks: currentTracks,
      albums: currentAlbums,
      listenbrainzEnabled: lbEnabled,
      listenbrainzToken: lbToken,
      setScrobbledTrackId: curSetScrobbledTrackId,
      lastfmEnabled: lfEnabled,
      lastfmSessionKey: lfSessionKey,
      lastfmCustomKey: lfCustomKey,
      lastfmCustomSecret: lfCustomSecret,
      setLastfmScrobbledTrackId: curSetLastfmScrobbledTrackId,
      showMessage: curShowMessage,
      loc: curLoc,
      setStatus: curSetStatus,
      setFilePath: curSetFilePath,
      setActiveTrackId: curSetActiveTrackId,
      setReplaygainStatus: curSetReplaygainStatus,
      onQueueStatusSync: curOnQueueStatusSync,
    } = pollingDepsRef.current;

    // "Live" frame: position (unless seeking), spectrum, and volume (unless dragging).
    const liveVol = isVolumeInteractingRef.current
      ? currentVolume(statusRef.current.volume)
      : res.volume;
    if (!isSeekingRef.current) {
      livePlayback.publish({ positionMs: res.position_ms, spectrum: res.spectrum, volume: liveVol });
      statusRef.current = {
        ...statusRef.current,
        ...res,
        volume: liveVol,
      };
    } else {
      livePlayback.publish({ spectrum: res.spectrum, volume: liveVol });
    }

    // A-B points belong to one track: drop them as soon as another track starts.
    const trackKey = res.current_track ? (res.current_track.uri || String(res.current_track.track_id ?? '')) : null;
    if (trackKey) {
      const previousKey = loopTrackKeyRef.current;
      loopTrackKeyRef.current = trackKey;
      if (previousKey !== null && previousKey !== trackKey) {
        loopPointsRef.current = { a: null, b: null };
        loopSeekPendingRef.current = false;
        setLoopPointA(null);
        setLoopPointB(null);
      }
    }

    enforceSectionLoop(res.position_ms, res.state);

    curSetStatus((prev) => {
      // If the user is actively dragging the seek slider, preserve local position
      const targetPosition = isSeekingRef.current ? prev.position_ms : res.position_ms;
      // If the user is actively sliding volume, preserve local volume
      const targetVolume = isVolumeInteractingRef.current ? prev.volume : res.volume;

      const merged = {
        ...res,
        position_ms: targetPosition,
        volume: targetVolume,
      };
      return shouldCommitStatus(prev, merged) ? merged : prev;
    });

    const rg = res.replaygain_status;
    if (rg) {
      curSetReplaygainStatus((prev) =>
        prev[0] === rg[0] && prev[1] === rg[1] && prev[2] === rg[2] ? prev : rg,
      );
    }

    if (
      curOnQueueStatusSync &&
      (res.queue_items_revision !== undefined || res.current_index !== undefined)
    ) {
      curOnQueueStatusSync({
        currentIndex: res.current_index,
        shuffleCursor: res.shuffle_cursor,
        shuffle: res.shuffle,
        loopMode: res.loop_mode,
        itemsRevision: res.queue_items_revision,
      });
    }

    if (res.current_track) {
      if (res.current_track.uri && lastAppliedFilePathRef.current !== res.current_track.uri) {
        lastAppliedFilePathRef.current = res.current_track.uri;
        curSetFilePath(res.current_track.uri);
      }
      if (res.current_track.track_id) {
        const trackId = res.current_track.track_id;
        if (lastAppliedActiveTrackIdRef.current !== trackId) {
          lastAppliedActiveTrackIdRef.current = trackId;
          curSetActiveTrackId(trackId);
        }

        // Loop detection
        if (res.position_ms < 3000 && lastTrackPositionMsRef.current > 5000) {
          scrobbledTrackIdRef.current = null;
          lastfmScrobbledTrackIdRef.current = null;
          if (curSetScrobbledTrackId) curSetScrobbledTrackId(null);
          if (curSetLastfmScrobbledTrackId) curSetLastfmScrobbledTrackId(null);
        }
        lastTrackPositionMsRef.current = res.position_ms;

        // ListenBrainz scrobbler
        if (
          res.state === 'Playing' &&
          lbEnabled &&
          lbToken &&
          scrobbledTrackIdRef.current !== trackId &&
          res.duration_ms &&
          res.duration_ms >= 30000 &&
          res.position_ms >= Math.min(res.duration_ms * 0.5, 240000)
        ) {
          scrobbledTrackIdRef.current = trackId;
          if (curSetScrobbledTrackId) curSetScrobbledTrackId(trackId);
          const currentTrackObj = currentTracks.find((t) => t.id === trackId);
          if (currentTrackObj) {
            const trackAlb = currentTrackObj.album_id
              ? currentAlbums.find((a) => a.id === currentTrackObj.album_id)?.title
              : null;
            invoke('submit_listenbrainz_listen', {
              token: lbToken,
              artist: currentTrackObj.artist,
              title: currentTrackObj.title,
              album: trackAlb || null,
              durationMs: currentTrackObj.duration_ms || null,
              listenedAt: Math.floor(Date.now() / 1000),
            })
              .then(() => {
                curShowMessage(fmt(curLoc.notifications.scrobbledListenbrainz, currentTrackObj.title));
              })
              .catch((e: unknown) => console.warn('Failed to send the scrobble:', errorMessage(e)));
          }
        }

        // Last.fm scrobbler
        if (
          res.state === 'Playing' &&
          lfEnabled &&
          lfSessionKey &&
          lastfmScrobbledTrackIdRef.current !== trackId &&
          res.duration_ms &&
          res.duration_ms >= 30000 &&
          res.position_ms >= Math.min(res.duration_ms * 0.5, 240000)
        ) {
          lastfmScrobbledTrackIdRef.current = trackId;
          if (curSetLastfmScrobbledTrackId) curSetLastfmScrobbledTrackId(trackId);
          const currentTrackObj = currentTracks.find((t) => t.id === trackId);
          if (currentTrackObj) {
            const trackAlb = currentTrackObj.album_id
              ? currentAlbums.find((a) => a.id === currentTrackObj.album_id)?.title
              : null;
            invoke('lastfm_scrobble', {
              request: {
                session_key: lfSessionKey,
                artist: currentTrackObj.artist,
                track: currentTrackObj.title,
                album: trackAlb || null,
                timestamp: Math.floor(Date.now() / 1000),
                duration_sec: currentTrackObj.duration_ms
                  ? Math.round(currentTrackObj.duration_ms / 1000)
                  : null,
                api_key: lfCustomKey.trim() || null,
                api_secret: lfCustomSecret.trim() || null,
              },
            })
              .then(() => {
                curShowMessage(fmt(curLoc.notifications.scrobbledLastfm, currentTrackObj.title));
              })
              .catch((e: unknown) => console.warn('Failed to send the Last.fm scrobble:', errorMessage(e)));
          }
        }
      } else if (
        isStreamUri(res.current_track.uri) ||
        isProviderUri(res.current_track.uri)
      ) {
        if (lastAppliedActiveTrackIdRef.current !== null) {
          lastAppliedActiveTrackIdRef.current = null;
          curSetActiveTrackId(null);
        }
      }
    }
  }, [enforceSectionLoop]);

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

  useTauriEvent<PlaybackProgress>('auralune://playback-progress', (progress) => {
    lastStatusEventAtRef.current = Date.now();
    applyProgress(progress);
  });

  useTauriEvent<PlaybackStatus>('auralune://playback-status', (res) => {
    if (!firstStatusLoggedRef.current) {
      firstStatusLoggedRef.current = true;
      console.info(`[perf] first playback-status event at ${performance.now().toFixed(1)} ms`);
    }
    lastStatusEventAtRef.current = Date.now();
    applyStatus(res);
  });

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
      if (!document.hidden && Date.now() - lastStatusEventAtRef.current > 3000) fetchOnce();
    }, 1000);
    return () => {
      cancelled = true;
      clearInterval(watchdog);
      if (seekReleaseTimerRef.current) clearTimeout(seekReleaseTimerRef.current);
      if (volumeInteractionTimerRef.current) clearTimeout(volumeInteractionTimerRef.current);
      if (volumeThrottleTimerRef.current) clearTimeout(volumeThrottleTimerRef.current);
    };
  }, [applyStatus]);

  // 2. Track Bookmarks sync
  useEffect(() => {
    if (!activeTrackId) {
      setCurrentBookmark(null);
      setCurrentTrackBookmarks([]);
      return;
    }
    let cancelled = false;
    invoke<number | null>('get_bookmark', { trackId: activeTrackId })
      .then((b) => {
        if (!cancelled) setCurrentBookmark(b ?? null);
      })
      .catch(() => {
        if (!cancelled) setCurrentBookmark(null);
      });

    invoke<TrackBookmarkDto[]>('get_track_bookmarks', { trackId: activeTrackId })
      .then((bms) => {
        if (!cancelled) setCurrentTrackBookmarks(bms ?? []);
      })
      .catch(() => {
        if (!cancelled) setCurrentTrackBookmarks([]);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTrackId]);

  const refreshTrackBookmarks = useCallback(() => {
    if (activeTrackId) {
      invoke<TrackBookmarkDto[]>('get_track_bookmarks', { trackId: activeTrackId })
        .then((bms) => setCurrentTrackBookmarks(bms ?? []))
        .catch(() => setCurrentTrackBookmarks([]));
    }
  }, [activeTrackId]);

  // 3. A-B Repeat Loop enforcement & Responsive Seeking
  const handleSeekPreview = useCallback(
    (val: number) => {
      isSeekingRef.current = true;
      if (seekReleaseTimerRef.current) {
        clearTimeout(seekReleaseTimerRef.current);
        seekReleaseTimerRef.current = null;
      }
      livePlayback.publish({ positionMs: val });
    },
    []
  );

  const handleSeekCommit = useCallback(
    async (target: number, fade?: boolean) => {
      // While an A-B loop is active, seeks outside [A, B) snap to A.
      const { a: loopA, b: loopB } = loopPointsRef.current;
      const val = clampSeekToLoop(target, loopA, loopB);
      isSeekingRef.current = true;
      if (seekReleaseTimerRef.current) {
        clearTimeout(seekReleaseTimerRef.current);
      }
      livePlayback.publish({ positionMs: val });
      setStatus((prev) => ({ ...prev, position_ms: val }));
      try {
        const shouldFade = typeof fade === 'boolean' ? fade : seekFadeEnabled;
        await invoke('seek', { positionMs: val, fade: shouldFade });
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      } finally {
        seekReleaseTimerRef.current = setTimeout(() => {
          isSeekingRef.current = false;
          seekReleaseTimerRef.current = null;
        }, 200);
      }
    },
    [setStatus, showMessage, loc, seekFadeEnabled]
  );

  const handleSeek = useCallback(
    async (val: number) => {
      return handleSeekCommit(val, seekFadeEnabled);
    },
    [handleSeekCommit, seekFadeEnabled]
  );

  useEffect(() => {
    handleSeekRef.current = handleSeek;
  }, [handleSeek]);

  // 4. Transport Actions
  const handlePlayPause = useCallback(async () => {
    try {
      if (statusRef.current.state === 'Playing') {
        await invoke('pause');
      } else {
        await invoke('play');
      }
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

  const handleVolumeChange = useCallback(
    (volume: number, immediate = false) => {
      const clamped = Math.max(0, Math.min(1.0, volume));
      const isInstant = instantVolumeRef.current;

      isVolumeInteractingRef.current = true;
      if (volumeInteractionTimerRef.current) {
        clearTimeout(volumeInteractionTimerRef.current);
      }
      volumeInteractionTimerRef.current = setTimeout(() => {
        isVolumeInteractingRef.current = false;
        volumeInteractionTimerRef.current = null;
      }, 400);

      // Persist while running, not only on quit: a crash or a kill keeps the last level.
      if (volumeSaveTimerRef.current) {
        clearTimeout(volumeSaveTimerRef.current);
      }
      volumeSaveTimerRef.current = setTimeout(() => {
        volumeSaveTimerRef.current = null;
        setSetting('playback_volume', String(clamped)).catch((e: unknown) => {
          console.warn('Failed to save the volume:', errorMessage(e));
        });
      }, VOLUME_SAVE_DEBOUNCE_MS);

      // Cancel any ongoing smooth animation to prevent jitter
      if (smoothVolumeAnimRef.current) {
        if (typeof cancelAnimationFrame !== 'undefined') {
          cancelAnimationFrame(smoothVolumeAnimRef.current);
        } else {
          clearTimeout(smoothVolumeAnimRef.current);
        }
        smoothVolumeAnimRef.current = null;
      }

      if (isInstant) {
        // Mode 1: Instant Response (direct IPC & live UI update; commit App state on pointer-up / immediate)
        livePlayback.publish({ volume: clamped });
        statusRef.current = { ...statusRef.current, volume: clamped };
        if (immediate) {
          setStatus((prev) => ({ ...prev, volume: clamped }));
          if (volumeThrottleTimerRef.current) {
            if (typeof cancelAnimationFrame !== 'undefined') {
              cancelAnimationFrame(volumeThrottleTimerRef.current);
            } else {
              clearTimeout(volumeThrottleTimerRef.current);
            }
            volumeThrottleTimerRef.current = null;
          }
          pendingVolumeRef.current = null;
          invoke('set_volume', { volume: clamped, smooth: true, fadeMs: INSTANT_VOLUME_RAMP_MS }).catch((e: unknown) => {
            showMessage(`${loc.common.errorPrefix} ${e}`, true);
          });
          return;
        }

        // Display-synced high-frequency dispatch (0ms initial, coalesced intermediate moves)
        pendingVolumeRef.current = clamped;
        if (!volumeThrottleTimerRef.current) {
          invoke('set_volume', { volume: clamped, smooth: true, fadeMs: INSTANT_VOLUME_RAMP_MS }).catch((e: unknown) => {
            showMessage(`${loc.common.errorPrefix} ${e}`, true);
          });
          const scheduleNext = typeof requestAnimationFrame !== 'undefined'
            ? requestAnimationFrame
            : (cb: () => void) => setTimeout(cb, 16);

          volumeThrottleTimerRef.current = scheduleNext(() => {
            volumeThrottleTimerRef.current = null;
            if (pendingVolumeRef.current !== null && pendingVolumeRef.current !== clamped) {
              const latestVol = pendingVolumeRef.current;
              pendingVolumeRef.current = null;
              invoke('set_volume', { volume: latestVol, smooth: true, fadeMs: INSTANT_VOLUME_RAMP_MS }).catch((e: unknown) => {
                showMessage(`${loc.common.errorPrefix} ${e}`, true);
              });
            }
          });
        }
      } else {
        // Mode 2: Smooth Fade (soft S-curve ramping avoiding digital pops and zipper noise)
        if (immediate) {
          if (volumeThrottleTimerRef.current) {
            if (typeof cancelAnimationFrame !== 'undefined') {
              cancelAnimationFrame(volumeThrottleTimerRef.current);
            } else {
              clearTimeout(volumeThrottleTimerRef.current);
            }
            volumeThrottleTimerRef.current = null;
          }
          pendingVolumeRef.current = null;

          // Backend smoothly ramps over 120ms
          invoke('set_volume', { volume: clamped, smooth: true, fadeMs: 120 }).catch((e: unknown) => {
            showMessage(`${loc.common.errorPrefix} ${e}`, true);
          });

          // Frontend smoothly animates the visual slider via livePlayback (one App commit at end)
          const startVol = currentVolume(statusRef.current.volume);
          const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const duration = 120;

          if (Math.abs(startVol - clamped) > 0.01 && typeof requestAnimationFrame !== 'undefined') {
            const animate = (now: number) => {
              const elapsed = now - startTime;
              const progress = Math.min(1, elapsed / duration);
              // Cosine S-curve easing
              const factor = 0.5 * (1 - Math.cos(Math.PI * progress));
              const currentVal = startVol + (clamped - startVol) * factor;
              livePlayback.publish({ volume: currentVal });
              statusRef.current = { ...statusRef.current, volume: currentVal };
              if (progress < 1) {
                smoothVolumeAnimRef.current = requestAnimationFrame(animate);
              } else {
                livePlayback.publish({ volume: clamped });
                statusRef.current = { ...statusRef.current, volume: clamped };
                setStatus((prev) => ({ ...prev, volume: clamped }));
                smoothVolumeAnimRef.current = null;
              }
            };
            smoothVolumeAnimRef.current = requestAnimationFrame(animate);
          } else {
            livePlayback.publish({ volume: clamped });
            statusRef.current = { ...statusRef.current, volume: clamped };
            setStatus((prev) => ({ ...prev, volume: clamped }));
          }
          return;
        }

        // When dragging in smooth mode, live UI tracks cursor without App re-renders
        livePlayback.publish({ volume: clamped });
        statusRef.current = { ...statusRef.current, volume: clamped };
        pendingVolumeRef.current = clamped;
        if (!volumeThrottleTimerRef.current) {
          invoke('set_volume', { volume: clamped, smooth: true, fadeMs: 60 }).catch((e: unknown) => {
            showMessage(`${loc.common.errorPrefix} ${e}`, true);
          });
          const scheduleNext = typeof requestAnimationFrame !== 'undefined'
            ? requestAnimationFrame
            : (cb: () => void) => setTimeout(cb, 20);

          volumeThrottleTimerRef.current = scheduleNext(() => {
            volumeThrottleTimerRef.current = null;
            if (pendingVolumeRef.current !== null && pendingVolumeRef.current !== clamped) {
              const latestVol = pendingVolumeRef.current;
              pendingVolumeRef.current = null;
              invoke('set_volume', { volume: latestVol, smooth: true, fadeMs: 60 }).catch((e: unknown) => {
                showMessage(`${loc.common.errorPrefix} ${e}`, true);
              });
            }
          });
        }
      }
    },
    [setStatus, showMessage, loc]
  );

  const handleToggleMute = useCallback(() => {
    const currentVol = currentVolume(statusRef.current.volume);
    if (currentVol > 0) {
      lastNonZeroVolRef.current = currentVol;
      handleVolumeChange(0, true);
    } else {
      handleVolumeChange(lastNonZeroVolRef.current || 1.0, true);
    }
  }, [handleVolumeChange]);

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
      showMessage(`${loc.common.errorPrefix} ${e}`, true);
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
      showMessage(`${loc.common.errorPrefix} ${e}`, true);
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
      showMessage(`${loc.common.errorPrefix} ${e}`, true);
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
      showMessage(`${loc.common.errorPrefix} ${e}`, true);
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
      showMessage(`${loc.common.errorPrefix} ${e}`, true);
    }
  }, [setStatus, showMessage, loc]);

  const refreshStatus = useCallback(async () => {
    try {
      const res = await invoke<PlaybackStatus>('get_status');
      if (res) applyStatus(res);
    } catch {
      // The backend is still initialising
    }
  }, [applyStatus]);

  return {
    refreshStatus,
    handlePlayPause,
    handleStop,
    handleSeek,
    handleSeekPreview,
    handleSeekCommit,
    handleVolumeChange,
    handleToggleMute,
    handleNext,
    handlePrevious,
    handleCycleLoopMode,
    handleToggleShuffle,
    handleToggleStopAfterCurrent,
    loopPointA,
    setLoopPointA,
    loopPointB,
    setLoopPointB,
    loopRestartRef,
    currentBookmark,
    setCurrentBookmark,
    currentTrackBookmarks,
    setCurrentTrackBookmarks,
    isBookmarksModalOpen,
    setIsBookmarksModalOpen,
    refreshTrackBookmarks,
    lastNonZeroVolRef,
    statusRef,
  };
}
