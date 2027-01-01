import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { clampDpr, computeBackingSize, getDocumentZoom } from '../utils/canvasDraw';
import { useFrameLoop, type BackgroundPace } from './useFrameLoop';
import { useStableCallback } from './useStableCallback';

export interface CanvasSize {
  /** CSS size (px). */
  width: number;
  height: number;
  dpr: number;
}

export interface CanvasFrame extends CanvasSize {
  /** Context with the transform set: drawing coordinates are in CSS pixels. */
  ctx: CanvasRenderingContext2D;
  dt: number;
  now: number;
}

export interface CanvasLoopOptions {
  active?: boolean;
  maxFps?: number;
  /** What the loop does while the window is in the background (see `useFrameLoop`). */
  inBackground?: BackgroundPace;
  /** `'device'` = `devicePixelRatio` (sharp on HiDPI, max 2×); a number = a fixed scale (e.g. 1). Default `'device'`. */
  pixelRatio?: 'device' | number;
  /** Clear the canvas before each frame (default `true`). */
  clear?: boolean;
  /** Called after a size/DPR change (e.g. to rebuild offscreen layers and gradient caches). */
  onResize?: (size: CanvasSize) => void;
}

/**
 * Canvas drawing loop: size from ResizeObserver, buffer reallocated only on a real change
 * (rounded, so no flicker with a fractional DPR), transform set once per size change.
 *
 * A `draw` that returns `false` puts the loop to sleep (e.g. paused + settled state); `invalidate()` wakes it and draws a frame.
 * The loop also sleeps while the window is hidden and the element is not visible (see `useFrameLoop`).
 */
export function useCanvasLoop(
  draw: (frame: CanvasFrame) => boolean | void,
  { active = true, maxFps, inBackground, pixelRatio = 'device', clear = true, onResize }: CanvasLoopOptions = {},
): { canvasRef: RefObject<HTMLCanvasElement | null>; invalidate: () => void } {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const sizeRef = useRef<CanvasSize>({ width: 0, height: 0, dpr: 1 });

  const { wake, redraw } = useFrameLoop(
    ({ dt, now }) => {
      const canvas = canvasRef.current;
      if (!canvas) return false;
      const ctx = (ctxRef.current ??= canvas.getContext('2d'));
      const { width, height, dpr } = sizeRef.current;
      // No context (e.g. jsdom) or an element without a size → sleep until the next measurement/invalidate.
      if (!ctx || width <= 0 || height <= 0) return false;
      if (clear) ctx.clearRect(0, 0, width, height);
      return draw({ ctx, width, height, dpr, dt, now });
    },
    { active, maxFps, inBackground, target: canvasRef },
  );

  const measure = useStableCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const dpr = pixelRatio === 'device' ? clampDpr((window.devicePixelRatio || 1) * getDocumentZoom(), 3) : pixelRatio;
    const prev = sizeRef.current;
    if (width === prev.width && height === prev.height && dpr === prev.dpr) return;

    sizeRef.current = { width, height, dpr };
    if (width > 0 && height > 0) {
      ctxRef.current ??= canvas.getContext('2d');
      const backing = computeBackingSize(width, height, dpr);
      // Assigning width/height clears the buffer and resets the context state, so it happens only on a change.
      if (canvas.width !== backing.width) canvas.width = backing.width;
      if (canvas.height !== backing.height) canvas.height = backing.height;
      ctxRef.current?.setTransform(backing.width / width, 0, 0, backing.height / height, 0, 0);
    }
    onResize?.(sizeRef.current);
    redraw();
  });

  // Measure before the first paint: no frame with the default 300×150 buffer stretched over the element.
  useLayoutEffect(() => {
    measure();
  }, [measure, pixelRatio]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    // The window `resize` also catches devicePixelRatio changes (zoom, moving to another monitor).
    window.addEventListener('resize', measure);
    // Watch CSS `zoom` changes on `<html>` (UI Scale) so the backing buffer scales 1:1 with physical pixels.
    const styleObserver = new MutationObserver(measure);
    styleObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => {
      observer.disconnect();
      styleObserver.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  return { canvasRef, invalidate: wake };
}
