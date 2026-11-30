import { useCallback, useEffect, useState } from 'react';
import { clampIndex } from './recapStoryModel';

export const AUTO_ADVANCE_MS = 7000;

export interface StoryNavigationOptions {
  /** Number of slides; the index always stays inside `0..count-1`. */
  count: number;
  /** Changing it returns to the first slide (a new range, a new story). */
  resetKey: string;
  /** The user's choice to advance on a timer. */
  autoAdvance: boolean;
  /** True while the pointer or focus is on the story: the timer waits. */
  paused: boolean;
  intervalMs?: number;
}

/** Keys that belong to a control (tabs, selects, fields) and must not also turn the page. */
function isControlTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('select, input, textarea, [role="tablist"]') !== null;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

/**
 * Slide index plus the ways to move it: the arrow keys, `next` / `prev` for taps and buttons, and an
 * optional timer that waits while `paused` and never runs under `prefers-reduced-motion`.
 */
export function useStoryNavigation({
  count,
  resetKey,
  autoAdvance,
  paused,
  intervalMs = AUTO_ADVANCE_MS,
}: StoryNavigationOptions) {
  const [position, setPosition] = useState({ key: resetKey, index: 0 });
  const index = position.key === resetKey ? clampIndex(position.index, count) : 0;
  const [reducedMotion] = useState(prefersReducedMotion);

  const goTo = useCallback(
    (target: number) => setPosition({ key: resetKey, index: clampIndex(target, count) }),
    [resetKey, count],
  );
  const next = useCallback(() => goTo(index + 1), [goTo, index]);
  const prev = useCallback(() => goTo(index - 1), [goTo, index]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || isControlTarget(e.target)) return;
      if (e.key === 'ArrowRight') goTo(index + 1);
      else if (e.key === 'ArrowLeft') goTo(index - 1);
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [goTo, index]);

  const timerActive = autoAdvance && !paused && !reducedMotion && index < count - 1;
  useEffect(() => {
    if (!timerActive) return;
    const id = window.setTimeout(() => goTo(index + 1), intervalMs);
    return () => window.clearTimeout(id);
  }, [timerActive, index, goTo, intervalMs]);

  return { index, next, prev, goTo, autoAdvanceAvailable: !reducedMotion };
}
