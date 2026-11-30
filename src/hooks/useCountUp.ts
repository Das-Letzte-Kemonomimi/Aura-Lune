import { useEffect, useState } from 'react';

const DURATION_MS = 600;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

/**
 * Eases a number from its previous value to `target`, so a figure that changes (a new range, a
 * reload) counts up instead of jumping. With reduced motion it shows the target at once.
 * The first render starts from zero.
 */
export function useCountUp(target: number, durationMs = DURATION_MS): number {
  // With reduced motion the very first render already shows the target (no flash of zero).
  const [shown, setShown] = useState(() => {
    const start = prefersReducedMotion() && Number.isFinite(target) ? target : 0;
    return { from: start, value: start };
  });

  useEffect(() => {
    if (!Number.isFinite(target) || prefersReducedMotion()) {
      setShown({ from: target, value: target });
      return;
    }
    const from = shown.value;
    let frame = 0;
    const startedAt = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startedAt) / durationMs);
      const eased = 1 - (1 - t) ** 3;
      setShown({ from, value: from + (target - from) * eased });
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // Only a new target restarts the animation; `shown` is read once as the starting point.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [target, durationMs]);

  return Math.round(shown.value);
}
