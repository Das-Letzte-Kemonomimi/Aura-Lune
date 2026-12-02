/**
 * Glow Line (Poweramp-style smooth spectrum with a fading echo and a floor reflection) and
 * Ridgeline (recent spectra stacked into a mountain range, newest in front).
 */
import { resampleBands } from '../../../../utils/spectrumResample';
import type { Drawer } from '../drawState';
import { NEON, buildColorLut } from '../palette';

/** Traces a smooth curve through `n` values spread over `x0..x1`, `y = base - v * amp` (midpoint quadratics). */
function traceCurve(
  ctx: CanvasRenderingContext2D,
  values: ArrayLike<number>,
  n: number,
  x0: number,
  x1: number,
  base: number,
  amp: number,
): void {
  const step = n > 1 ? (x1 - x0) / (n - 1) : 0;
  ctx.moveTo(x0, base - values[0] * amp);
  for (let i = 1; i < n; i++) {
    const px = x0 + (i - 1) * step;
    const py = base - values[i - 1] * amp;
    const cy = base - values[i] * amp;
    ctx.quadraticCurveTo(px, py, px + step / 2, (py + cy) / 2);
  }
  ctx.lineTo(x1, base - values[n - 1] * amp);
}

const GLOW_HALO = 'rgba(255, 77, 148, 0.18)';
const GLOW_CORE = '#ff86b7';
const GLOW_ECHO = 'rgba(168, 85, 247, 0.35)';
const FLOOR_LINE = 'rgba(255, 255, 255, 0.08)';
/** History age (rows at 20 Hz) of the echo line: ~150 ms behind. */
const ECHO_AGE = 3;
const REFLECTION_SCALE = 0.32;
const REFLECTION_ALPHA = 0.22;

export const drawGlowLine: Drawer = ({ ctx, width, height, bands, count, gradients, rt }) => {
  const n = width < 400 ? 64 : 96;
  const floor = height * 0.74;
  const amp = Math.max(1, floor - 3);
  const pts = rt.scratch('glow:pts', n);
  resampleBands(bands, count, n, pts);

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  ctx.fillStyle = FLOOR_LINE;
  ctx.fillRect(0, Math.round(floor), width, 1);

  // Fill under the curve, fading towards the floor
  ctx.beginPath();
  traceCurve(ctx, pts, n, 0, width, floor, amp);
  ctx.lineTo(width, floor);
  ctx.lineTo(0, floor);
  ctx.closePath();
  ctx.fillStyle = gradients.get(`glow:fill:${height}`, () => {
    const g = ctx.createLinearGradient(0, 0, 0, floor);
    g.addColorStop(0, 'rgba(255, 77, 148, 0.28)');
    g.addColorStop(1, 'rgba(255, 77, 148, 0)');
    return g;
  });
  ctx.fill();

  // Echo: the spectrum from ~150 ms ago as a thin purple trace
  const echoSrc = rt.scratch('glow:echoSrc', rt.history.bands);
  const echoCount = rt.history.row(ECHO_AGE, echoSrc);
  if (echoCount > 0) {
    const echo = rt.scratch('glow:echo', n);
    resampleBands(echoSrc, echoCount, n, echo);
    ctx.beginPath();
    traceCurve(ctx, echo, n, 0, width, floor, amp);
    ctx.strokeStyle = GLOW_ECHO;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Glow as a wide translucent stroke (no shadowBlur), then the core and a white highlight
  ctx.beginPath();
  traceCurve(ctx, pts, n, 0, width, floor, amp);
  ctx.strokeStyle = GLOW_HALO;
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.strokeStyle = GLOW_CORE;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.8;
  ctx.stroke();

  // Reflection: the same curve mirrored and squashed below the floor
  ctx.save();
  ctx.translate(0, floor);
  ctx.scale(1, -REFLECTION_SCALE);
  ctx.translate(0, -floor);
  ctx.globalAlpha = REFLECTION_ALPHA;
  ctx.beginPath();
  traceCurve(ctx, pts, n, 0, width, floor, amp);
  ctx.strokeStyle = GLOW_CORE;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.restore();

  ctx.restore();
};

const RIDGE_STOPS = ['#e0fbff', NEON.cyan, NEON.purple] as const;

export const drawRidgeline: Drawer = ({ ctx, width, height, bands, count, rt }) => {
  const lines = Math.max(8, Math.min(16, Math.floor(height / 6)));
  const step = (height * 0.55) / lines;
  const amp = height * 0.38;
  const points = Math.max(32, Math.min(128, Math.floor(width / 8)));
  // Line 0 is the live spectrum, older lines come from the history (newest first).
  const drawn = Math.min(lines, 1 + rt.history.length);
  const colors = rt.cached(`ridge:colors:${lines}`, () => buildColorLut(RIDGE_STOPS, lines));
  const src = rt.scratch('ridge:src', rt.history.bands);
  const pts = rt.scratch('ridge:pts', points);

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.fillStyle = '#000000';
  // Back to front: each line first erases what lies behind it (true occlusion, the panel shows through).
  for (let i = drawn - 1; i >= 0; i--) {
    const n = i === 0 ? count : rt.history.row(i - 1, src);
    if (n <= 0) continue;
    resampleBands(i === 0 ? bands : src, n, points, pts);
    const base = height - 3 - i * step;
    const inset = i * width * 0.012;

    ctx.beginPath();
    traceCurve(ctx, pts, points, inset, width - inset, base, amp);
    ctx.lineTo(width - inset, base);
    ctx.lineTo(inset, base);
    ctx.closePath();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

    ctx.beginPath();
    traceCurve(ctx, pts, points, inset, width - inset, base, amp);
    ctx.globalAlpha = 1 - (0.75 * i) / Math.max(1, lines - 1);
    ctx.strokeStyle = colors[i];
    ctx.lineWidth = i === 0 ? 1.6 : 1.1;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();
};
