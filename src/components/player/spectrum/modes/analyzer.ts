/**
 * Classic Analyzer (Winamp classic: thin bars over one green → red gradient, falling peak dots) and
 * Fire Analyzer (every bar carries the whole fire palette, hottest at its tip).
 */
import { withColors } from '../../canvasArt';
import { CLASSIC_ANALYZER_STOPS, FIRE_STOPS, NEON } from '../palette';
import type { CreateDrawer, VisualizerStage } from '../visualizer';
import { Columns, columnsFor } from './columns';

/** Bars never shrink below this (CSS px), like the lit floor row of the original. */
const FLOOR_PX = 2;

/** Columns and falling peaks shared by both analyzers. */
function createColumns({ ctx, width, height }: VisualizerStage, peakColor: string, peakH: number) {
  const n = columnsFor(width, 5, 24, 192);
  const pitch = width / n;
  const barW = Math.max(2, pitch - (pitch >= 6 ? 2 : 1));
  const span = Math.max(1, height - FLOOR_PX - 2);
  const cols = new Columns(n);
  const drawPeaks = () => {
    ctx.fillStyle = peakColor;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      if (cols.peaks[i] <= 0.01) continue;
      const y = height - FLOOR_PX - cols.peaks[i] * span - peakH - 1;
      ctx.rect(i * pitch, Math.max(0, y), barW, peakH);
    }
    ctx.fill();
  };
  return { n, pitch, barW, span, cols, drawPeaks };
}

export const createAnalyzer: CreateDrawer = (stage) => {
  const { ctx, width, height } = stage;
  const { n, pitch, barW, span, cols, drawPeaks } = createColumns(stage, '#e8e8e8', height >= 80 ? 2 : 1);
  // One gradient anchored to the canvas: the bars only reveal it, so the whole frame is one fill.
  const ramp = withColors(ctx.createLinearGradient(0, height, 0, 0), CLASSIC_ANALYZER_STOPS);

  return ({ bands, dt }) => {
    cols.follow(bands, dt);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(0, height - 1, width, 1);
    ctx.fillStyle = ramp;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const h = FLOOR_PX + cols.levels[i] * span;
      ctx.rect(i * pitch, height - h, barW, h);
    }
    ctx.fill();
    drawPeaks();
    return cols.moving;
  };
};

export const createFireAnalyzer: CreateDrawer = (stage) => {
  const { ctx, height } = stage;
  const { n, pitch, barW, span, cols, drawPeaks } = createColumns(stage, NEON.cream, 2);
  // A unit gradient (0 = base, 1 = tip) scaled into each bar: the full palette in every bar.
  const unit = withColors(ctx.createLinearGradient(0, 0, 0, 1), FIRE_STOPS);

  return ({ bands, dt }) => {
    cols.follow(bands, dt);
    ctx.fillStyle = unit;
    for (let i = 0; i < n; i++) {
      ctx.save();
      ctx.translate(i * pitch, height);
      ctx.scale(1, -(FLOOR_PX + cols.levels[i] * span));
      ctx.fillRect(0, 0, barW, 1);
      ctx.restore();
    }
    drawPeaks();
    return cols.moving;
  };
};
