import React, { useState, useEffect, useCallback, useRef } from 'react';

export interface VirtualScrollOptions {
  /** Total number of items in the list */
  itemCount: number;
  /** Estimated or fixed height of each row in pixels */
  itemHeight: number;
  /**
   * For rows of different heights: the top of every item in pixels, then the height of the whole list
   * (`itemCount + 1` values). Memoise it. `itemHeight` is then unused.
   */
  offsets?: readonly number[];
  /** Scrollable container element ref (e.g. <main>) */
  containerRef: React.RefObject<HTMLElement | null>;
  /** Reference to the list/table element inside the container */
  tableRef?: React.RefObject<HTMLElement | null>;
  /** Number of buffer items rendered above and below the visible viewport */
  overscan?: number;
}

export interface VirtualScrollResult {
  startIndex: number;
  endIndex: number;
  topSpacerHeight: number;
  bottomSpacerHeight: number;
  isVirtualizing: boolean;
  /** Scrolls a row to the middle of the container. */
  scrollToIndex: (index: number) => void;
}

/** Distance (layout px) from the top of the scrolled content to the list. */
function listOffset(container: HTMLElement, list: HTMLElement | null | undefined): number {
  if (!list) return 0;
  const box = container.getBoundingClientRect();
  // Rects may include the UI scale (CSS `zoom` on the document), which `scrollTop` never does.
  const scale = container.offsetHeight > 0 && box.height > 0 ? box.height / container.offsetHeight : 1;
  return Math.max(0, Math.round((list.getBoundingClientRect().top - box.top) / scale + container.scrollTop));
}

/** Index of the last item that starts at or above `y`. */
function indexAt(offsets: readonly number[], y: number): number {
  let low = 0;
  let high = Math.max(0, offsets.length - 2);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (offsets[middle] <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Ultra-performant, zero-dependency virtual scroll hook.
 * Renders only the visible rows plus buffer, keeping the exact container scroll height
 * via top and bottom spacer rows for 60-144 FPS scrolling on libraries with 10,000+ tracks.
 */
export function useVirtualScroll({
  itemCount,
  itemHeight,
  offsets,
  containerRef,
  tableRef,
  overscan = 24,
}: VirtualScrollOptions): VirtualScrollResult {
  const [range, setRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: Math.min(itemCount, 50),
  });

  const rafId = useRef<number | null>(null);

  const calculateRange = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    const scrollTop = container.scrollTop;
    const clientHeight = container.clientHeight || window.innerHeight;

    // Number of pixels scrolled into the table
    const scrollInside = Math.max(0, scrollTop - listOffset(container, tableRef?.current));

    const rawStart = offsets ? indexAt(offsets, scrollInside) : Math.floor(scrollInside / itemHeight);
    const visibleCount = offsets
      ? indexAt(offsets, scrollInside + clientHeight) - rawStart + 1
      : Math.ceil(clientHeight / itemHeight);

    const start = Math.max(0, rawStart - overscan);
    const end = Math.min(itemCount, rawStart + visibleCount + overscan);

    setRange((prev) => {
      if (prev.start === start && prev.end === end) return prev;
      return { start, end };
    });
  }, [itemCount, itemHeight, offsets, containerRef, tableRef, overscan]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onScroll = () => {
      if (rafId.current !== null) return;
      rafId.current = requestAnimationFrame(() => {
        rafId.current = null;
        calculateRange();
      });
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });

    // Initial calculation
    calculateRange();

    return () => {
      if (rafId.current !== null) {
        cancelAnimationFrame(rafId.current);
        rafId.current = null;
      }
      container.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [calculateRange, containerRef]);

  // When the item count changes (e.g. filter, search, sort), update the range right away
  useEffect(() => {
    calculateRange();
  }, [itemCount, calculateRange]);

  const scrollToIndex = useCallback(
    (index: number) => {
      const container = containerRef.current;
      if (!container) return;
      const top = offsets ? offsets[index] : index * itemHeight;
      const height = offsets ? offsets[index + 1] - top : itemHeight;
      const rowTop = listOffset(container, tableRef?.current) + top;
      container.scrollTop = Math.max(0, rowTop - (container.clientHeight - height) / 2);
    },
    [containerRef, itemHeight, offsets, tableRef],
  );

  const startIndex = Math.min(range.start, Math.max(0, itemCount - 1));
  const endIndex = Math.min(range.end, itemCount);

  const topSpacerHeight = offsets ? offsets[startIndex] : startIndex * itemHeight;
  const bottomSpacerHeight = Math.max(0, offsets ? offsets[itemCount] - offsets[endIndex] : (itemCount - endIndex) * itemHeight);

  return {
    startIndex,
    endIndex,
    topSpacerHeight,
    bottomSpacerHeight,
    isVirtualizing: itemCount > 50,
    scrollToIndex,
  };
}
