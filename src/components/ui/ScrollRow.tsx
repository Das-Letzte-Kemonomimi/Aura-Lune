import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { cn } from '../../utils/cn';

/**
 * Marks a scrolling element with `data-more-before` / `data-more-after` while items are hidden past
 * that edge; the `scroll-fade-*` utilities fade it out there.
 */
function useScrollFade(children: React.ReactNode) {
  const ref = useRef<HTMLDivElement>(null);
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const before = el.scrollLeft + el.scrollTop;
    const hidden = el.scrollWidth - el.clientWidth + el.scrollHeight - el.clientHeight;
    el.toggleAttribute('data-more-before', before > 4);
    el.toggleAttribute('data-more-after', before < hidden - 4);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  // Items can come and go without the box itself changing size.
  useEffect(measure, [children, measure]);

  return { ref, measure };
}

/** Short list that scrolls inside a dialog or menu and fades out where it goes on. Give it a `max-h-*`. */
export function ScrollList({ className, children, ...props }: React.ComponentPropsWithoutRef<'div'>) {
  const { ref, measure } = useScrollFade(children);
  return (
    <div
      ref={ref}
      onScroll={measure}
      className={cn('scroll-fade-y overflow-x-hidden overflow-y-auto overscroll-contain', className)}
      {...props}
    >
      {children}
    </div>
  );
}

interface ScrollRowProps extends React.ComponentPropsWithoutRef<'div'> {
  /** Scrolls the current item (`aria-current` or `aria-pressed`) into view whenever this changes. */
  currentKey?: string | number | null;
}

/**
 * One row that scrolls sideways when its items do not fit: with the wheel, by touch or by tabbing
 * through them. An edge fades out only while more items are hidden there.
 */
export function ScrollRow({ currentKey, className, children, ...props }: ScrollRowProps) {
  const { ref, measure } = useScrollFade(children);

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
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref]);

  useEffect(() => {
    const el = ref.current;
    const item = el?.querySelector<HTMLElement>('[aria-current="true"], [aria-pressed="true"]');
    if (!el || !item) return;
    const elRect = el.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    const left = itemRect.left - elRect.left + el.scrollLeft;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (left + itemRect.width > el.scrollLeft + el.clientWidth) el.scrollLeft = left + itemRect.width - el.clientWidth;
  }, [currentKey, ref]);

  return (
    <div
      ref={ref}
      onScroll={measure}
      className={cn(
        'scroll-fade-x flex flex-nowrap items-center gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain scrollbar-none',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
