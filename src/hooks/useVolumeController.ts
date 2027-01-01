import { useEffect, useRef, type RefObject } from 'react';
import { invoke } from '../api/ipc';
import { saveSetting } from '../api/settings';
import { currentVolume, livePlayback } from '../state/livePlayback';
import type { PlaybackStatus } from '../types/playback';
import { useAttempt, type Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';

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

function clearFrame(ref: RefObject<number | null>): void {
  if (ref.current !== null) cancelAnimationFrame(ref.current);
  ref.current = null;
}

/** Only the live store: App state does not follow the volume, so `App` does not render for it. */
const showVolume = (volume: number) => livePlayback.publish({ volume });

export interface UseVolumeControllerOptions extends Messenger {
  statusRef: RefObject<PlaybackStatus>;
  instantVolume: boolean;
}

/** Volume and mute: moves the slider at once, sends at most one change per frame, saves the last level. */
export function useVolumeController({ statusRef, instantVolume, showMessage, loc }: UseVolumeControllerOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const lastNonZeroVolRef = useRef<number>(1.0);
  /** Where the slider glides to, while it does: until then the live store holds a level in between. */
  const glideTargetRef = useRef<number | null>(null);

  /** True while the listener moves the volume: status events must not pull the slider back. */
  const isVolumeInteractingRef = useRef<boolean>(false);
  const interactionTimerRef = useRef<Timer>(undefined);
  const saveTimerRef = useRef<Timer>(undefined);
  const sliderFrameRef = useRef<number | null>(null);
  const sendFrameRef = useRef<number | null>(null);
  const pendingVolumeRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      clearFrame(sliderFrameRef);
      clearFrame(sendFrameRef);
      clearTimeout(interactionTimerRef.current);
      // Quitting saves the engine volume anyway (src-tauri/src/setup/shutdown.rs).
      clearTimeout(saveTimerRef.current);
    },
    [],
  );

  const send = (volume: number, fadeMs: number) =>
    void attempt(() => invoke('set_volume', { volume, smooth: true, fadeMs }));

  /** Sends the first change of a drag at once and the later ones together, once per frame. */
  const sendCoalesced = (volume: number, fadeMs: number) => {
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
  };

  /** Moves the slider along the engine's own ramp. */
  const animateSlider = (target: number) => {
    const start = currentVolume(statusRef.current.volume);
    if (Math.abs(start - target) <= 0.01) {
      showVolume(target);
      return;
    }
    glideTargetRef.current = target;
    const startedAt = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / SMOOTH_JUMP_RAMP_MS);
      const isDone = progress >= 1;
      showVolume(isDone ? target : start + (target - start) * 0.5 * (1 - Math.cos(Math.PI * progress)));
      if (isDone) glideTargetRef.current = null;
      sliderFrameRef.current = isDone ? null : requestAnimationFrame(step);
    };
    sliderFrameRef.current = requestAnimationFrame(step);
  };

  /** `immediate` marks a finished change (a click, a key, the end of a drag). */
  const handleVolumeChange = useStableCallback((volume: number, immediate?: boolean) => {
    const clamped = Math.max(0, Math.min(1.0, volume));

    isVolumeInteractingRef.current = true;
    clearTimeout(interactionTimerRef.current);
    interactionTimerRef.current = setTimeout(() => {
      isVolumeInteractingRef.current = false;
    }, INTERACTION_HOLD_MS);

    // Persist while running, not only on quit: a crash or a kill keeps the last level.
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(
      () => void saveSetting('playback_volume', String(clamped)),
      VOLUME_SAVE_DEBOUNCE_MS,
    );

    clearFrame(sliderFrameRef);
    glideTargetRef.current = null;
    if (!immediate) {
      showVolume(clamped);
      sendCoalesced(clamped, instantVolume ? INSTANT_VOLUME_RAMP_MS : SMOOTH_DRAG_RAMP_MS);
      return;
    }

    clearFrame(sendFrameRef);
    pendingVolumeRef.current = null;
    send(clamped, instantVolume ? INSTANT_VOLUME_RAMP_MS : SMOOTH_JUMP_RAMP_MS);
    if (instantVolume) showVolume(clamped);
    else animateSlider(clamped);
  });

  const handleToggleMute = useStableCallback(() => {
    const volume = glideTargetRef.current ?? currentVolume(statusRef.current.volume);
    if (volume > 0) lastNonZeroVolRef.current = volume;
    handleVolumeChange(volume > 0 ? 0 : lastNonZeroVolRef.current, true);
  });

  return { handleVolumeChange, handleToggleMute, isVolumeInteractingRef };
}
