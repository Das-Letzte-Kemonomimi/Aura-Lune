import { useRef } from 'react';
import { formatTime } from '../../utils/timeFormat';

/** The moment (0..1) under the pointer at `x` on a wave of this width (px). */
export interface WavePoint {
  x: number;
  fraction: number;
  width: number;
}

/** The pill above the wave with the time under the pointer. It is moved outside React, or every move would render. */
export function useWaveformTooltip(durationMs: number) {
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  const placeTooltip = (point: WavePoint | null) => {
    const tip = tooltipRef.current;
    if (!tip) return;
    if (point === null || durationMs <= 0) {
      tip.style.display = 'none';
      tip.textContent = '';
      return;
    }
    tip.textContent = formatTime(point.fraction * durationMs);
    tip.style.display = 'block';
    const halfTip = tip.offsetWidth > 0 ? Math.max(24, tip.offsetWidth / 2 + 2) : 30;
    const margin = Math.min(halfTip, point.width / 2);
    tip.style.left = `${Math.min(point.width - margin, Math.max(margin, point.x))}px`;
  };

  return { tooltipRef, placeTooltip };
}
