/**
 * Classic Analyzer (Winamp classic: thin bars over one green → red gradient, falling peak dots) and
 * Fire Analyzer (every bar carries the whole fire palette, hottest at its tip).
 */
import type { Drawer } from '../drawState';
import { CLASSIC_ANALYZER_STOPS, FIRE_STOPS, NEON, addStops } from '../palette';
import { columnsFor, stepColumns } from './columns';

const PEAK_DOT_COLOR = '#e8e8e8';
const BASELINE_COLOR = 'rgba(255, 255, 255, 0.06)';
/** Bars never shrink below this (CSS px), like the lit floor row of the original. */
const FLOOR_PX = 2;

/** Column geometry shared by both analyzers. */
function analyzerLayout(width: number) {
  const n = columnsFor(width, 5, 24, 192);
  const pitch = width / n;
  const gap = pitch >= 6 ? 2 : 1;
  const barW = Math.max(2, pitch - gap);
  return { n, pitch, barW };
}

export const drawAnalyzer: Drawer = ({ ctx, width, height, dt, bands, count, gradients, rt }) => {
  const { n, pitch, barW } = analyzerLayout(width);
  const cols = stepColumns(rt, 'analyzer', bands, count, n, dt);
  const span = Math.max(1, height - FLOOR_PX - 2);
  const peakH = height >= 80 ? 2 : 1;

  ctx.fillStyle = BASELINE_COLOR;
  ctx.fillRect(0, height - 1, width, 1);

  // One gradient anchored to the canvas: the bars only reveal it, so the whole frame is one fill.
  ctx.fillStyle = gradients.get(`analyzer:${height}`, () => addStops(ctx.createLinearGradient(0, height, 0, 0), CLASSIC_ANALYZER_STOPS));
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const h = FLOOR_PX + cols.levels[i] * span;
    ctx.rect(i * pitch, height - h, barW, h);
  }
  ctx.fill();

  ctx.fillStyle = PEAK_DOT_COLOR;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    if (cols.peaks[i] <= 0.01) continue;
    const y = height - FLOOR_PX - cols.peaks[i] * span - peakH - 1;
    ctx.rect(i * pitch, Math.max(0, y), barW, peakH);
  }
  ctx.fill();
  return cols.moving;
};

export const drawFireAnalyzer: Drawer = ({ ctx, width, height, dt, bands, count, gradients, rt }) => {
  const { n, pitch, barW } = analyzerLayout(width);
  const cols = stepColumns(rt, 'fire', bands, count, n, dt);
  const span = Math.max(1, height - FLOOR_PX - 2);

  // A unit gradient (0 = base, 1 = tip) scaled into each bar: the full palette in every bar.
  const unit = gradients.get('fire:unit', () => addStops(ctx.createLinearGradient(0, 0, 0, 1), FIRE_STOPS));
  ctx.fillStyle = unit;
  for (let i = 0; i < n; i++) {
    const h = FLOOR_PX + cols.levels[i] * span;
    ctx.save();
    ctx.translate(i * pitch, height);
    ctx.scale(1, -h);
    ctx.fillRect(0, 0, barW, 1);
    ctx.restore();
  }

  ctx.fillStyle = NEON.cream;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    if (cols.peaks[i] <= 0.01) continue;
    const y = height - FLOOR_PX - cols.peaks[i] * span - 3;
    ctx.rect(i * pitch, Math.max(0, y), barW, 2);
  }
  ctx.fill();
  return cols.moving;
};
