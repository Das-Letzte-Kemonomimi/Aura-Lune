/**
 * Hyperdrive: a 3D star field flying out of the centre of the strip. Speed follows the overall
 * energy, beats stretch the stars into warp streaks, and each star shines with the band its
 * horizontal position maps to (bass in the middle, highs at the edges).
 */
import { OnsetDetector } from '../../../../utils/onsetDetector';
import { mulberry32 } from '../../../../utils/seededRandom';
import { rgba, withColors, type Rgb } from '../../canvasArt';
import type { CreateDrawer } from '../visualizer';
import { RNG_SEED, mean } from './shared';

const STAR_COUNT = 160;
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
const STAR_COLORS: readonly Rgb[] = [
  [6, 182, 212],
  [168, 85, 247],
  [255, 247, 214],
];
/** Alpha buckets per colour, so a frame is at most 9 strokes. */
const ALPHA_BUCKETS = 3;
const STAR_STROKES = STAR_COLORS.map((color) =>
  Array.from({ length: ALPHA_BUCKETS }, (_, i) => rgba(color, ((i + 1) / ALPHA_BUCKETS).toFixed(2))),
);

interface Star {
  /** Position relative to the vanishing point, -1..1. */
  x: number;
  y: number;
  /** Distance: 1 = far plane. */
  z: number;
  color: number;
}

export const createStarfield: CreateDrawer = ({ ctx, width, height }) => {
  const cx = width / 2;
  const cy = height / 2;
  const rng = mulberry32(RNG_SEED);
  const onset = new OnsetDetector();
  const place = (star: Star, z: number): Star => {
    star.x = rng() * 2 - 1;
    star.y = rng() * 2 - 1;
    star.z = z;
    star.color = Math.floor(rng() * STAR_COLORS.length);
    return star;
  };
  const stars = Array.from({ length: STAR_COUNT }, () =>
    place({ x: 0, y: 0, z: 0, color: 0 }, NEAR_Z + rng() * (1 - NEAR_Z)),
  );
  // Beat glow: a soft purple bloom from the vanishing point
  const glow = withColors(ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(1, cx)), [
    'rgba(168, 85, 247, 0.35)', 'rgba(168, 85, 247, 0)',
  ]);
  let speed = BASE_SPEED;
  let warp = 0;

  /** Strokes the stars of one colour and brightness. A star at depth z sits at x / z of the half-width. */
  const strokeStars = (bands: readonly number[], color: number, bucket: number) => {
    const trail = TRAIL_BASE + TRAIL_WARP * warp;
    ctx.beginPath();
    for (const star of stars) {
      if (star.color !== color) continue;
      const { x, y, z } = star;
      const headX = cx + (x / z) * cx * 0.5;
      const headY = cy + (y / z) * cy * 0.5;
      if (headX < 0 || headX > width || headY < 0 || headY > height) continue;
      const band = Math.min(bands.length - 1, Math.floor((Math.abs(headX - cx) / cx) * bands.length));
      const alpha = Math.min(1, (1 - z) * (0.45 + 0.9 * bands[band]) + 0.15);
      if (Math.min(ALPHA_BUCKETS - 1, Math.floor(alpha * ALPHA_BUCKETS)) !== bucket) continue;
      const tailZ = Math.min(1, z + trail);
      ctx.moveTo(cx + (x / tailZ) * cx * 0.5, cy + (y / tailZ) * cy * 0.5);
      ctx.lineTo(headX + 0.01, headY + 0.01);
    }
    ctx.strokeStyle = STAR_STROKES[color][bucket];
    ctx.stroke();
  };

  return ({ bands, isPlaying, dt }) => {
    if (isPlaying) {
      if (onset.update(bands, bands.length, dt) > 0) warp = 1;
      const target = BASE_SPEED + ENERGY_SPEED * mean(bands) + BEAT_SPEED * warp;
      speed += (target - speed) * Math.min(1, SPEED_EASE * dt);
      for (const star of stars) {
        star.z -= speed * dt;
        if (star.z <= NEAR_Z) place(star, 1);
      }
    }
    warp = Math.max(0, warp - dt / WARP_DECAY_SEC);

    if (warp > 0) {
      ctx.globalAlpha = warp;
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    for (let color = 0; color < STAR_COLORS.length; color++) {
      for (let bucket = 0; bucket < ALPHA_BUCKETS; bucket++) strokeStars(bands, color, bucket);
    }
    ctx.lineCap = 'butt';
    return warp > 0;
  };
};
