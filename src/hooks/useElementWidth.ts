import { useEffect, useState } from 'react';

/** Keeps `onWidth` current with the element's `clientWidth`, one update per animation frame. Returns the cleanup. */
function observeWidth(el: HTMLElement, onWidth: (width: number) => void): () => void {
  let frame: number | null = null;
  const measure = () => {
    frame = null;
    onWidth(el.clientWidth);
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
}

/**
 * Width of an element that may mount after its owner (e.g. behind an empty state): pass the node
 * itself, kept in state through a callback ref. `0` while there is no node, until the first
 * measurement, or when `ResizeObserver` is not available.
 */
export function useNodeWidth(node: HTMLElement | null): number {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    if (!node || typeof ResizeObserver === 'undefined') return;
    return observeWidth(node, setWidth);
  }, [node]);

  return node ? width : 0;
}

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
    return observeWidth(el, setWidth);
  }, [ref]);

  return width;
}
