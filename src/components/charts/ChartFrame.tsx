import React, { useRef } from 'react';
import { cn } from '../../utils/cn';

export interface ChartFrameProps {
  className?: string;
  children: React.ReactNode;
}

const GAP_PX = 12;

/**
 * The `<figure>` around a chart, with an instant tooltip. Any element inside carrying `data-tip`
 * shows its text above the pointer the moment it is hovered (a native `title` waits about a second).
 * The tooltip is moved imperatively, so hovering never re-renders the chart.
 */
export function ChartFrame({ className, children }: ChartFrameProps) {
  const tipRef = useRef<HTMLDivElement>(null);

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
    <figure className={cn('relative m-0', className)} onPointerMove={onPointerMove} onPointerLeave={hide}>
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
