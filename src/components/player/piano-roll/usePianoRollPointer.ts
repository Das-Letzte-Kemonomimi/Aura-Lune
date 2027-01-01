import React, { useEffect, useRef } from 'react';
import { useStableCallback } from '../../../hooks/useStableCallback';
import { clientPointToLocal } from '../../../utils/canvasDraw';
import type { PianoRollCanvasProps, RollView, RollCamera } from './PianoRollCanvas';
import { scrollbarGeometry, type RollFrame } from './pianoRollFrame';
import {
  clamp,
  clampOriginMs,
  contains,
  MAX_PX_PER_SEC,
  MIN_PX_PER_SEC,
  ROW_HEIGHT_MAX,
  ROW_HEIGHT_MIN,
  xToTime,
  zoomAround,
} from './pianoRollModel';

/** Cursor movement (px) above which a click becomes a drag (panning). */
const DRAG_THRESHOLD_PX = 4;
/** Width of the scrollbar grab zone (easier to hit than 6 px). */
const SCROLLBAR_HIT_WIDTH = 14;
/** How fast the wheel zooms, per px it turns. */
const WHEEL_ZOOM_RATE = 0.0015;

interface Point {
  x: number;
  y: number;
}

type Drag =
  | { kind: 'minimap' }
  | { kind: 'scrollbar'; lastY: number }
  /** `panningTime`: it also moved sideways, so the time shifts (and Follow is left). */
  | { kind: 'roll'; start: Point; last: Point; moved: boolean; panningTime: boolean };

interface PianoRollPointerOptions extends Pick<PianoRollCanvasProps, 'durationMs' | 'onViewChange' | 'onSeek'> {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  /** Moved here; the canvas draws from it. */
  cameraRef: React.RefObject<RollCamera>;
  /** The last frame drawn, for turning a pointer position into a time or row. */
  frameRef: React.RefObject<RollFrame | null>;
  onHover: (point: Point | null) => void;
  invalidate: () => void;
}

/** Seeking, panning, scrolling and zooming with the pointer and wheel. */
export function usePianoRollPointer({
  canvasRef,
  cameraRef,
  frameRef,
  durationMs,
  onHover,
  invalidate,
  onViewChange,
  onSeek,
}: PianoRollPointerOptions) {
  const dragRef = useRef<Drag | null>(null);

  const setView = (change: Partial<RollView>) => {
    Object.assign(cameraRef.current, change);
    onViewChange(change);
  };

  const seekTo = (ms: number) => onSeek(Math.round(clamp(ms, 0, durationMs > 0 ? durationMs : Infinity)));

  /** Scrolling by hand does not leave Follow in time; it only turns off the automatic row tracking. */
  const scrollTo = (rows: number) => {
    cameraRef.current.followsRows = false;
    cameraRef.current.scrollRows = rows;
  };
  const scrollBy = (rows: number) => scrollTo(cameraRef.current.scrollRows + rows);

  const panBy = (px: number, { roll }: RollFrame) => {
    const camera = cameraRef.current;
    if (camera.mode !== 'free') setView({ mode: 'free' });
    camera.originMs = clampOriginMs(camera.originMs + (px / camera.pxPerSec) * 1000, durationMs, roll.w, camera.pxPerSec);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const frame = frameRef.current;
    if (e.button !== 0 || !frame) return;
    const point = clientPointToLocal(e.currentTarget, e.clientX, e.clientY);
    const { roll, minimap, maxScroll } = frame;
    if (minimap && contains(minimap, point.x, point.y)) {
      dragRef.current = { kind: 'minimap' };
    } else if (!contains(roll, point.x, point.y)) {
      return;
    } else if (maxScroll > 0 && point.x >= roll.x + roll.w - SCROLLBAR_HIT_WIDTH) {
      dragRef.current = { kind: 'scrollbar', lastY: point.y };
      // A click on the track puts the thumb under the cursor; further dragging moves it smoothly.
      const { thumbY, thumbH, travel } = scrollbarGeometry(frame);
      if (point.y < thumbY || point.y > thumbY + thumbH) {
        scrollTo(((point.y - roll.y - thumbH / 2) / travel) * maxScroll);
        invalidate();
      }
    } else {
      dragRef.current = { kind: 'roll', start: point, last: point, moved: false, panningTime: false };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const dragTo = (drag: Drag, point: Point, frame: RollFrame) => {
    if (drag.kind === 'scrollbar') {
      scrollBy(((point.y - drag.lastY) / scrollbarGeometry(frame).travel) * frame.maxScroll);
      drag.lastY = point.y;
    }
    if (drag.kind !== 'roll') return;
    const { start, last } = drag;
    drag.last = point;
    drag.moved ||= Math.abs(point.x - start.x) + Math.abs(point.y - start.y) >= DRAG_THRESHOLD_PX;
    drag.panningTime ||= Math.abs(point.x - start.x) >= DRAG_THRESHOLD_PX;
    // A vertical drag scrolls the rows and keeps Follow; only horizontal movement shifts the time (→ Free).
    if (drag.panningTime) panBy(last.x - point.x, frame);
    if (drag.moved && frame.maxScroll > 0) scrollBy((last.y - point.y) / frame.pitch.keyHeight);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const point = clientPointToLocal(e.currentTarget, e.clientX, e.clientY);
    onHover(point);
    if (dragRef.current && frameRef.current) dragTo(dragRef.current, point, frameRef.current);
    invalidate();
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    const frame = frameRef.current;
    dragRef.current = null;
    if (!drag || !frame) return;
    const { x } = clientPointToLocal(e.currentTarget, e.clientX, e.clientY);
    if (drag.kind === 'minimap' && frame.minimap) seekTo(((x - frame.minimap.x) / frame.minimap.w) * durationMs);
    if (drag.kind === 'roll' && !drag.moved) seekTo(xToTime(frame.time, x));
  };

  const zoomRows = (factor: number, y: number, { roll, pitch }: RollFrame) => {
    // The row under the cursor stays under the cursor.
    const next = clamp(pitch.keyHeight * factor, ROW_HEIGHT_MIN, ROW_HEIGHT_MAX);
    scrollTo((y - roll.y) / pitch.keyHeight + pitch.scrollRows - (y - roll.y) / next);
    setView({ rowHeight: next });
  };

  const zoomTime = (factor: number, x: number, { roll, time }: RollFrame) => {
    const camera = cameraRef.current;
    const pxPerSec = clamp(camera.pxPerSec * factor, MIN_PX_PER_SEC, MAX_PX_PER_SEC);
    if (camera.mode === 'free') {
      const zoomed = zoomAround(time, clamp(x, roll.x, roll.x + roll.w), pxPerSec);
      camera.originMs = clampOriginMs(zoomed.originMs, durationMs, roll.w, pxPerSec);
    }
    setView({ pxPerSec });
  };

  const onWheel = useStableCallback((e: WheelEvent) => {
    const canvas = canvasRef.current;
    const frame = frameRef.current;
    if (!canvas || !frame) return;
    e.preventDefault();
    const { x, y } = clientPointToLocal(canvas, e.clientX, e.clientY);
    const delta = e.deltaY || e.deltaX;
    const factor = Math.exp(-delta * WHEEL_ZOOM_RATE);
    // The wheel scrolls the rows (without leaving Follow) when there is something to scroll; Shift and horizontal
    // movement (touchpad) shift the time. When all rows fit, the wheel shifts the time as well.
    const wantsRows = frame.maxScroll > 0 && !e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX);
    if (e.altKey) zoomRows(factor, y, frame);
    else if (e.ctrlKey || e.metaKey) zoomTime(factor, x, frame);
    else if (wantsRows) scrollBy(e.deltaY / frame.pitch.keyHeight);
    else panBy(delta, frame);
    invalidate();
  });

  // A native listener with `passive: false`: React attaches `onWheel` as passive, so modal scrolling could not be cancelled.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [canvasRef, onWheel]);

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel: () => {
      dragRef.current = null;
    },
    onPointerLeave: () => {
      onHover(null);
      invalidate();
    },
  };
}
