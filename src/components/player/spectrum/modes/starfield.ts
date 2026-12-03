/**
 * Hyperdrive: a 3D star field flying out of the centre of the strip. Speed follows the overall
 * energy, beats stretch the stars into warp streaks, and each star shines with the band its
 * horizontal position maps to (bass in the middle, highs at the edges).
 */
import type { Drawer } from '../drawState';
import type { VisualizerRuntime } from '../runtime';

export const STAR_COUNT = 160;
export const STARFIELD_STATE_KEY = 'starfield:stars';
/** Stars respawn at the far plane once they get this close. */
const NEAR_Z = 0.04;
/** Depth units per second at silence and the extra at full energy and on a beat. */
const BASE_SPEED = 0.12;
const ENERGY_SPEED = 1.1;
const BEAT_SPEED = 1.8;
/** How fast the speed follows its target (1/s). */
const SPEED_EASE = 6;
/** A beat's warp streaks fade over this long (s). */
const WARP_DECAY_SEC = 0.25;
/** Trail length in depth units: a base plus the warp stretch. */
const TRAIL_BASE = 0.015;
const TRAIL_WARP = 0.22;
const STAR_COLORS = [
  [6, 182, 212],
  [168, 85, 247],
  [255, 247, 214],
] as const;
/** Alpha buckets per colour, so a frame is at most 9 strokes. */
const ALPHA_BUCKETS = 3;
const STAR_STROKES = STAR_COLORS.map(([r, g, b]) =>
  Array.from({ length: ALPHA_BUCKETS }, (_, i) => `rgba(${r}, ${g}, ${b}, ${((i + 1) / ALPHA_BUCKETS).toFixed(2)})`),
);
const WARP_GLOW = 'rgba(168, 85, 247, 0.35)';

export interface StarfieldState {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  color: Uint8Array;
  speed: number;
  warp: number;
}

function placeStar(s: StarfieldState, i: number, rng: () => number, z: number): void {
  s.x[i] = rng() * 2 - 1;
  s.y[i] = rng() * 2 - 1;
  s.z[i] = z;
  s.color[i] = Math.floor(rng() * STAR_COLORS.length) % STAR_COLORS.length;
}

function starfield(rt: VisualizerRuntime): StarfieldState {
  return rt.cached<StarfieldState>(STARFIELD_STATE_KEY, () => {
    const s: StarfieldState = {
      x: new Float32Array(STAR_COUNT),
      y: new Float32Array(STAR_COUNT),
      z: new Float32Array(STAR_COUNT),
      color: new Uint8Array(STAR_COUNT),
      speed: BASE_SPEED,
      warp: 0,
    };
    for (let i = 0; i < STAR_COUNT; i++) placeStar(s, i, rt.rng, NEAR_Z + rt.rng() * (1 - NEAR_Z));
    return s;
  });
}

const mean = (values: ArrayLike<number>, count: number): number => {
  const end = Math.min(count, values.length);
  if (end <= 0) return 0;
  let sum = 0;
  for (let i = 0; i < end; i++) sum += values[i];
  return sum / end;
};

export const drawStarfield: Drawer = ({ ctx, width, height, dt, bands, count, isPlaying, gradients, rt }) => {
  const s = starfield(rt);
  const cx = width / 2;
  const cy = height / 2;

  if (isPlaying) {
    const energy = mean(bands, count);
    if (rt.onset.update(bands, count, dt) > 0) s.warp = 1;
    const target = BASE_SPEED + ENERGY_SPEED * energy + BEAT_SPEED * s.warp;
    s.speed += (target - s.speed) * Math.min(1, SPEED_EASE * dt);
    for (let i = 0; i < STAR_COUNT; i++) {
      s.z[i] -= s.speed * dt;
      if (s.z[i] <= NEAR_Z) placeStar(s, i, rt.rng, 1);
    }
  }
  s.warp = Math.max(0, s.warp - dt / WARP_DECAY_SEC);

  // Beat glow: a soft purple bloom from the vanishing point
  if (s.warp > 0) {
    ctx.globalAlpha = s.warp;
    ctx.fillStyle = gradients.get(`stars:glow:${width}:${height}`, () => {
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(1, cx));
      g.addColorStop(0, WARP_GLOW);
      g.addColorStop(1, 'rgba(168, 85, 247, 0)');
      return g;
    });
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
  }

  // Projection: a star at depth z sits at x / z of the half-width (wide strip: y uses the half-height)
  const trail = TRAIL_BASE + TRAIL_WARP * s.warp;
  const usable = Math.max(1, count);
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  for (let c = 0; c < STAR_COLORS.length; c++) {
    for (let b = 0; b < ALPHA_BUCKETS; b++) {
      let any = false;
      ctx.beginPath();
      for (let i = 0; i < STAR_COUNT; i++) {
        if (s.color[i] !== c) continue;
        const z = s.z[i];
        const hx = cx + (s.x[i] / z) * cx * 0.5;
        const hy = cy + (s.y[i] / z) * cy * 0.5;
        if (hx < 0 || hx > width || hy < 0 || hy > height) continue;
        const band = Math.min(usable - 1, Math.floor((Math.abs(hx - cx) / Math.max(1, cx)) * usable));
        const level = count > 0 ? (bands[band] ?? 0) : 0;
        const alpha = Math.min(1, (1 - z) * (0.45 + 0.9 * level) + 0.15);
        if (Math.min(ALPHA_BUCKETS - 1, Math.floor(alpha * ALPHA_BUCKETS)) !== b) continue;
        const tz = Math.min(1, z + trail);
        ctx.moveTo(cx + (s.x[i] / tz) * cx * 0.5, cy + (s.y[i] / tz) * cy * 0.5);
        ctx.lineTo(hx + 0.01, hy + 0.01);
        any = true;
      }
      if (!any) continue;
      ctx.strokeStyle = STAR_STROKES[c][b];
      ctx.stroke();
    }
  }
  ctx.lineCap = 'butt';

  return s.warp > 0;
};
