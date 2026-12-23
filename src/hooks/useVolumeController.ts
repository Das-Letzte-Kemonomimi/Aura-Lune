import React, { useCallback, useEffect, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { setSetting } from '../api/settings';
import { currentVolume, livePlayback } from '../state/livePlayback';
import type { PlaybackStatus } from '../types/playback';
import type { Translations } from '../i18n';

/** Engine ramp for "instant" volume: short enough to feel immediate, long enough to avoid clicks. */
export const INSTANT_VOLUME_RAMP_MS = 15;
/** Engine ramps of the smooth mode: while dragging, and for a single jump. */
const SMOOTH_DRAG_RAMP_MS = 60;
const SMOOTH_JUMP_RAMP_MS = 120;
/** The volume is saved this long after the last change, so a drag writes the database once. */
export const VOLUME_SAVE_DEBOUNCE_MS = 750;
/** Status events do not move the slider until this long after the last change. */
const INTERACTION_HOLD_MS = 400;

type Timer = ReturnType<typeof setTimeout>;

function clearFrame(ref: React.RefObject<number | null>): void {
  if (ref.current !== null) cancelAnimationFrame(ref.current);
  ref.current = null;
}

export interface UseVolumeControllerOptions {
  statusRef: React.RefObject<PlaybackStatus>;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  instantVolume: boolean;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/** Volume and mute: moves the slider at once, sends at most one change per frame, saves the last level. */
export function useVolumeController({ statusRef, setStatus, instantVolume, showMessage, loc }: UseVolumeControllerOptions) {
  const lastNonZeroVolRef = useRef<number>(1.0);
  const instantVolumeRef = useRef<boolean>(instantVolume);
  useEffect(() => {
    instantVolumeRef.current = instantVolume;
  }, [instantVolume]);

  /** True while the listener moves the volume: status events must not pull the slider back. */
  const isVolumeInteractingRef = useRef<boolean>(false);
  const interactionTimerRef = useRef<Timer | null>(null);
  const saveTimerRef = useRef<Timer | null>(null);
  const sliderFrameRef = useRef<number | null>(null);
  const sendFrameRef = useRef<number | null>(null);
  const pendingVolumeRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      clearFrame(sliderFrameRef);
      clearFrame(sendFrameRef);
      if (interactionTimerRef.current) clearTimeout(interactionTimerRef.current);
      // Quitting saves the engine volume anyway (src-tauri/src/setup/shutdown.rs).
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    },
    [],
  );

  const send = useCallback(
    (volume: number, fadeMs: number) => {
      invoke('set_volume', { volume, smooth: true, fadeMs }).catch((e: unknown) => {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      });
    },
    [showMessage, loc],
  );

  /** Sends the first change of a drag at once and the later ones together, once per frame. */
  const sendCoalesced = useCallback(
    (volume: number, fadeMs: number) => {
      pendingVolumeRef.current = volume;
      if (sendFrameRef.current !== null) return;
      send(volume, fadeMs);
      sendFrameRef.current = requestAnimationFrame(() => {
        sendFrameRef.current = null;
        const latest = pendingVolumeRef.current;
        if (latest === null || latest === volume) return;
        pendingVolumeRef.current = null;
        send(latest, fadeMs);
      });
    },
    [send],
  );

  const showVolume = useCallback(
    (volume: number) => {
      livePlayback.publish({ volume });
      statusRef.current = { ...statusRef.current, volume };
    },
    [statusRef],
  );

  const commitVolume = useCallback(
    (volume: number) => {
      showVolume(volume);
      setStatus((prev) => ({ ...prev, volume }));
    },
    [setStatus, showVolume],
  );

  /** Moves the slider along the engine's own ramp; `App` hears of it once, at the end. */
  const animateSlider = useCallback(
    (target: number) => {
      const start = currentVolume(statusRef.current.volume);
      if (Math.abs(start - target) <= 0.01) {
        commitVolume(target);
        return;
      }
      const startedAt = performance.now();
      const step = (now: number) => {
        const progress = Math.min(1, (now - startedAt) / SMOOTH_JUMP_RAMP_MS);
        if (progress >= 1) {
          sliderFrameRef.current = null;
          commitVolume(target);
          return;
        }
        showVolume(start + (target - start) * 0.5 * (1 - Math.cos(Math.PI * progress)));
        sliderFrameRef.current = requestAnimationFrame(step);
      };
      sliderFrameRef.current = requestAnimationFrame(step);
    },
    [commitVolume, showVolume, statusRef],
  );

  /** `immediate` marks a finished change (a click, a key, the end of a drag). */
  const handleVolumeChange = useCallback(
    (volume: number, immediate = false) => {
      const clamped = Math.max(0, Math.min(1.0, volume));

      isVolumeInteractingRef.current = true;
      if (interactionTimerRef.current) clearTimeout(interactionTimerRef.current);
      interactionTimerRef.current = setTimeout(() => {
        isVolumeInteractingRef.current = false;
        interactionTimerRef.current = null;
      }, INTERACTION_HOLD_MS);

      // Persist while running, not only on quit: a crash or a kill keeps the last level.
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        setSetting('playback_volume', String(clamped)).catch((e: unknown) => {
          console.warn('Failed to save the volume:', errorMessage(e));
        });
      }, VOLUME_SAVE_DEBOUNCE_MS);

      clearFrame(sliderFrameRef);
      const instant = instantVolumeRef.current;
      if (!immediate) {
        showVolume(clamped);
        sendCoalesced(clamped, instant ? INSTANT_VOLUME_RAMP_MS : SMOOTH_DRAG_RAMP_MS);
        return;
      }

      clearFrame(sendFrameRef);
      pendingVolumeRef.current = null;
      send(clamped, instant ? INSTANT_VOLUME_RAMP_MS : SMOOTH_JUMP_RAMP_MS);
      if (instant) commitVolume(clamped);
      else animateSlider(clamped);
    },
    [animateSlider, commitVolume, send, sendCoalesced, showVolume],
  );

  const handleToggleMute = useCallback(() => {
    const volume = currentVolume(statusRef.current.volume);
    if (volume > 0) {
      lastNonZeroVolRef.current = volume;
      handleVolumeChange(0, true);
    } else {
      handleVolumeChange(lastNonZeroVolRef.current || 1.0, true);
    }
  }, [handleVolumeChange, statusRef]);

  return { handleVolumeChange, handleToggleMute, isVolumeInteractingRef };
}
