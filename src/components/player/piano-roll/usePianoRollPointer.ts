import React, { useEffect, useRef } from 'react';
import { clientPointToLocal } from '../../../utils/canvasDraw';
import {
  clamp,
  clampOriginMs,
  minimapRect,
  rollRect,
  xToTime,
  zoomAround,
  MAX_PX_PER_SEC,
  MIN_PX_PER_SEC,
  ROW_HEIGHT_MAX,
  ROW_HEIGHT_MIN,
  type Layout,
  type PitchAxis,
  type TimeAxis,
} from './pianoRollModel';
import { scrollbarGeometry } from './pianoRollFrame';
import type { PianoRollCanvasProps, PianoRollViewChange, PianoRollViewMode } from './PianoRollCanvas';

/** Cursor movement (px) above which a click becomes a drag (panning). */
const DRAG_THRESHOLD_PX = 4;
/** Width of the scrollbar grab zone (easier to hit than 6 px). */
const SCROLLBAR_HIT_WIDTH = 14;

/** Where the last frame drew things, for turning a pointer position into a note, time or row. */
export interface FrameGeometry {
  layout: Layout;
  time: TimeAxis;
  pitch: PitchAxis;
  /** Maximum scroll in rows (0 = everything fits). */
  maxScroll: number;
}

interface DragState {
  region: 'roll' | 'minimap' | 'vscroll';
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  moved: boolean;
  /** The horizontal movement crossed the threshold → the time changes (and Follow is left). */
  panningTime: boolean;
}

interface PianoRollPointerOptions {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  wrapRef: React.RefObject<HTMLDivElement | null>;
  tooltipRef: React.RefObject<HTMLDivElement | null>;
  propsRef: React.RefObject<PianoRollCanvasProps>;
  viewRef: React.RefObject<{ mode: PianoRollViewMode; pxPerSec: number; rowHeight: PianoRollCanvasProps['rowHeight'] }>;
  geometryRef: React.RefObject<FrameGeometry | null>;
  freeOriginRef: React.RefObject<number>;
  scrollRowsRef: React.RefObject<number>;
  autoVerticalRef: React.RefObject<boolean>;
  lastPxPerSecRef: React.RefObject<number>;
  hoverPosRef: React.RefObject<{ x: number; y: number } | null>;
  invalidate: () => void;
}

/** Seeking, panning, scrolling and zooming with the pointer and wheel. The refs belong to the canvas, which draws from them. */
export function usePianoRollPointer({
  canvasRef,
  wrapRef,
  tooltipRef,
  propsRef,
  viewRef,
  geometryRef,
  freeOriginRef,
  scrollRowsRef,
  autoVerticalRef,
  lastPxPerSecRef,
  hoverPosRef,
  invalidate,
}: PianoRollPointerOptions) {
  const dragRef = useRef<DragState | null>(null);

  const toLocal = (clientX: number, clientY: number) => {
    const el = canvasRef.current;
    if (!el) return { x: clientX, y: clientY };
    const { x, y } = clientPointToLocal(el, clientX, clientY);
    return { x, y };
  };

  const setView = (change: PianoRollViewChange) => {
    viewRef.current = { ...viewRef.current, ...change };
    propsRef.current.onViewChange(change);
    invalidate();
  };

  const seekTo = (ms: number) => {
    const duration = propsRef.current.durationMs;
    propsRef.current.onSeek(Math.round(clamp(ms, 0, duration > 0 ? duration : Infinity)));
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const geo = geometryRef.current;
    if (e.button !== 0 || !geo) return;
    const { x, y } = toLocal(e.clientX, e.clientY);
    const roll = rollRect(geo.layout);
    const mm = minimapRect(geo.layout);
    let region: DragState['region'] | null = null;
    if (x >= roll.x && x <= roll.x + roll.w && y >= roll.y && y <= roll.y + roll.h) region = 'roll';
    else if (geo.layout.minimapHeight > 0 && x >= mm.x && y >= mm.y) region = 'minimap';
    if (!region) return;
    if (region === 'roll' && geo.maxScroll > 0 && x >= roll.x + roll.w - SCROLLBAR_HIT_WIDTH) {
      region = 'vscroll';
      // A click on the track puts the thumb under the cursor; further dragging moves it smoothly.
      const bar = scrollbarGeometry(roll, roll.h / geo.pitch.keyHeight, geo.maxScroll, geo.pitch.scrollRows);
      if (y < bar.thumbY || y > bar.thumbY + bar.thumbH) {
        scrollVertically(((y - roll.y - bar.thumbH / 2) / bar.travel) * geo.maxScroll, 'absolute');
      }
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { region, startX: x, startY: y, lastX: x, lastY: y, moved: false, panningTime: false };
  };

  /** Manual vertical scrolling does not leave Follow in time; it only turns off the automatic centring. */
  const scrollVertically = (rows: number, kind: 'delta' | 'absolute') => {
    autoVerticalRef.current = false;
    scrollRowsRef.current = kind === 'delta' ? scrollRowsRef.current + rows : rows;
    invalidate();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = toLocal(e.clientX, e.clientY);
    hoverPosRef.current = { x, y };
    const tip = tooltipRef.current;
    if (tip) {
      const w = wrapRef.current?.clientWidth ?? 0;
      // Tooltip to the right of the cursor, or to the left near the right edge.
      const flip = w > 0 && x > w * 0.6;
      tip.style.transform = `translate(${Math.round(x + (flip ? -12 : 14))}px, ${Math.round(y + 14)}px)${flip ? ' translateX(-100%)' : ''}`;
    }

    const drag = dragRef.current;
    const geo = geometryRef.current;
    if (drag && geo && drag.region === 'vscroll') {
      const roll = rollRect(geo.layout);
      const bar = scrollbarGeometry(roll, roll.h / geo.pitch.keyHeight, geo.maxScroll, geo.pitch.scrollRows);
      drag.moved = true;
      scrollVertically(((y - drag.lastY) / bar.travel) * geo.maxScroll, 'delta');
      drag.lastY = y;
    }
    if (drag && geo && drag.region === 'roll') {
      if (!drag.moved && Math.abs(x - drag.startX) + Math.abs(y - drag.startY) >= DRAG_THRESHOLD_PX) drag.moved = true;
      if (drag.moved) {
        // A vertical drag scrolls the rows and keeps Follow; only horizontal movement shifts the time (→ Free).
        if (!drag.panningTime && Math.abs(x - drag.startX) >= DRAG_THRESHOLD_PX) {
          drag.panningTime = true;
          if (viewRef.current.mode !== 'free') setView({ mode: 'free' });
        }
        if (drag.panningTime) {
          const p = propsRef.current;
          const roll = rollRect(geo.layout);
          const pxPerSec = viewRef.current.pxPerSec;
          freeOriginRef.current = clampOriginMs(
            freeOriginRef.current - ((x - drag.lastX) / pxPerSec) * 1000,
            p.durationMs,
            roll.w,
            pxPerSec,
          );
        }
        if (geo.maxScroll > 0) scrollVertically(-(y - drag.lastY) / geo.pitch.keyHeight, 'delta');
      }
      drag.lastX = x;
      drag.lastY = y;
    }
    invalidate();
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    const geo = geometryRef.current;
    if (!drag || !geo || drag.moved || drag.region === 'vscroll') return;
    const { x } = toLocal(e.clientX, e.clientY);
    if (drag.region === 'roll') {
      seekTo(xToTime(geo.time, x));
      return;
    }
    const mm = minimapRect(geo.layout);
    if (mm.w > 0) seekTo(((x - mm.x) / mm.w) * propsRef.current.durationMs);
  };

  const onPointerLeave = () => {
    hoverPosRef.current = null;
    invalidate();
  };

  // A native `wheel` listener with `passive: false`: React attaches `onWheel` as passive, so modal scrolling could not be cancelled.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      const geo = geometryRef.current;
      if (!geo) return;
      e.preventDefault();
      const { x } = toLocal(e.clientX, e.clientY);
      const roll = rollRect(geo.layout);
      const p = propsRef.current;
      const delta = e.deltaY || e.deltaX;
      const view = viewRef.current;

      if (e.altKey) {
        // Alt+wheel: row height; the row under the cursor stays under the cursor.
        const { y } = toLocal(e.clientX, e.clientY);
        const oldHeight = geo.pitch.keyHeight;
        const next = clamp(oldHeight * Math.exp(-(e.deltaY || e.deltaX) * 0.0015), ROW_HEIGHT_MIN, ROW_HEIGHT_MAX);
        const rowUnderCursor = (y - roll.y) / oldHeight + geo.pitch.scrollRows;
        scrollRowsRef.current = rowUnderCursor - (y - roll.y) / next;
        autoVerticalRef.current = false;
        setView({ rowHeight: next });
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        const next = clamp(view.pxPerSec * Math.exp(-delta * 0.0015), MIN_PX_PER_SEC, MAX_PX_PER_SEC);
        if (view.mode === 'free') {
          const zoomed = zoomAround(geo.time, clamp(x, roll.x, roll.x + roll.w), next);
          freeOriginRef.current = clampOriginMs(zoomed.originMs, p.durationMs, roll.w, zoomed.pxPerSec);
        }
        lastPxPerSecRef.current = next;
        setView({ pxPerSec: next });
        return;
      }
      // The wheel scrolls the rows (without leaving Follow) when there is something to scroll; Shift and horizontal movement (touchpad)
      // shift the time. When all rows fit, the wheel shifts the time as before.
      const canScrollRows = geo.maxScroll > 0;
      const wantsRows = canScrollRows && !e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX);
      if (wantsRows) {
        scrollVertically(e.deltaY / geo.pitch.keyHeight, 'delta');
        return;
      }
      if (view.mode !== 'free') setView({ mode: 'free' });
      freeOriginRef.current = clampOriginMs(
        freeOriginRef.current + (delta / view.pxPerSec) * 1000,
        p.durationMs,
        roll.w,
        view.pxPerSec,
      );
      invalidate();
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
    // `toLocal`/`setView` read only refs, so the handler is stable.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [canvasRef, invalidate]);

  const onPointerCancel = () => {
    dragRef.current = null;
  };

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave };
}
