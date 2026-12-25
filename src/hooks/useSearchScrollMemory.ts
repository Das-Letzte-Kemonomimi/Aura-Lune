import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { currentSearchPage, scrollTargetAfter, type SearchPageState } from '../views/search/searchNavModel';

/**
 * Keeps the Search tab's place while pages open on top of each other: a page that opens starts at
 * its top, and going back returns to where the page underneath was left. Put `rootRef` on the
 * view's root; the tab scrolls in the `<main>` around it.
 */
export function useSearchScrollMemory({ collectionOpen, resultsShown, categoryId }: SearchPageState) {
  const rootRef = useRef<HTMLDivElement>(null);
  const page = useMemo(
    () => currentSearchPage({ collectionOpen, resultsShown, categoryId }),
    [collectionOpen, resultsShown, categoryId],
  );
  const shownRef = useRef(page);
  // Last offset of each level, by depth.
  const offsetsRef = useRef<number[]>([]);

  useEffect(() => {
    const main = rootRef.current?.closest('main');
    if (!main) return;
    const onScroll = () => {
      offsetsRef.current[shownRef.current.depth] = main.scrollTop;
    };
    main.addEventListener('scroll', onScroll, { passive: true });
    return () => main.removeEventListener('scroll', onScroll);
  }, []);

  useLayoutEffect(() => {
    const prev = shownRef.current;
    shownRef.current = page;
    const target = scrollTargetAfter(prev, page, offsetsRef.current);
    // The levels above the new page are gone; their offsets must not outlive them.
    offsetsRef.current.length = Math.min(offsetsRef.current.length, page.depth + 1);
    const main = rootRef.current?.closest('main');
    if (target === null || !main) return;
    offsetsRef.current[page.depth] = target;
    main.scrollTop = target;
    // The page underneath may still be growing back to its full height in this frame.
    const frame = requestAnimationFrame(() => {
      if (Math.abs(main.scrollTop - target) > 1) main.scrollTop = target;
    });
    return () => cancelAnimationFrame(frame);
  }, [page]);

  /** A new search or source: nothing remembered applies any more, and the tab starts at its top. */
  const startOver = useCallback(() => {
    offsetsRef.current = [];
    const main = rootRef.current?.closest('main');
    if (main) main.scrollTop = 0;
  }, []);

  return { rootRef, startOver };
}
