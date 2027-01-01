/**
 * Glow Line (Poweramp-style smooth spectrum with a fading echo and a floor reflection) and
 * Ridgeline (recent spectra stacked into a mountain range, newest in front).
 */
import { resampleBands } from '../../../../utils/spectrumResample';
import { withColors } from '../../canvasArt';
import { NEON, buildColorLut } from '../palette';
import type { CreateDrawer } from '../visualizer';
import { SpectrumTrail, clamp } from './shared';

/** Starts a path with a smooth curve through `values` spread over `x0..x1`, `y = base - v * amp` (midpoint quadratics). */
function traceCurve(
  ctx: CanvasRenderingContext2D,
  values: Float32Array,
  x0: number,
  x1: number,
  base: number,
  amp: number,
): void {
  const last = values.length - 1;
  const step = (x1 - x0) / last;
  ctx.beginPath();
  ctx.moveTo(x0, base - values[0] * amp);
  for (let i = 1; i <= last; i++) {
    const px = x0 + (i - 1) * step;
    const py = base - values[i - 1] * amp;
    ctx.quadraticCurveTo(px, py, px + step / 2, (py + base - values[i] * amp) / 2);
  }
  ctx.lineTo(x1, base - values[last] * amp);
}

const GLOW_CORE = '#ff86b7';
/** Age (trail rows at 20 Hz) of the echo line: ~150 ms behind. */
const ECHO_AGE = 3;
const REFLECTION_SCALE = 0.32;

export const createGlowLine: CreateDrawer = ({ ctx, width, height }) => {
  const floor = height * 0.74;
  const amp = Math.max(1, floor - 3);
  const points = new Float32Array(width < 400 ? 64 : 96);
  const trail = new SpectrumTrail();
  const fill = withColors(ctx.createLinearGradient(0, 0, 0, floor), ['rgba(255, 77, 148, 0.28)', 'rgba(255, 77, 148, 0)']);

  const trace = (bands: ArrayLike<number>) => {
    resampleBands(bands, bands.length, points.length, points);
    traceCurve(ctx, points, 0, width, floor, amp);
  };
  const stroke = (color: string, lineWidth: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  };

  return (frame) => {
    trail.feed(frame);
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fillRect(0, Math.round(floor), width, 1);

    // Fill under the curve, fading towards the floor
    trace(frame.bands);
    ctx.lineTo(width, floor);
    ctx.lineTo(0, floor);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    const echo = trail.row(ECHO_AGE);
    if (echo) {
      trace(echo);
      stroke('rgba(168, 85, 247, 0.35)', 1);
    }

    // Glow as a wide translucent stroke (no shadowBlur), then the core and a white highlight
    trace(frame.bands);
    stroke('rgba(255, 77, 148, 0.18)', 7);
    stroke(GLOW_CORE, 2);
    stroke('#ffffff', 0.8);

    // Reflection: the same curve mirrored and squashed below the floor
    ctx.translate(0, floor);
    ctx.scale(1, -REFLECTION_SCALE);
    ctx.translate(0, -floor);
    ctx.globalAlpha = 0.22;
    trace(frame.bands);
    stroke(GLOW_CORE, 2);
    ctx.restore();
    return false;
  };
};

export const createRidgeline: CreateDrawer = ({ ctx, width, height }) => {
  const lines = clamp(Math.floor(height / 6), 8, 16);
  const step = (height * 0.55) / lines;
  const amp = height * 0.38;
  const points = new Float32Array(clamp(Math.floor(width / 8), 32, 128));
  const colors = buildColorLut(['#e0fbff', NEON.cyan, NEON.purple], lines);
  const trail = new SpectrumTrail();

  return (frame) => {
    trail.feed(frame);
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#000000';
    // Back to front: each line first erases what lies behind it (true occlusion, the panel shows through).
    // Line 0 is the live spectrum, older lines come from the trail.
    for (let i = lines - 1; i >= 0; i--) {
      const bands = i === 0 ? frame.bands : trail.row(i - 1);
      if (!bands) continue;
      resampleBands(bands, bands.length, points.length, points);
      const base = height - 3 - i * step;
      const inset = i * width * 0.012;

      traceCurve(ctx, points, inset, width - inset, base, amp);
      ctx.lineTo(width - inset, base);
      ctx.lineTo(inset, base);
      ctx.closePath();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';

      traceCurve(ctx, points, inset, width - inset, base, amp);
      ctx.globalAlpha = 1 - (0.75 * i) / (lines - 1);
      ctx.strokeStyle = colors[i];
      ctx.lineWidth = i === 0 ? 1.6 : 1.1;
      ctx.stroke();
    }
    ctx.restore();
    return false;
  };
};
