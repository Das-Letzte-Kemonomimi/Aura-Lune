import React, { useEffect, useRef } from 'react';
import { clientPointToLocal, getDocumentZoom } from '../../utils/canvasDraw';
import type { WaveformCanvasProps } from './WaveformCanvas';
import { clampFraction, fractionAtX, type WaveView } from './waveformView';

/** Minimum shift (px) from which dragging the DJ wave counts as scrolling rather than a click. */
const SCROLL_DRAG_THRESHOLD_PX = 3;

interface WaveformDragOptions extends Pick<WaveformCanvasProps, 'onSeek' | 'onSeekPreview' | 'onSeekCommit' | 'onSeekCancel'> {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  hoverXRef: React.RefObject<number | null>;
  isDraggingRef: React.RefObject<boolean>;
  dragProgressRef: React.RefObject<number | null>;
  isDragging: boolean;
  setIsDragging: (dragging: boolean) => void;
  isScrolling: boolean;
  /** False without a known length or a way to seek. */
  seekable: boolean;
  /** The moment (0..1) shown now. */
  shownFraction: () => number;
  /** Where the track lies on a wave of this width, at the moment shown now. */
  viewFor: (width: number) => WaveView;
  syncTooltip: () => void;
  invalidate: () => void;
}

/**
 * Hovering, clicking and dragging on the waveform. The refs belong to the canvas, which draws from them.
 * A press on the whole-track styles scrubs to the pointer; the scrolling wave is pulled under its needle,
 * and a click without a pull goes to the clicked moment. Escape gives the drag up.
 */
export function useWaveformDrag({
  canvasRef,
  containerRef,
  hoverXRef,
  isDraggingRef,
  dragProgressRef,
  isDragging,
  setIsDragging,
  isScrolling,
  seekable,
  shownFraction,
  viewFor,
  syncTooltip,
  invalidate,
  onSeek,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
}: WaveformDragOptions) {
  // Scrolling DJ wave mode: dragging moves the track under a fixed needle (jog) instead of jumping to the cursor position
  const scrollDragStartXRef = useRef(0);
  const scrollDragStartRef = useRef(0);
  const scrollDragMovedRef = useRef(false);
  /** Width of the whole track (px) when the drag began. */
  const scrollTrackWidthRef = useRef(1);

  /**
   * Returns the position (0..1) pointed at by the cursor at `clientX`, its `x` relative to the canvas and the canvas width.
   * Falls back to the container rect when the canvas has 0 layout width (e.g. jsdom tests mocking `.waveform-container`).
   */
  const getPctFromClientX = (clientX: number): { pct: number; x: number; width: number } => {
    const canvas = canvasRef.current;
    const canvasRect = canvas?.getBoundingClientRect();
    const target = canvas && canvasRect && canvasRect.width > 0 ? canvas : containerRef.current;
    if (!target) return { pct: 0, x: 0, width: 0 };
    const { x: rawX, width } = clientPointToLocal(target, clientX, 0);
    const x = Math.max(0, Math.min(width, rawX));
    return { pct: fractionAtX(viewFor(width), x), x, width };
  };

  /** New progress (0..1) after dragging the DJ wave: the wave follows the cursor, so the track moves the opposite way. */
  const getScrollDragPct = (clientX: number): number => {
    const dx = (clientX - scrollDragStartXRef.current) / getDocumentZoom();
    return clampFraction(scrollDragStartRef.current - dx / scrollTrackWidthRef.current);
  };

  const beginDrag = (clientX: number, pct: number, x: number, width: number) => {
    const shown = shownFraction();
    isDraggingRef.current = true;
    setIsDragging(true);
    hoverXRef.current = x;

    if (isScrolling) {
      // The wave stays put until it is actually dragged, so a click lands on what is under the pointer.
      scrollDragStartXRef.current = clientX;
      scrollDragStartRef.current = shown;
      scrollDragMovedRef.current = false;
      scrollTrackWidthRef.current = Math.max(1, viewFor(width).trackWidth);
      dragProgressRef.current = shown * 100;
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
    syncTooltip();
    invalidate();
    onSeekPreview?.(pct);
  };

  /** Ends dragging and returns the position to seek to. */
  const endDrag = (clientX: number, pct: number): number => {
    const target = isScrolling && scrollDragMovedRef.current ? getScrollDragPct(clientX) : pct;
    stopDrag();
    return target;
  };

  const stopDrag = () => {
    isDraggingRef.current = false;
    scrollDragMovedRef.current = false;
    dragProgressRef.current = null;
    setIsDragging(false);
    syncTooltip();
    invalidate();
  };

  const cancelDrag = () => {
    if (!isDraggingRef.current) return;
    stopDrag();
    onSeekCancel?.();
  };

  const commitSeek = (target: number) => {
    if (onSeekCommit) {
      onSeekCommit(target);
    } else if (onSeek) {
      onSeek(target);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (!seekable) return;
    const { pct, x, width } = getPctFromClientX(e.clientX);

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture may throw if the pointer is already released or synthetic.
    }

    beginDrag(e.clientX, pct, x, width);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { pct, x } = getPctFromClientX(e.clientX);
    if (isDraggingRef.current) {
      moveDrag(e.clientX, pct, x);
      return;
    }
    hoverXRef.current = x;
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
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Pointer capture may already be released.
      }
      cancelDrag();
    }
    hoverXRef.current = null;
    syncTooltip();
    invalidate();
  };

  const handlePointerLeave = () => {
    if (!isDraggingRef.current) {
      hoverXRef.current = null;
      syncTooltip();
      invalidate();
    }
  };

  // The latest drag functions for the window listeners (registered only while dragging)
  const dragApiRef = useRef({ getPctFromClientX, moveDrag, endDrag, commitSeek, cancelDrag });
  useEffect(() => {
    dragApiRef.current = { getPctFromClientX, moveDrag, endDrag, commitSeek, cancelDrag };
  });

  // The wave can disappear during a drag (a new track starts): without this the seek would never end.
  useEffect(() => () => dragApiRef.current.cancelDrag(), []);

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

    const handleWindowPointerCancel = () => dragApiRef.current.cancelDrag();
    // Captured before the app's own Escape, which would close Full Screen.
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      dragApiRef.current.cancelDrag();
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerCancel);
    window.addEventListener('keydown', handleEscape, true);

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
      window.removeEventListener('keydown', handleEscape, true);
    };
  }, [isDragging, isDraggingRef]);

  return {
    pointerHandlers: {
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: handlePointerCancel,
      onPointerLeave: handlePointerLeave,
    },
    commitSeek,
  };
}
