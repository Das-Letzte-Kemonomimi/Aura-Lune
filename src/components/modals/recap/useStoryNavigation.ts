import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';
import { clampIndex, tapZone } from './recapStoryModel';

/** A press shorter than this is a tap that turns the page; a longer one only holds the story. */
export const HOLD_THRESHOLD_MS = 220;

export interface StoryNavigationOptions {
  /** Number of slides; the index always stays inside `0..count-1`. */
  count: number;
  /** Changing it returns to the first slide (a new range, a new story). */
  resetKey: string;
}

/** Keys that belong to a control (tabs, selects, fields) and must not also turn the page. */
function isControlTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('select, input, textarea, [role="tablist"]') !== null;
}

/** Space also activates a focused button or link: leave it to them. */
function isActivatableTarget(target: EventTarget | null): boolean {
  return isControlTarget(target) || (target instanceof Element && target.closest('button, a, [role="button"]') !== null);
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

/**
 * Slide index plus the ways to move it, as in a Wrapped story:
 * - the arrow keys, `next` / `prev`, and taps on the story surface (left third back, the rest forward);
 * - press and hold the surface to pause, Space or `togglePause` to pause until resumed;
 * - `timed` says whether slides run on their own. The timer itself is the progress bar's CSS
 *   animation, whose end calls `next`, so the bar and the page turn can never drift apart. Under
 *   `prefers-reduced-motion` nothing runs on its own.
 */
export function useStoryNavigation({ count, resetKey }: StoryNavigationOptions) {
  const [position, setPosition] = useState({ key: resetKey, index: 0 });
  const index = position.key === resetKey ? clampIndex(position.index, count) : 0;
  const [reducedMotion] = useState(prefersReducedMotion);
  const [held, setHeld] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const pressStartedAt = useRef<number | null>(null);

  const goTo = useCallback(
    (target: number) => setPosition({ key: resetKey, index: clampIndex(target, count) }),
    [resetKey, count],
  );
  const next = useCallback(() => goTo(index + 1), [goTo, index]);
  const prev = useCallback(() => goTo(index - 1), [goTo, index]);
  const togglePause = useCallback(() => setUserPaused((on) => !on), []);

  // A layout effect, so the listener is replaced before the new slides can be seen: with a passive
  // effect, a key pressed in between reaches the old listener, which still has the old slide count.
  useLayoutEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === ' ' && !isActivatableTarget(e.target)) {
        setUserPaused((on) => !on);
        e.preventDefault();
        return;
      }
      if (isControlTarget(e.target)) return;
      if (e.key === 'ArrowRight') goTo(index + 1);
      else if (e.key === 'ArrowLeft') goTo(index - 1);
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [goTo, index]);

  const release = useCallback(() => {
    pressStartedAt.current = null;
    setHeld(false);
  }, []);

  /** Pointer handlers for the full-bleed story surface behind the slide content. */
  const surfaceHandlers = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      pressStartedAt.current = Date.now();
      setHeld(true);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const startedAt = pressStartedAt.current;
      release();
      if (startedAt === null || Date.now() - startedAt >= HOLD_THRESHOLD_MS) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const zone = tapZone(e.clientX - rect.left, rect.width);
      if (zone === 'prev') goTo(index - 1);
      else if (zone === 'next') goTo(index + 1);
    },
    onPointerCancel: release,
    onPointerLeave: release,
  };

  return {
    index,
    next,
    prev,
    goTo,
    /** Held down or paused by the listener: the progress bar and the soundtrack wait. */
    paused: held || userPaused,
    held,
    userPaused,
    togglePause,
    surfaceHandlers,
    timed: !reducedMotion,
  };
}
