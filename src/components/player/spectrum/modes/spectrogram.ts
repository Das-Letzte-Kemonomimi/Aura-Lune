/**
 * Spectrogram (foobar2000-style scrolling waterfall): time runs left, the newest column is at the
 * right edge; bass at the bottom. Two offscreen buffers at device resolution are ping-ponged, so a
 * frame copies the old image shifted left and paints only the new columns.
 */
import { BANDS_MAX_HZ, BANDS_MIN_HZ } from '../../../../utils/spectrumBands';
import { resampleBands } from '../../../../utils/spectrumResample';
import { createLayer } from '../../canvasArt';
import { HEAT_STOPS, buildColorLut } from '../palette';
import type { CreateDrawer } from '../visualizer';

/** Scroll speed in CSS px per second of playing time. */
const SCROLL_PX_PER_SEC = 48;
/** Most frequency rows painted per column (device px rows are merged above this). */
const MAX_ROWS = 96;
const GUIDE_HZ = [100, 1_000, 10_000] as const;

/** Height fraction (0 = bottom) of a frequency on the log axis. */
const heightOfHz = (hz: number) => Math.log(hz / BANDS_MIN_HZ) / Math.log(BANDS_MAX_HZ / BANDS_MIN_HZ);

export const createSpectrogram: CreateDrawer = ({ ctx, width, height, dpr }) => {
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(height * dpr));
  const heat = buildColorLut(HEAT_STOPS, 256);
  const createBuffer = () => {
    const g = createLayer(w, h);
    g.fillStyle = heat[0];
    g.fillRect(0, 0, w, h);
    return g;
  };
  let shown = createBuffer();
  let spare = createBuffer();
  const column = new Float32Array(Math.min(h, MAX_ROWS));
  const rowH = h / column.length;
  /** Fractional device pixels waiting to scroll. */
  let pending = 0;

  const scroll = (bands: readonly number[], shift: number) => {
    spare.drawImage(shown.canvas, -shift, 0);
    resampleBands(bands, bands.length, column.length, column);
    for (let row = 0; row < column.length; row++) {
      spare.fillStyle = heat[Math.round(column[row] * 255)];
      spare.fillRect(w - shift, h - (row + 1) * rowH, shift, rowH + 0.5);
    }
    [shown, spare] = [spare, shown];
  };

  return ({ bands, isPlaying, dt }) => {
    if (isPlaying) pending += SCROLL_PX_PER_SEC * dpr * dt;
    const shift = Math.min(w, Math.floor(pending));
    if (shift >= 1) {
      pending -= shift;
      scroll(bands, shift);
    }
    ctx.drawImage(shown.canvas, 0, 0, width, height);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const hz of GUIDE_HZ) {
      const y = Math.round(height * (1 - heightOfHz(hz))) + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
    return false;
  };
};
