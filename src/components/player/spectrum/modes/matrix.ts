/** LED Matrix (Poweramp dot display): a grid of round LEDs lit bottom-up, one colour per row. */
import type { Drawer } from '../drawState';
import { NEON, buildColorLut } from '../palette';
import { stepColumns } from './columns';

const UNLIT_COLOR = 'rgba(255, 255, 255, 0.06)';
const PEAK_COLOR = '#ffffff';
const ROW_STOPS = [NEON.cyan, NEON.purple, NEON.pink] as const;

/** Grid geometry for a `width`×`height` strip: square cells of 5-9 px, centred horizontally. */
export function ledGrid(width: number, height: number): { cell: number; cols: number; rows: number; offsetX: number } {
  const cell = Math.max(5, Math.min(9, Math.round(height / 11)));
  const cols = Math.max(1, Math.floor(width / cell));
  const rows = Math.max(1, Math.floor((height - 2) / cell));
  return { cell, cols, rows, offsetX: (width - cols * cell) / 2 };
}

function addDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.moveTo(x + r, y);
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

export const drawLedMatrix: Drawer = ({ ctx, width, height, dpr, dt, bands, count, rt }) => {
  const { cell, cols: nCols, rows, offsetX } = ledGrid(width, height);
  const radius = cell * 0.36;
  const dotX = (c: number) => offsetX + c * cell + cell / 2;
  const dotY = (r: number) => height - 1 - (r * cell + cell / 2);

  // The unlit grid never changes for a size: draw it once into a layer and blit it.
  const grid = rt.layer('led:grid', width * dpr, height * dpr, (g) => {
    g.scale(dpr, dpr);
    g.fillStyle = UNLIT_COLOR;
    g.beginPath();
    for (let r = 0; r < rows; r++) for (let c = 0; c < nCols; c++) addDot(g, dotX(c), dotY(r), radius);
    g.fill();
  });
  if (grid) ctx.drawImage(grid, 0, 0, width, height);

  const cols = stepColumns(rt, 'led', bands, count, nCols, dt);
  const rowColors = rt.cached(`led:rows:${rows}`, () => buildColorLut(ROW_STOPS, rows));

  // One path and one fill per row: the colour is set per row, never per dot.
  for (let r = 0; r < rows; r++) {
    let any = false;
    for (let c = 0; c < nCols; c++) {
      if (Math.round(cols.levels[c] * rows) <= r) continue;
      if (!any) {
        ctx.beginPath();
        any = true;
      }
      addDot(ctx, dotX(c), dotY(r), radius);
    }
    if (!any) continue;
    ctx.fillStyle = rowColors[r];
    ctx.fill();
  }

  ctx.fillStyle = PEAK_COLOR;
  ctx.beginPath();
  for (let c = 0; c < nCols; c++) {
    const lit = Math.round(cols.levels[c] * rows);
    const peakRow = Math.min(rows - 1, Math.round(cols.peaks[c] * rows) - 1);
    if (peakRow < lit || cols.peaks[c] <= 0.01) continue;
    addDot(ctx, dotX(c), dotY(peakRow), radius);
  }
  ctx.fill();
  return cols.moving;
};
