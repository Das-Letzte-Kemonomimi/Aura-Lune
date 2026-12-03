import React, { useRef } from 'react';
import { useInView } from '../../hooks/useInView';
import { cn } from '../../utils/cn';

/**
 * How marks answer the pointer: `spotlight` lights the hovered mark and dims the rest (a few dozen
 * marks at most); `lift` lights only the hovered cell, for dense grids of hundreds of cells.
 */
export type ChartHover = 'spotlight' | 'lift';

export interface ChartFrameProps {
  className?: string;
  hover?: ChartHover;
  children: React.ReactNode;
}

const GAP_PX = 12;

/**
 * The `<figure>` around a chart, with an instant tooltip. Any element inside carrying `data-tip`
 * shows its text above the pointer the moment it is hovered (a native `title` waits about a second).
 * The tooltip is moved imperatively, so hovering never re-renders the chart. Hover highlights and
 * the entrance animation (started by `data-in-view` once the chart is scrolled into view) are pure
 * CSS: see `.chart-frame` in `styles/utilities.css`.
 */
export function ChartFrame({ className, hover = 'spotlight', children }: ChartFrameProps) {
  const tipRef = useRef<HTMLDivElement>(null);
  const [frameRef, inView] = useInView<HTMLElement>();

  const hide = () => {
    if (tipRef.current) tipRef.current.style.display = 'none';
  };

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const tip = tipRef.current;
    if (!tip) return;
    const text = e.target instanceof Element ? e.target.closest('[data-tip]')?.getAttribute('data-tip') : null;
    if (!text) {
      hide();
      return;
    }
    const frame = e.currentTarget.getBoundingClientRect();
    tip.textContent = text;
    tip.style.display = 'block';
    // Keep the whole tooltip inside the chart's width, centred on the pointer where there is room.
    const half = tip.offsetWidth / 2;
    const x = Math.min(Math.max(e.clientX - frame.left, half), Math.max(half, frame.width - half));
    tip.style.left = `${x}px`;
    tip.style.top = `${e.clientY - frame.top - GAP_PX}px`;
  };

  return (
    <figure
      ref={frameRef}
      className={cn('chart-frame relative', className)}
      data-hover={hover}
      data-in-view={inView ? '' : undefined}
      onPointerMove={onPointerMove}
      onPointerLeave={hide}
    >
      {children}
      <div
        ref={tipRef}
        aria-hidden="true"
        style={{ display: 'none' }}
        className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-md border border-line-accent bg-modal px-2 py-1 text-xs font-semibold whitespace-nowrap text-fg shadow-panel"
      />
    </figure>
  );
}
