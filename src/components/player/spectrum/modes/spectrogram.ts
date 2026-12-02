/**
 * Spectrogram (foobar2000-style scrolling waterfall): time runs left, the newest column is at the
 * right edge; bass at the bottom. Two offscreen buffers at device resolution are ping-ponged, so a
 * frame copies the old image shifted left and paints only the new columns.
 */
import { resampleBands } from '../../../../utils/spectrumResample';
import type { Drawer } from '../drawState';
import { HEAT_STOPS, buildColorLut } from '../palette';

/** Scroll speed in CSS px per second of playing time. */
export const SPECTROGRAM_PX_PER_SEC = 48;
/** Most frequency rows painted per column (device px rows are merged above this). */
const MAX_ROWS = 96;
const GUIDE_COLOR = 'rgba(255, 255, 255, 0.06)';
/** The display bands span this range on a log axis (see `audio-engine` `DISPLAY_MIN_HZ`/`MAX_HZ`). */
const AXIS_MIN_HZ = 30;
const AXIS_MAX_HZ = 20_000;
const GUIDE_HZ = [100, 1_000, 10_000] as const;

interface ScrollState {
  /** Which buffer holds the current image (0 = a, 1 = b). */
  front: number;
  /** Fractional device pixels waiting to scroll. */
  pending: number;
}

/** Height fraction (0 = bottom) of a frequency on the log axis. */
export function spectrogramFraction(hz: number): number {
  return Math.log(hz / AXIS_MIN_HZ) / Math.log(AXIS_MAX_HZ / AXIS_MIN_HZ);
}

export const drawSpectrogram: Drawer = ({ ctx, width, height, dpr, dt, bands, count, isPlaying, rt }) => {
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(height * dpr));
  const lut = rt.cached('heat', () => buildColorLut(HEAT_STOPS, 256));
  const clearTo = (g: CanvasRenderingContext2D) => {
    g.fillStyle = lut[0];
    g.fillRect(0, 0, w, h);
  };
  const a = rt.layer('spec:a', w, h, clearTo);
  const b = rt.layer('spec:b', w, h, clearTo);
  if (!a || !b) return;
  const scroll = rt.cached<ScrollState>('spec:scroll', () => ({ front: 0, pending: 0 }));

  if (isPlaying) {
    scroll.pending += SPECTROGRAM_PX_PER_SEC * dpr * dt;
    const k = Math.min(w, Math.floor(scroll.pending));
    if (k >= 1) {
      scroll.pending -= k;
      const src = scroll.front === 0 ? a : b;
      const dst = scroll.front === 0 ? b : a;
      const g = dst.getContext('2d');
      if (g) {
        g.drawImage(src, -k, 0);
        const rows = Math.min(h, MAX_ROWS);
        const col = rt.scratch('spec:col', rows);
        resampleBands(bands, count, rows, col);
        const rowH = h / rows;
        for (let r = 0; r < rows; r++) {
          g.fillStyle = lut[Math.round(col[r] * 255)];
          g.fillRect(w - k, h - (r + 1) * rowH, k, rowH + 0.5);
        }
        scroll.front = 1 - scroll.front;
      }
    }
  }

  ctx.drawImage(scroll.front === 0 ? a : b, 0, 0, width, height);

  ctx.strokeStyle = GUIDE_COLOR;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const hz of GUIDE_HZ) {
    const y = Math.round(height * (1 - spectrogramFraction(hz))) + 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
};
