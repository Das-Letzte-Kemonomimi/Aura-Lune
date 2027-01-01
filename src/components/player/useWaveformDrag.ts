import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { clientPointToLocal, getDocumentZoom } from '../../utils/canvasDraw';
import type { WavePoint } from './useWaveformTooltip';
import { clampFraction, fractionAtX, type WaveView } from './waveformView';

/** Minimum shift (px) from which dragging the DJ wave counts as scrolling rather than a click. */
const SCROLL_DRAG_THRESHOLD_PX = 3;

type WaveDrag = {
  /** The dragged moment (0..1). */
  fraction: number;
} & (
  | { kind: 'scrub' }
  /** The wave moves with the pointer under a fixed needle. It stays put until `moved`, so a click lands on what is under the pointer. */
  | { kind: 'pull'; startX: number; startFraction: number; trackWidth: number; moved: boolean }
);

/** What the pointer does on a wave. It stays in a ref, so hovering and dragging never render. */
export interface WavePointer {
  hover: { x: number; width: number } | null;
  drag: WaveDrag | null;
}

/** What the tooltip shows for the pointer: the dragged moment, or the hovered one. */
export function pointedMoment({ hover, drag }: WavePointer, viewFor: (width: number) => WaveView): WavePoint | null {
  // The pulled DJ wave shows its time at the needle.
  if (!hover || drag?.kind === 'pull') return null;
  return { ...hover, fraction: drag ? drag.fraction : fractionAtX(viewFor(hover.width), hover.x) };
}

/** What a seek bar reports, in ms. */
export interface SeekHandlers {
  onSeekPreview?: (positionMs: number) => void;
  onSeekCommit: (positionMs: number) => void;
  /** A drag was given up (Escape): the previewed position no longer counts. */
  onSeekCancel?: () => void;
}

interface WaveformDragOptions extends SeekHandlers {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  /** Written here; the canvas draws from it. */
  pointerRef: RefObject<WavePointer>;
  isScrolling: boolean;
  /** 0 while it is unknown: the wave cannot seek then. */
  durationMs: number;
  /** The moment (0..1) shown now. */
  shownFraction: () => number;
  /** Where the track lies on a wave of this width, at the moment shown now. */
  viewFor: (width: number) => WaveView;
  /** Shows the new state of the pointer. */
  refresh: () => void;
  onDraggingChange: (dragging: boolean) => void;
}

/**
 * Hovering, clicking and dragging on the waveform. A press on the whole-track styles scrubs to the pointer;
 * the scrolling wave is pulled under its needle, and a click without a pull goes to the clicked moment.
 * Escape gives the drag up.
 */
export function useWaveformDrag({
  canvasRef,
  pointerRef,
  isScrolling,
  durationMs,
  shownFraction,
  viewFor,
  refresh,
  onDraggingChange,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
}: WaveformDragOptions) {
  /** Ends the window listeners of the drag. */
  const stopListeningRef = useRef(() => {});
  const toMs = (fraction: number) => Math.round(fraction * durationMs);

  /** The moment under the pointer, its `x` on the canvas and the width of the canvas. */
  const pointAt = (canvas: Element, clientX: number): WavePoint => {
    const local = clientPointToLocal(canvas, clientX, 0);
    const x = Math.max(0, Math.min(local.width, local.x));
    return { fraction: fractionAtX(viewFor(local.width), x), x, width: local.width };
  };

  const endDrag = () => {
    stopListeningRef.current();
    pointerRef.current.drag = null;
    onDraggingChange(false);
    refresh();
  };

  /** Brings the drag to the pointer. False for a press that has not pulled the scrolling wave yet. */
  const follow = (drag: WaveDrag, canvas: Element, clientX: number): boolean => {
    if (drag.kind === 'scrub') {
      const { fraction, x, width } = pointAt(canvas, clientX);
      drag.fraction = fraction;
      pointerRef.current.hover = { x, width };
      return true;
    }
    const shift = (clientX - drag.startX) / getDocumentZoom();
    drag.moved ||= Math.abs(shift) >= SCROLL_DRAG_THRESHOLD_PX;
    // The wave follows the pointer, so the track moves the opposite way.
    if (drag.moved) drag.fraction = clampFraction(drag.startFraction - shift / drag.trackWidth);
    return drag.moved;
  };

  const moveDrag = (clientX: number) => {
    const { drag } = pointerRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas || !follow(drag, canvas, clientX)) return;
    refresh();
    onSeekPreview?.(toMs(drag.fraction));
  };

  const dropDrag = (clientX: number) => {
    const { drag } = pointerRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas) return;
    const target = follow(drag, canvas, clientX) ? drag.fraction : pointAt(canvas, clientX).fraction;
    endDrag();
    onSeekCommit(toMs(target));
  };

  const cancelDrag = () => {
    if (!pointerRef.current.drag) return;
    endDrag();
    onSeekCancel?.();
  };

  const hoverAt = (clientX: number | null) => {
    const canvas = canvasRef.current;
    pointerRef.current.hover = canvas && clientX !== null ? pointAt(canvas, clientX) : null;
    refresh();
  };

  // The window listeners live longer than one render, so they call the latest functions.
  const latestRef = useRef({ moveDrag, dropDrag, cancelDrag, hoverAt });
  useEffect(() => {
    latestRef.current = { moveDrag, dropDrag, cancelDrag, hoverAt };
  });

  // The wave can disappear under the pointer (a new track starts): without this a drag would never end.
  useEffect(
    () => () => {
      latestRef.current.cancelDrag();
      latestRef.current.hoverAt(null);
    },
    [],
  );

  /** A drag is followed on the window, because the pointer may leave the wave. */
  const listenOnWindow = () => {
    stopListeningRef.current();
    const listeners = new AbortController();
    stopListeningRef.current = () => listeners.abort();
    const { signal } = listeners;
    window.addEventListener('pointermove', (e) => latestRef.current.moveDrag(e.clientX), { signal });
    window.addEventListener('pointerup', (e) => latestRef.current.dropDrag(e.clientX), { signal });
    window.addEventListener('pointercancel', () => latestRef.current.cancelDrag(), { signal });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      latestRef.current.cancelDrag();
    };
    // Captured before the app's own Escape, which would close Full Screen.
    window.addEventListener('keydown', onKeyDown, { capture: true, signal });
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    const canvas = canvasRef.current;
    if (e.button !== 0 || durationMs <= 0 || !canvas) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture may throw if the pointer is already released or synthetic.
    }
    const { fraction, x, width } = pointAt(canvas, e.clientX);
    pointerRef.current.hover = { x, width };
    listenOnWindow();
    onDraggingChange(true);
    if (isScrolling) {
      const shown = shownFraction();
      const trackWidth = Math.max(1, viewFor(width).trackWidth);
      pointerRef.current.drag = { kind: 'pull', fraction: shown, startX: e.clientX, startFraction: shown, trackWidth, moved: false };
      refresh();
      return;
    }
    pointerRef.current.drag = { kind: 'scrub', fraction };
    refresh();
    onSeekPreview?.(toMs(fraction));
  };

  const isDragging = () => pointerRef.current.drag !== null;
  return {
    onPointerDown,
    onPointerMove: (e: ReactPointerEvent) => isDragging() || hoverAt(e.clientX),
    onPointerLeave: () => isDragging() || hoverAt(null),
    onPointerCancel: () => hoverAt(null),
  };
}
