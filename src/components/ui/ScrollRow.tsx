import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '../../utils/cn';

export interface ScrollRowProps extends React.ComponentProps<'div'> {
  /** Scrolls the current item (`aria-current` or `aria-pressed`) into view whenever this changes. */
  currentKey?: string | number | null;
}

/**
 * One row that scrolls sideways when its items do not fit: with the wheel, by touch or by tabbing
 * through them. The end fades out only while more items are hidden there.
 */
export function ScrollRow({ currentKey, className, children, ...props }: ScrollRowProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  const measure = useCallback(() => {
    const el = ref.current;
    if (el) setCut(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Not a React handler: those are passive, and the page must not scroll along.
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || e.ctrlKey) return;
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? e.deltaY * el.clientWidth : e.deltaY;
      const end = el.scrollWidth - el.clientWidth;
      const blocked = delta > 0 ? el.scrollLeft >= end - 1 : el.scrollLeft <= 0;
      if (blocked) return;
      e.preventDefault();
      el.scrollLeft += delta;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => {
      el.removeEventListener('wheel', onWheel);
      observer?.disconnect();
    };
  }, [measure]);

  // Items can come and go without the row itself changing size.
  useEffect(measure, [children, measure]);

  useEffect(() => {
    const el = ref.current;
    const item = el?.querySelector<HTMLElement>('[aria-current="true"], [aria-pressed="true"]');
    if (!el || !item) return;
    const elRect = el.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    const left = itemRect.left - elRect.left + el.scrollLeft;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (left + itemRect.width > el.scrollLeft + el.clientWidth) el.scrollLeft = left + itemRect.width - el.clientWidth;
  }, [currentKey]);

  return (
    <div
      ref={ref}
      onScroll={measure}
      className={cn(
        'flex flex-nowrap items-center gap-2 overflow-x-auto overscroll-x-contain scrollbar-none',
        cut && 'mask-r-from-[calc(100%-3rem)]',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
