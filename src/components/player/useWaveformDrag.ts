import React, { useEffect, useRef } from 'react';
import { clientPointToLocal, getDocumentZoom } from '../../utils/canvasDraw';
import type { WaveformCanvasProps } from './WaveformCanvas';

/** Position of the fixed DJ needle as a fraction of the width (centre). */
export const SCROLL_PLAYHEAD_RATIO = 0.5;

/** Minimum shift (px) from which dragging the DJ wave counts as scrolling rather than a click. */
const SCROLL_DRAG_THRESHOLD_PX = 3;

interface WaveformDragOptions extends Pick<WaveformCanvasProps, 'onSeek' | 'onSeekPreview' | 'onSeekCommit'> {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  hoverXRef: React.RefObject<number | null>;
  hoverPctRef: React.RefObject<number | null>;
  isDraggingRef: React.RefObject<boolean>;
  dragProgressRef: React.RefObject<number | null>;
  isDragging: boolean;
  setIsDragging: (dragging: boolean) => void;
  isScrolling: boolean;
  progress: number;
  scrollTotalWidth: number;
  syncTooltip: () => void;
  invalidate: () => void;
}

/** Hovering and drag-to-seek on the waveform. The refs belong to the canvas, which draws from them. */
export function useWaveformDrag({
  canvasRef,
  containerRef,
  hoverXRef,
  hoverPctRef,
  isDraggingRef,
  dragProgressRef,
  isDragging,
  setIsDragging,
  isScrolling,
  progress,
  scrollTotalWidth,
  syncTooltip,
  invalidate,
  onSeek,
  onSeekPreview,
  onSeekCommit,
}: WaveformDragOptions) {
  // Scrolling DJ wave mode: dragging moves the track under a fixed needle (jog) instead of jumping to the cursor position
  const scrollDragStartXRef = useRef(0);
  const scrollDragStartProgressRef = useRef(0);
  const scrollDragMovedRef = useRef(false);

  /**
   * Returns the position (0..1) pointed at by the cursor at `clientX` and its `x` relative to the canvas.
   * Falls back to the container rect when the canvas has 0 layout width (e.g. jsdom tests mocking `.waveform-container`).
   */
  const getPctFromClientX = (clientX: number): { pct: number; x: number } => {
    const canvas = canvasRef.current;
    const canvasRect = canvas?.getBoundingClientRect();
    const target = canvas && canvasRect && canvasRect.width > 0 ? canvas : containerRef.current;
    if (!target) return { pct: 0, x: 0 };
    const { x: rawX, width } = clientPointToLocal(target, clientX, 0);
    const x = Math.max(0, Math.min(width, rawX));
    if (isScrolling) {
      const base = (isDraggingRef.current && dragProgressRef.current !== null ? dragProgressRef.current : progress) / 100;
      const pct = base + (x - width * SCROLL_PLAYHEAD_RATIO) / scrollTotalWidth;
      return { pct: Math.max(0, Math.min(1, pct)), x };
    }
    const pct = width > 0 ? x / width : 0;
    return { pct, x };
  };

  /** New progress (0..1) after dragging the DJ wave: the wave follows the cursor, so the track moves the opposite way. */
  const getScrollDragPct = (clientX: number): number => {
    const dx = (clientX - scrollDragStartXRef.current) / getDocumentZoom();
    const next = scrollDragStartProgressRef.current - (dx / scrollTotalWidth) * 100;
    return Math.max(0, Math.min(100, next)) / 100;
  };

  const beginDrag = (clientX: number, pct: number, x: number) => {
    isDraggingRef.current = true;
    setIsDragging(true);
    hoverXRef.current = x;
    hoverPctRef.current = pct;

    if (isScrolling) {
      // The wave stays put until it is actually dragged; a click alone does not seek.
      scrollDragStartXRef.current = clientX;
      scrollDragStartProgressRef.current = progress;
      scrollDragMovedRef.current = false;
      dragProgressRef.current = progress;
      syncTooltip();
      invalidate();
      return;
    }

    dragProgressRef.current = pct * 100;
    syncTooltip();
    invalidate();
    onSeekPreview?.(pct);
  };

  const moveDrag = (clientX: number, pct: number, x: number) => {
    if (isScrolling) {
      if (!scrollDragMovedRef.current) {
        if (Math.abs(clientX - scrollDragStartXRef.current) / getDocumentZoom() < SCROLL_DRAG_THRESHOLD_PX) return;
        scrollDragMovedRef.current = true;
      }
      const nextPct = getScrollDragPct(clientX);
      dragProgressRef.current = nextPct * 100;
      syncTooltip();
      invalidate();
      onSeekPreview?.(nextPct);
      return;
    }

    dragProgressRef.current = pct * 100;
    hoverXRef.current = x;
    hoverPctRef.current = pct;
    syncTooltip();
    invalidate();
    onSeekPreview?.(pct);
  };

  /** Ends dragging; returns the position to commit, or null when nothing needs seeking. */
  const endDrag = (clientX: number, pct: number): number | null => {
    isDraggingRef.current = false;
    setIsDragging(false);

    let result: number | null;
    if (isScrolling) {
      result = scrollDragMovedRef.current ? getScrollDragPct(clientX) : null;
      scrollDragMovedRef.current = false;
    } else {
      result = typeof clientX === 'number' && !isNaN(clientX)
        ? pct
        : (dragProgressRef.current !== null ? dragProgressRef.current / 100 : pct);
    }

    dragProgressRef.current = null;
    syncTooltip();
    invalidate();
    return result;
  };

  const commitSeek = (target: number | null) => {
    if (target === null) return;
    if (onSeekCommit) {
      onSeekCommit(target);
    } else if (onSeek) {
      onSeek(target);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (!onSeek && !onSeekCommit && !onSeekPreview) return;
    const { pct, x } = getPctFromClientX(e.clientX);

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture may throw if the pointer is already released or synthetic.
    }

    beginDrag(e.clientX, pct, x);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { pct, x } = getPctFromClientX(e.clientX);
    if (isDraggingRef.current) {
      moveDrag(e.clientX, pct, x);
      return;
    }
    hoverXRef.current = x;
    hoverPctRef.current = pct;
    syncTooltip();
    invalidate();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Pointer capture may already be released on pointerup/cancel.
    }

    const { pct } = getPctFromClientX(e.clientX);
    commitSeek(endDrag(e.clientX, pct));
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      setIsDragging(false);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Pointer capture may already be released.
      }
      scrollDragMovedRef.current = false;
      dragProgressRef.current = null;
    }
    hoverXRef.current = null;
    hoverPctRef.current = null;
    syncTooltip();
    invalidate();
  };

  const handlePointerLeave = () => {
    if (!isDraggingRef.current) {
      hoverXRef.current = null;
      hoverPctRef.current = null;
      syncTooltip();
      invalidate();
    }
  };

  // The latest drag functions for the window listeners (registered only while dragging)
  const dragApiRef = useRef({ getPctFromClientX, moveDrag, endDrag, commitSeek });
  useEffect(() => {
    dragApiRef.current = { getPctFromClientX, moveDrag, endDrag, commitSeek };
  });

  // Window-level drag handling, in case the cursor leaves the container
  useEffect(() => {
    if (!isDragging) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      const api = dragApiRef.current;
      const { pct, x } = api.getPctFromClientX(e.clientX);
      api.moveDrag(e.clientX, pct, x);
    };

    const handleWindowPointerUp = (e: PointerEvent) => {
      if (!isDraggingRef.current) return;
      const api = dragApiRef.current;
      const { pct } = api.getPctFromClientX(e.clientX);
      api.commitSeek(api.endDrag(e.clientX, pct));
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [isDragging, isDraggingRef]);

  return {
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerUp,
    onPointerCancel: handlePointerCancel,
    onPointerLeave: handlePointerLeave,
  };
}
