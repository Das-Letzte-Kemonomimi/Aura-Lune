/**
 * Warp Tunnel: a feedback visualizer in the spirit of the late-90s/2000s plug-in era. Every frame
 * redraws the previous one slightly zoomed and turned, faded, into a half-resolution ping-pong
 * buffer, then paints a mirrored spectrum lens on top in a colour that keeps cycling, so the
 * trails smear into rainbow tunnels. The bass drives the zoom and beats kick it.
 */
import type { Drawer } from '../drawState';
import { NEON, buildColorLut } from '../palette';
import { columnsFor, stepColumns } from './columns';

/** The feedback buffers run at this fraction of device resolution. */
const BUFFER_SCALE = 0.5;
/** Zoom per frame at silence, extra with the bass, extra on a beat. */
const ZOOM_BASE = 1.02;
const ZOOM_BASS = 0.05;
const ZOOM_BEAT = 0.05;
/** The vertical axis zooms a little more, so the strip feels like a tunnel, not a flat smear. */
const ZOOM_Y_BIAS = 1.05;
/** How much of the previous frame survives (trail length); louder music keeps longer trails. */
const KEEP_BASE = 0.84;
const KEEP_ENERGY = 0.08;
const WOBBLE_RAD = 0.012;
const BEAT_DECAY_SEC = 0.3;
const HUE_SPEED_BASE = 90;
const HUE_SPEED_ENERGY = 220;
const HUE_STEPS = 256;
const LENS_STOPS = [NEON.cyan, NEON.purple, NEON.pink, NEON.amber, NEON.cyan] as const;
const CORE_STROKE = 'rgba(255, 255, 255, 0.7)';

interface WarpState {
  front: number;
  beat: number;
  hue: number;
}

const mean = (values: ArrayLike<number>, from: number, to: number): number => {
  const end = Math.min(to, values.length);
  if (end <= from) return 0;
  let sum = 0;
  for (let i = from; i < end; i++) sum += values[i];
  return sum / (end - from);
};

/** Adds the mirrored lens (bass in the middle, highs at the edges) for `w`×`h` to the current path. */
function lensPath(g: CanvasRenderingContext2D, levels: Float32Array, half: number, w: number, h: number): void {
  const mid = h / 2;
  const amp = h * 0.45;
  const stepX = w / (half * 2);
  for (let dir = -1; dir <= 1; dir += 2) {
    for (let p = 0; p <= half * 2; p++) {
      const c = Math.min(half - 1, Math.abs(p - half));
      const y = mid + dir * (1 + levels[c] * amp);
      if (p === 0) g.moveTo(0, y);
      else g.lineTo(p * stepX, y);
    }
  }
}

export const drawFeedbackWarp: Drawer = ({ ctx, width, height, dpr, dt, bands, count, isPlaying, time, rt }) => {
  const w = Math.max(1, Math.round(width * dpr * BUFFER_SCALE));
  const h = Math.max(1, Math.round(height * dpr * BUFFER_SCALE));
  const clear = (g: CanvasRenderingContext2D) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
  };
  const a = rt.layer('warp:a', w, h, clear);
  const b = rt.layer('warp:b', w, h, clear);
  if (!a || !b) return;
  const state = rt.cached<WarpState>('warp:state', () => ({ front: 0, beat: 0, hue: 0 }));
  const lut = rt.cached('warp:lut', () => buildColorLut(LENS_STOPS, HUE_STEPS));
  const half = columnsFor(width / 2, 6, 12, 96);
  const cols = stepColumns(rt, 'warp', bands, count, half, dt);

  if (isPlaying) {
    const energy = mean(bands, 0, count);
    const bass = mean(bands, 0, Math.max(1, count / 8));
    if (rt.onset.update(bands, count, dt) > 0) state.beat = 1;
    state.hue = (state.hue + dt * (HUE_SPEED_BASE + HUE_SPEED_ENERGY * energy)) % HUE_STEPS;

    const src = state.front === 0 ? a : b;
    const dst = state.front === 0 ? b : a;
    const g = dst.getContext('2d');
    if (g) {
      const zoom = ZOOM_BASE + ZOOM_BASS * bass + ZOOM_BEAT * state.beat;
      const turn = WOBBLE_RAD * Math.sin(time * 0.7) + WOBBLE_RAD * state.beat * Math.sin(time * 5.3);
      clear(g);
      g.save();
      g.globalAlpha = Math.min(0.97, KEEP_BASE + KEEP_ENERGY * energy);
      g.translate(w / 2, h / 2);
      g.rotate(turn);
      g.scale(zoom, zoom * ZOOM_Y_BIAS);
      g.translate(-w / 2, -h / 2);
      g.drawImage(src, 0, 0);
      g.globalAlpha = 1;
      g.restore();

      g.strokeStyle = lut[Math.floor(state.hue) % HUE_STEPS];
      g.lineWidth = Math.max(1, (1.5 + 2 * state.beat) * dpr * BUFFER_SCALE);
      g.beginPath();
      lensPath(g, cols.levels, half, w, h);
      g.stroke();
      state.front = 1 - state.front;
    }
  }
  state.beat = Math.max(0, state.beat - dt / BEAT_DECAY_SEC);

  ctx.drawImage(state.front === 0 ? a : b, 0, 0, width, height);

  // A crisp core line at full resolution on top of the soft trails
  ctx.strokeStyle = CORE_STROKE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  lensPath(ctx, cols.levels, half, width, height);
  ctx.stroke();

  return state.beat > 0 || cols.moving;
};
