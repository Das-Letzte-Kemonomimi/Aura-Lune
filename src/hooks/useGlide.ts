import { useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from '../utils/prefersReducedMotion';

const DURATION_MS = 200;
const EASING = 'cubic-bezier(0, 0, 0.2, 1)';

/**
 * Lets the marker of a tab bar glide from the tab selected before to the one selected now. Give the
 * ref to an element drawn inside the selected tab; the tabs share one positioned ancestor.
 *
 * At rest the marker is a plain child of its tab, so wrapping, resizing and the UI scale need no
 * measuring; only the move itself is animated, as a `transform`.
 */
export function useGlide<E extends HTMLElement = HTMLSpanElement>(value: unknown) {
  const markerRef = useRef<E>(null);
  const lastTab = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const marker = markerRef.current;
    const from = lastTab.current;
    const to = marker?.parentElement ?? null;
    lastTab.current = to;
    if (!marker || !from?.isConnected || !to || from === to || prefersReducedMotion()) return;
    // Tabs of another group are measured from another corner.
    if (to.offsetWidth === 0 || to.offsetHeight === 0 || from.offsetParent !== to.offsetParent) return;
    const x = from.offsetLeft - to.offsetLeft;
    const y = from.offsetTop - to.offsetTop;
    const scale = `scale(${from.offsetWidth / to.offsetWidth}, ${from.offsetHeight / to.offsetHeight})`;
    const glide = marker.animate(
      [{ transformOrigin: '0 0', transform: `translate(${x}px, ${y}px) ${scale}` }, { transformOrigin: '0 0', transform: 'none' }],
      { duration: DURATION_MS, easing: EASING },
    );
    return () => glide.cancel();
  }, [value]);

  return markerRef;
}
