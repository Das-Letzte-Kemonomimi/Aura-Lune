import { useEffect, useState } from 'react';

/**
 * Content width (`clientWidth`, px) of an element, kept current with a `ResizeObserver`. Bursts of
 * resize notifications are coalesced into one update per animation frame. `0` until the first
 * measurement, or when `ResizeObserver` is not available.
 */
export function useElementWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    let frame: number | null = null;
    const measure = () => {
      frame = null;
      setWidth(el.clientWidth);
    };
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(measure);
    };

    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    measure();

    return () => {
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [ref]);

  return width;
}
