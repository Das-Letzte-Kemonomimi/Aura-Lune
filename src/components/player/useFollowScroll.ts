import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { prefersReducedMotion } from '../../utils/prefersReducedMotion';

/** Following resumes this long after the last manual scroll. */
const RESUME_MS = 4_000;
/** Where the followed element is kept: slightly above the middle, so more of what comes is seen. */
const KEPT_AT = 0.42;

/**
 * Keeps the `[data-follow]` element of a scroll container in view, each time `spot` changes.
 * Scrolling by hand stops that for a moment; `browsing` tells when.
 */
export function useFollowScroll(
  containerRef: RefObject<HTMLElement | null>,
  spot: number,
  enabled: boolean,
): { browsing: boolean; resume: () => void } {
  const [browsing, setBrowsing] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  const resume = useCallback(() => {
    window.clearTimeout(timerRef.current);
    setBrowsing(false);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !enabled) return;
    const browse = () => {
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(resume, RESUME_MS);
      setBrowsing(true);
    };
    // Only the container itself: a press on its scrollbar, not on a line.
    const onPointerDown = (e: PointerEvent) => {
      if (e.target === container) browse();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (['Tab', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) browse();
    };
    container.addEventListener('wheel', browse, { passive: true });
    container.addEventListener('touchmove', browse, { passive: true });
    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('keydown', onKeyDown);
    return () => {
      container.removeEventListener('wheel', browse);
      container.removeEventListener('touchmove', browse);
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('keydown', onKeyDown);
      resume();
    };
  }, [containerRef, enabled, resume]);

  useEffect(() => {
    const container = containerRef.current;
    const followed = container?.querySelector<HTMLElement>('[data-follow]');
    if (!enabled || browsing || !container || !followed) return;
    // Scroll only the lyrics container (scrollIntoView would also shift overflow:hidden ancestors,
    // e.g. the fullscreen player root).
    const outer = container.getBoundingClientRect();
    const inner = followed.getBoundingClientRect();
    const delta = inner.top + inner.height / 2 - outer.top - outer.height * KEPT_AT;
    container.scrollTo({ top: container.scrollTop + delta, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [containerRef, spot, enabled, browsing]);

  return { browsing, resume };
}
