import { useEffect, useRef, useState, type RefObject } from 'react';

/** Share of the element that must be on screen before it counts as seen. */
const THRESHOLD = 0.15;

const canObserve = () => typeof IntersectionObserver !== 'undefined';

/**
 * One-shot visibility: `true` from the first moment the element scrolls into view, and it stays
 * `true`. Charts use it to start their entrance animation when they are seen, not when they mount
 * below the fold. Without `IntersectionObserver` (tests, old engines) the element counts as seen at once.
 */
export function useInView<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(() => !canObserve());

  useEffect(() => {
    const element = ref.current;
    if (inView || !element || !canObserve()) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setInView(true);
        observer.disconnect();
      },
      { threshold: THRESHOLD },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [inView]);

  return [ref, inView];
}
