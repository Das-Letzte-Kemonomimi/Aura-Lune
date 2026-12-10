import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';

/** Steps moved by Page Up / Page Down. */
const PAGE_STEPS = 6;

/** Nearest multiple of `step` counted from `min`, kept inside the range and free of float noise. */
function snapToStep(value: number, min: number, max: number, step: number): number {
  const snapped = min + Math.round((value - min) / step) * step;
  const decimals = (String(step).split('.')[1] ?? '').length;
  return Math.min(max, Math.max(min, Number(snapped.toFixed(decimals))));
}

export interface VerticalFaderProps {
  /** Accessible name. */
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  /** Spoken value, e.g. `+3.0 dB`. */
  valueText?: (value: number) => string;
  /** The fill grows from this value (0 dB on an equalizer); below it the fill turns cyan. */
  origin?: number;
  /** Double-click returns to this value. */
  resetValue?: number;
  /** One colour for the fill and the thumb instead of the accents (mixer channels). */
  color?: string;
  title?: string;
  /** Give the fader its height here. */
  className?: string;
}

/**
 * Bottom-to-top slider driven by pointer events: drag or click anywhere in its column, scroll over
 * it, or use the arrow, Page and Home/End keys. WebKitGTK cannot drive a styled vertical
 * `<input type="range">` reliably, so use this instead.
 */
export function VerticalFader({
  label,
  value,
  min,
  max,
  step,
  onChange,
  valueText,
  origin,
  resetValue,
  color,
  title,
  className,
}: VerticalFaderProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  // The value under the pointer while dragging; `null` mirrors `value`. A late backend status
  // frame therefore cannot pull the thumb back mid-drag.
  const [dragValue, setDragValue] = useState<number | null>(null);
  const draggedRef = useRef<number | null>(null);
  const shown = snapToStep(dragValue ?? value, min, max, step);

  const nudge = (from: number, steps: number) => {
    const next = snapToStep(from + steps * step, min, max, step);
    if (next !== from) onChange(next);
  };

  // The wheel listener is attached once; it reads the latest values through this ref.
  const wheelRef = useRef<(direction: number) => void>(() => {});
  useEffect(() => {
    wheelRef.current = (direction) => nudge(shown, direction);
  });

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    // Native listener: React's onWheel is passive, so it could not stop the page from scrolling.
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.deltaY === 0) return;
      e.preventDefault();
      wheelRef.current(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const dragTo = (clientY: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const ratio = 1 - (clientY - rect.top) / rect.height;
    const next = snapToStep(min + ratio * (max - min), min, max, step);
    if (next === draggedRef.current) return;
    draggedRef.current = next;
    setDragValue(next);
    onChange(next);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    draggedRef.current = shown;
    setDragValue(shown);
    dragTo(e.clientY);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggedRef.current === null) return;
    dragTo(e.clientY);
  };

  const endDrag = () => {
    draggedRef.current = null;
    setDragValue(null);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const steps: Record<string, number> = {
      ArrowUp: 1,
      ArrowRight: 1,
      ArrowDown: -1,
      ArrowLeft: -1,
      PageUp: PAGE_STEPS,
      PageDown: -PAGE_STEPS,
      Home: -Infinity,
      End: Infinity,
    };
    if (!(e.key in steps)) return;
    // Keeps the global seek and volume shortcuts from also reacting to the key.
    e.preventDefault();
    e.stopPropagation();
    nudge(shown, steps[e.key]);
  };

  const toPercent = (v: number) => (max > min ? ((v - min) / (max - min)) * 100 : 0);
  const thumbPct = toPercent(shown);
  const originPct = toPercent(origin ?? min);
  const belowOrigin = origin !== undefined && shown < origin;

  return (
    <div
      ref={rootRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={shown}
      aria-valuetext={valueText?.(shown)}
      title={title}
      onKeyDown={onKeyDown}
      onDoubleClick={resetValue === undefined ? undefined : () => onChange(resetValue)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      className={cn(
        'group flex w-full min-w-5 cursor-ns-resize touch-none flex-col rounded-lg py-2 focus-visible:outline-2 focus-visible:outline-accent-pink',
        className,
      )}
      style={color ? cssVars({ '--fader-color': color }) : undefined}
    >
      <div ref={trackRef} className="pointer-events-none relative w-full flex-1">
        <div className="absolute inset-y-0 left-1/2 w-1.5 -translate-x-1/2 rounded-full bg-white/10" />
        {origin !== undefined && origin > min && (
          <div
            className="absolute left-1/2 h-px w-4 -translate-x-1/2 bg-fg-muted"
            style={{ bottom: `${originPct}%` }}
          />
        )}
        <div
          data-testid="fader-fill"
          className={cn(
            'absolute left-1/2 w-1.5 -translate-x-1/2 rounded-full',
            color ? 'bg-(--fader-color)' : belowOrigin ? 'bg-accent-cyan' : 'bg-accent-pink',
          )}
          style={{ bottom: `${Math.min(thumbPct, originPct)}%`, height: `${Math.abs(thumbPct - originPct)}%` }}
        />
        <div
          className={cn(
            'absolute left-1/2 h-3 w-5 -translate-x-1/2 translate-y-1/2 rounded-sm border-2 bg-fg shadow-panel motion-safe:transition-transform group-hover:scale-110',
            color ? 'border-(--fader-color)' : belowOrigin ? 'border-accent-cyan' : 'border-accent-pink',
          )}
          style={{ bottom: `${thumbPct}%` }}
        />
      </div>
    </div>
  );
}
