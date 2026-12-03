/**
 * Aqua Glass: glossy late-2000s media-player bars. Rounded glass capsules with a vertical colour
 * ramp and a white highlight stripe, floating peak pills and a faded reflection on a glass floor.
 */
import { roundRectPath } from '../../../../utils/canvasDraw';
import type { Drawer } from '../drawState';
import { NEON } from '../palette';
import { columnsFor, stepColumns } from './columns';

/** The floor sits at this height fraction; the reflection uses the rest. */
const FLOOR_FRACTION = 0.76;
/** Bar width as a fraction of the column pitch. */
const BAR_FILL = 0.72;
const BAR_MAX_RADIUS = 4;
const HIGHLIGHT = 'rgba(255, 255, 255, 0.32)';
const PEAK_COLOR = '#e0f7ff';
const FLOOR_LINE = 'rgba(165, 243, 252, 0.35)';
const BODY_STOPS = ['#0a3d91', NEON.cyan, '#a5f3fc'] as const;
const REFLECTION_ALPHA = 0.25;
/** Bars shorter than this are skipped (CSS px). */
const MIN_BAR_PX = 0.5;

export const drawAquaGlass: Drawer = ({ ctx, width, height, dt, bands, count, gradients, rt }) => {
  const n = columnsFor(width, 14, 10, 72);
  const cols = stepColumns(rt, 'aqua', bands, count, n, dt);
  const floor = Math.round(height * FLOOR_FRACTION);
  const span = floor - 4;
  const pitch = width / n;
  const barW = Math.max(2, pitch * BAR_FILL);
  const inset = (pitch - barW) / 2;
  const radius = Math.min(barW / 2, BAR_MAX_RADIUS);

  // Bodies: one path, one fill; the ramp spans the full bar height so every bar shares it
  ctx.fillStyle = gradients.get(`aqua:body:${floor}`, () => {
    const g = ctx.createLinearGradient(0, floor, 0, floor - span);
    BODY_STOPS.forEach((c, i) => g.addColorStop(i / (BODY_STOPS.length - 1), c));
    return g;
  });
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const h = cols.levels[i] * span;
    if (h < MIN_BAR_PX) continue;
    roundRectPath(ctx, i * pitch + inset, floor - h, barW, h, Math.min(radius, h / 2));
  }
  ctx.fill();

  // Glass highlight: a narrow stripe down the left third of every bar
  ctx.fillStyle = HIGHLIGHT;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const h = cols.levels[i] * span;
    if (h < radius * 2 + 2) continue;
    ctx.rect(i * pitch + inset + barW * 0.14, floor - h + radius, Math.max(1, barW * 0.22), h - radius * 2);
  }
  ctx.fill();

  // Reflection under the floor, squashed and fading out
  const room = height - floor;
  if (room > 1) {
    ctx.globalAlpha = REFLECTION_ALPHA;
    ctx.fillStyle = gradients.get(`aqua:refl:${floor}:${height}`, () => {
      const g = ctx.createLinearGradient(0, floor, 0, height);
      g.addColorStop(0, NEON.cyan);
      g.addColorStop(1, 'rgba(6, 182, 212, 0)');
      return g;
    });
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const h = Math.min(room, cols.levels[i] * span * 0.35);
      if (h < MIN_BAR_PX) continue;
      ctx.rect(i * pitch + inset, floor + 1, barW, h);
    }
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  ctx.strokeStyle = FLOOR_LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, floor + 0.5);
  ctx.lineTo(width, floor + 0.5);
  ctx.stroke();

  // Peak pills floating above the bars
  ctx.fillStyle = PEAK_COLOR;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    if (cols.peaks[i] <= 0.01) continue;
    roundRectPath(ctx, i * pitch + inset, floor - cols.peaks[i] * span - 3, barW, 2, 1);
  }
  ctx.fill();

  return cols.moving;
};
