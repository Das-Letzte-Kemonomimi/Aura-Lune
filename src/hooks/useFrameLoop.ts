import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { currentWindowActivity, subscribeWindowActivity } from '../state/windowActivity';

export interface FrameInfo {
  /** Time since the previous frame in seconds (0 on the first frame after start/wake, max 0.1). */
  dt: number;
  /** `requestAnimationFrame` timestamp in ms. */
  now: number;
}

/**
 * What a loop does while the window is on screen but the user works in another one. The setting can
 * also freeze the `slow` loops:
 * - `slow`: about 15 frames per second (visualizers, meters, turning records),
 * - `freeze`: holds the last frame (decoration),
 * - `live`: full speed (lyrics and the playback position).
 */
export type BackgroundPace = 'slow' | 'freeze' | 'live';

export interface FrameLoopOptions {
  /** `false` stops the loop (default `true`). */
  active?: boolean;
  /** Upper limit of frames per second (e.g. 30); unlimited by default (the screen refresh rate). */
  maxFps?: number;
  /** Pace in the background (default `'slow'`). A hidden window always stops the loop. */
  inBackground?: BackgroundPace;
  /** Element whose visibility drives the loop: not visible (e.g. `display:none`, off screen) → pause. */
  target?: RefObject<Element | null>;
}

interface LoopControl {
  start: () => void;
  stop: () => void;
  /** Starts, or ends the wait for a slow frame. */
  hurry: () => void;
}

const NO_LOOP: LoopControl = { start: () => {}, stop: () => {}, hurry: () => {} };
const MAX_DT_SEC = 0.1;
const BACKGROUND_FPS = 15;
/** The timer between slow frames ends this much early, so that the screen refresh at the due time is not missed. */
const TIMER_LEAD_MS = 4;

/**
 * A `requestAnimationFrame` loop that saves energy:
 * - `onFrame` is kept in a ref, so changing the function/props does NOT restart the loop,
 * - the loop sleeps while nobody can see the window (`state/windowActivity`), while `target` is not
 *   visible (IntersectionObserver) or while `active === false`,
 * - in the background it follows `inBackground`; slow frames wait on a timer, because a waiting
 *   `requestAnimationFrame` wakes the page on every screen refresh,
 * - an `onFrame` that returns `false` puts the loop to sleep until `wake()` (e.g. a settled state without motion),
 * - `redraw()` also skips the wait for a slow frame, for a picture that was just lost (a resized canvas).
 */
export function useFrameLoop(
  onFrame: (frame: FrameInfo) => boolean | void,
  { active = true, maxFps, inBackground = 'slow', target }: FrameLoopOptions = {},
): { wake: () => void; redraw: () => void } {
  const onFrameRef = useRef(onFrame);
  const activeRef = useRef(active);
  const maxFpsRef = useRef(maxFps);
  const inBackgroundRef = useRef(inBackground);
  const visibleRef = useRef(true);
  const controlRef = useRef<LoopControl>(NO_LOOP);

  // The latest values for the loop (without restarting the effect).
  useEffect(() => {
    onFrameRef.current = onFrame;
    activeRef.current = active;
    maxFpsRef.current = maxFps;
    inBackgroundRef.current = inBackground;
  });

  useEffect(() => {
    let raf: number | null = null;
    let timer: number | null = null;
    let last: number | null = null;
    // When the next capped frame is due. Kept apart from `last`, so the time between a due frame
    // and the screen refresh that draws it is not lost (a 60 fps cap gave 48 fps at 144 Hz).
    let due = 0;

    const isSlow = () => currentWindowActivity() === 'background' && inBackgroundRef.current === 'slow';
    const shouldRun = () => {
      const activity = currentWindowActivity();
      if (activity === 'hidden') return false;
      if (activity === 'frozen' && inBackgroundRef.current !== 'live') return false;
      if (activity === 'background' && inBackgroundRef.current === 'freeze') return false;
      return activeRef.current && visibleRef.current;
    };
    const requestFrame = () => {
      timer = null;
      raf = requestAnimationFrame(frame);
    };

    const frame = (now: number) => {
      raf = null;
      if (!shouldRun()) {
        last = null;
        return;
      }
      const slow = isSlow();
      const cap = slow ? Math.min(maxFpsRef.current ?? BACKGROUND_FPS, BACKGROUND_FPS) : maxFpsRef.current;
      if (cap) {
        const interval = 1000 / cap;
        if (last !== null && now < due - 1) {
          raf = requestAnimationFrame(frame);
          return;
        }
        // After a start or a stall the schedule begins again from this frame.
        due = last === null || now - due >= interval ? now + interval : due + interval;
      }
      const dt = last === null ? 0 : Math.min(MAX_DT_SEC, (now - last) / 1000);
      last = now;
      const keepRunning = onFrameRef.current({ dt, now });
      if (keepRunning === false) {
        last = null;
        return;
      }
      if (slow) timer = window.setTimeout(requestFrame, due - now - TIMER_LEAD_MS);
      else requestFrame();
    };

    const start = () => {
      if (raf === null && timer === null && shouldRun()) {
        last = null;
        requestFrame();
      }
    };
    const stop = () => {
      if (raf !== null) {
        cancelAnimationFrame(raf);
        raf = null;
      }
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      last = null;
    };
    /** One frame of a loop that rests in a visible window. */
    const drawOnce = (now: number) => {
      raf = null;
      onFrameRef.current({ dt: 0, now });
    };
    const hurry = () => {
      const canBeSeen = currentWindowActivity() !== 'hidden' && activeRef.current && visibleRef.current;
      if (canBeSeen && !shouldRun()) {
        raf ??= requestAnimationFrame(drawOnce);
        return;
      }
      if (timer === null) return start();
      clearTimeout(timer);
      due = 0;
      requestFrame();
    };
    controlRef.current = { start, stop, hurry };

    // A fresh start also ends the wait for a slow frame, so the motion is smooth at once.
    const unsubscribe = subscribeWindowActivity(() => {
      stop();
      start();
    });

    let observer: IntersectionObserver | undefined;
    const element = target?.current;
    if (element && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        visibleRef.current = entry.isIntersecting;
        if (visibleRef.current) start();
        else stop();
      });
      observer.observe(element);
    }

    start();
    return () => {
      stop();
      unsubscribe();
      observer?.disconnect();
      controlRef.current = NO_LOOP;
    };
  }, [target]);

  useEffect(() => {
    if (active) controlRef.current.start();
    else controlRef.current.stop();
  }, [active]);

  const wake = useCallback(() => controlRef.current.start(), []);
  const redraw = useCallback(() => controlRef.current.hurry(), []);
  return { wake, redraw };
}
