/** LED Matrix (Poweramp dot display): a grid of round LEDs lit bottom-up, one colour per row. */
import { TAU } from '../../canvasArt';
import { NEON, buildColorLut } from '../palette';
import type { CreateDrawer } from '../visualizer';
import { Columns } from './columns';
import { clamp, createBackdrop } from './shared';

export const createLedMatrix: CreateDrawer = (stage) => {
  const { ctx, width, height } = stage;
  // Square cells of 5-9 px, centred horizontally
  const cell = clamp(Math.round(height / 11), 5, 9);
  const n = Math.max(1, Math.floor(width / cell));
  const rows = Math.max(1, Math.floor((height - 2) / cell));
  const offsetX = (width - n * cell) / 2;
  const radius = cell * 0.36;
  const addDot = (target: CanvasRenderingContext2D, column: number, row: number) => {
    const x = offsetX + column * cell + cell / 2;
    const y = height - 1 - (row * cell + cell / 2);
    target.moveTo(x + radius, y);
    target.arc(x, y, radius, 0, TAU);
  };
  const drawUnlitGrid = createBackdrop(stage, (g) => {
    g.fillStyle = 'rgba(255, 255, 255, 0.06)';
    g.beginPath();
    for (let row = 0; row < rows; row++) for (let i = 0; i < n; i++) addDot(g, i, row);
    g.fill();
  });
  const cols = new Columns(n);
  const rowColors = buildColorLut([NEON.cyan, NEON.purple, NEON.pink], rows);
  const litRows = (i: number) => Math.round(cols.levels[i] * rows);

  return ({ bands, dt }) => {
    drawUnlitGrid();
    cols.follow(bands, dt);
    // One path and one fill per row: the colour is set per row, never per dot.
    for (let row = 0; row < rows; row++) {
      ctx.beginPath();
      for (let i = 0; i < n; i++) if (litRows(i) > row) addDot(ctx, i, row);
      ctx.fillStyle = rowColors[row];
      ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const peakRow = Math.min(rows - 1, Math.round(cols.peaks[i] * rows) - 1);
      if (peakRow >= litRows(i) && cols.peaks[i] > 0.01) addDot(ctx, i, peakRow);
    }
    ctx.fill();
    return cols.moving;
  };
};
