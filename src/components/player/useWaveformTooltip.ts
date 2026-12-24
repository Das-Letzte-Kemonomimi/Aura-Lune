import { useCallback, useRef, type RefObject } from 'react';
import { formatTime } from '../../utils/timeFormat';
import { fractionAtX, type WaveView } from './waveformView';

export interface UseWaveformTooltipOptions {
  durationMs: number;
  isScrolling: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  canvasWidthRef: RefObject<number>;
  hoverXRef: RefObject<number | null>;
  isDraggingRef: RefObject<boolean>;
  shownFraction: () => number;
  viewFor: (width: number) => WaveView;
}

/** The pill above the wave with the time under the pointer. */
export function useWaveformTooltip({
  durationMs,
  isScrolling,
  containerRef,
  canvasWidthRef,
  hoverXRef,
  isDraggingRef,
  shownFraction,
  viewFor,
}: UseWaveformTooltipOptions) {
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  /** Updates the hover timestamp pill imperatively (outside React state and outside the clipped canvas). */
  const placeTooltip = useCallback((point: { x: number; fraction: number; width: number } | null) => {
    const tip = tooltipRef.current;
    if (!tip) return;
    if (point === null || durationMs <= 0) {
      tip.style.display = 'none';
      tip.textContent = '';
      return;
    }
    const { x, fraction, width } = point;
    tip.textContent = formatTime(fraction * durationMs);
    tip.style.display = 'block';

    const halfWidth = tip.offsetWidth > 0 ? Math.max(24, tip.offsetWidth / 2 + 2) : 30;
    const clampedX =
      width > 0 ? Math.max(Math.min(halfWidth, width / 2), Math.min(width - Math.min(halfWidth, width / 2), x)) : x;
    tip.style.left = `${clampedX}px`;
  }, [durationMs]);

  const syncTooltip = useCallback(() => {
    const x = hoverXRef.current;
    const dragging = isDraggingRef.current;
    // The dragged DJ wave shows its time at the needle.
    if (x === null || (isScrolling && dragging)) {
      placeTooltip(null);
      return;
    }
    const width =
      canvasWidthRef.current > 0
        ? canvasWidthRef.current
        : (containerRef.current?.clientWidth || containerRef.current?.getBoundingClientRect().width || 0);
    placeTooltip({ x, fraction: dragging ? shownFraction() : fractionAtX(viewFor(width), x), width });
  }, [canvasWidthRef, containerRef, hoverXRef, isDraggingRef, isScrolling, placeTooltip, shownFraction, viewFor]);

  return { tooltipRef, placeTooltip, syncTooltip };
}
