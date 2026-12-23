/**
 * Scene visualizers: Synthwave (an outrun horizon whose sun, mountains and grid speed follow the
 * music) and Sparks (analyzer columns throwing off particles on rises and beats; the
 * particles are drawn in an unclipped spill pass so they fly out of the frame).
 */
import type { Drawer } from '../drawState';
import { NEON } from '../palette';
import { columnsFor, stepColumns } from './columns';

const SKY_STOPS = ['#0b0420', '#2a0b4a', NEON.pink] as const;
const GROUND = '#07020f';
const MOUNTAIN_FILL = '#0d0520';
const MOUNTAIN_GLOW = 'rgba(255, 77, 148, 0.25)';
const GRID_LINES_V = 14;
const GRID_LINES_H = 8;
/** Grid scroll speed (depth units per second) at silence and the extra at full energy. */
const GRID_BASE_SPEED = 0.35;
const GRID_ENERGY_SPEED = 1.4;
/** A beat brightens the grid for this long (s). */
const PULSE_DECAY_SEC = 0.2;
const SUN_STRIPES = 4;

interface SynthState {
  phase: number;
  pulse: number;
}

const mean = (values: ArrayLike<number>, from: number, to: number): number => {
  const end = Math.min(to, values.length);
  if (end <= from) return 0;
  let sum = 0;
  for (let i = from; i < end; i++) sum += values[i];
  return sum / (end - from);
};

export const drawSynthwave: Drawer = ({ ctx, width, height, dpr, dt, bands, count, isPlaying, gradients, rt }) => {
  const horizon = height * 0.58;
  const scene = rt.cached<SynthState>('synth:state', () => ({ phase: 0, pulse: 0 }));
  const energy = mean(bands, 0, count);
  const bass = mean(bands, 0, Math.max(1, count / 8));

  if (isPlaying) {
    scene.phase = (scene.phase + dt * (GRID_BASE_SPEED + GRID_ENERGY_SPEED * energy)) % 1;
    scene.pulse = Math.max(scene.pulse, rt.onset.update(bands, count, dt));
  }
  scene.pulse = Math.max(0, scene.pulse - dt / PULSE_DECAY_SEC);

  // Static sky and ground, drawn once per size at device resolution
  const sky = rt.layer('synth:sky', width * dpr, height * dpr, (g, canvas) => {
    const hy = horizon * dpr;
    const grad = g.createLinearGradient(0, 0, 0, hy);
    SKY_STOPS.forEach((c, i) => grad.addColorStop(i / (SKY_STOPS.length - 1), c));
    g.fillStyle = grad;
    g.fillRect(0, 0, canvas.width, hy);
    g.fillStyle = GROUND;
    g.fillRect(0, hy, canvas.width, canvas.height - hy);
  });
  if (sky) ctx.drawImage(sky, 0, 0, width, height);

  // Sun: an upper half-disc pumping with the bass, with widening gaps towards the horizon (even-odd holes)
  const cx = width / 2;
  const rMax = Math.max(4, Math.min(height * 0.5, width * 0.11));
  const r = rMax * (1 + 0.07 * bass);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, horizon, r, Math.PI, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.beginPath();
  ctx.rect(cx - r, horizon - r, r * 2, r);
  for (let k = 0; k < SUN_STRIPES; k++) {
    const gap = 1 + k * 0.9;
    const y = horizon - r * 0.5 + (k * r * 0.5) / SUN_STRIPES;
    ctx.rect(cx - r, y, r * 2, gap);
  }
  ctx.fillStyle = gradients.get(`synth:sun:${height}:${width}`, () => {
    const g = ctx.createLinearGradient(0, horizon - rMax * 1.07, 0, horizon);
    g.addColorStop(0, NEON.amber);
    g.addColorStop(1, NEON.pink);
    return g;
  });
  ctx.fill('evenodd');
  ctx.restore();

  // Mountains: mirrored columns, bass at the edges and highs in the middle (the sun stays visible)
  const half = columnsFor(width / 2, 6, 16, 96);
  const cols = stepColumns(rt, 'synth:mtn', bands, count, half, dt);
  const stepX = width / (half * 2);
  const peakH = horizon * 0.55;
  ctx.beginPath();
  ctx.moveTo(0, horizon);
  for (let p = 0; p <= half * 2; p++) {
    const c = half - 1 - Math.min(half - 1, Math.abs(p - half));
    ctx.lineTo(p * stepX, horizon - height * 0.03 - cols.levels[c] * peakH);
  }
  ctx.lineTo(width, horizon);
  ctx.closePath();
  ctx.fillStyle = MOUNTAIN_FILL;
  ctx.fill();
  ctx.strokeStyle = MOUNTAIN_GLOW;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.strokeStyle = NEON.pink;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Grid: converging verticals and horizontals scrolling towards the viewer, faded into the horizon
  const groundH = height - horizon;
  ctx.strokeStyle = gradients.get(`synth:grid:${height}`, () => {
    const g = ctx.createLinearGradient(0, horizon, 0, height);
    g.addColorStop(0, 'rgba(6, 182, 212, 0)');
    g.addColorStop(1, 'rgba(6, 182, 212, 0.75)');
    return g;
  });
  ctx.lineWidth = 1;
  ctx.globalAlpha = Math.min(1, 0.6 + 0.4 * scene.pulse);
  ctx.beginPath();
  for (let k = 0; k < GRID_LINES_V; k++) {
    const t = k / (GRID_LINES_V - 1) - 0.5;
    ctx.moveTo(cx + t * width * 0.3, horizon);
    ctx.lineTo(cx + t * width * 2.4, height);
  }
  ctx.stroke();
  ctx.beginPath();
  for (let k = 0; k < GRID_LINES_H; k++) {
    const z = (k / GRID_LINES_H + scene.phase) % 1;
    const y = horizon + groundH * z * z;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  return scene.pulse > 0 || cols.moving;
};

/** Spark physics: gravity (px/s²), horizontal drag (1/s) and lifetime range (s). */
const SPARK_GRAVITY = 220;
const SPARK_DRAG = 1.5;
const SPARK_LIFE_MIN = 0.6;
const SPARK_LIFE_SPREAD = 0.6;
/** A column must rise at least this much in one frame to throw a spark. */
const SPARK_RISE = 0.04;
const BURST_MIN = 16;
const BURST_SPREAD = 24;
const COLUMN_EDGE = '#ffd98a';
const SPARK_SIZE = 2;
/** Precomputed fill per colour × alpha bucket, so a frame is at most 12 fills of sparks. */
const SPARK_BUCKETS = 4;
const SPARK_FILLS = [
  [6, 182, 212],
  [255, 77, 148],
  [251, 191, 36],
].map(([r, g, b]) =>
  Array.from({ length: SPARK_BUCKETS }, (_, i) => `rgba(${r}, ${g}, ${b}, ${((i + 1) / SPARK_BUCKETS).toFixed(2)})`),
);

export const drawParticles: Drawer = ({ ctx, width, height, dt, bands, count, isPlaying, gradients, rt }) => {
  const n = columnsFor(width, 8, 24, 160);
  const cols = stepColumns(rt, 'sparks', bands, count, n, dt);
  const prev = rt.scratch('sparks:prev', n);
  const pool = rt.particles;
  const pitch = width / n;
  const barW = Math.max(1, pitch - 2);
  const span = height - 2;

  if (isPlaying) {
    for (let i = 0; i < n; i++) {
      const rise = cols.levels[i] - prev[i];
      if (rise > SPARK_RISE && rt.rng() < rise * 4) {
        pool.spawn(
          (i + 0.5) * pitch,
          height - cols.levels[i] * span,
          (rt.rng() - 0.5) * 40,
          -(70 + rise * 500 + rt.rng() * 60),
          SPARK_LIFE_MIN + rt.rng() * SPARK_LIFE_SPREAD,
          Math.floor(rt.rng() * 3),
        );
      }
    }
    const burst = rt.onset.update(bands, count, dt);
    if (burst > 0) {
      const sparks = BURST_MIN + Math.round(BURST_SPREAD * burst);
      for (let s = 0; s < sparks; s++) {
        const i = Math.floor(rt.rng() * n);
        pool.spawn(
          (i + 0.5) * pitch,
          height - cols.levels[i] * span,
          (rt.rng() - 0.5) * 160,
          -(120 + rt.rng() * 160),
          SPARK_LIFE_MIN + rt.rng() * SPARK_LIFE_SPREAD,
          Math.floor(rt.rng() * 3),
        );
      }
    }
  }
  for (let i = 0; i < n; i++) prev[i] = cols.levels[i];
  const alive = pool.step(dt, SPARK_GRAVITY, SPARK_DRAG, height + SPARK_SIZE);

  ctx.fillStyle = gradients.get(`sparks:cols:${height}`, () => {
    const g = ctx.createLinearGradient(0, height, 0, 0);
    g.addColorStop(0, 'rgba(6, 182, 212, 0.25)');
    g.addColorStop(0.6, 'rgba(168, 85, 247, 0.6)');
    g.addColorStop(1, 'rgba(255, 77, 148, 0.85)');
    return g;
  });
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const h = cols.levels[i] * span;
    if (h > 0.25) ctx.rect(i * pitch + 1, height - h, barW, h);
  }
  ctx.fill();
  // The hot edge the sparks fly off
  ctx.fillStyle = COLUMN_EDGE;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    if (cols.levels[i] > 0.02) ctx.rect(i * pitch + 1, height - cols.levels[i] * span, barW, 1.6);
  }
  ctx.fill();

  return alive > 0 || cols.moving;
};

/** Sparks outside the frame are drawn dimmer, so they don't pull attention from the track title above. */
const SPILL_DIM = 0.8;

/**
 * How visible a spark at (`x`, `y`) is: 1 inside the `width`×`height` frame, dimmed outside it and
 * fading to 0 at the edge of the spill room (`spillTop` above, `spillX` on each side), so a spark
 * never meets the hard edge of the canvas. With no spill room, anything outside the frame is hidden.
 */
export function sparkEdgeAlpha(x: number, y: number, width: number, height: number, spillTop: number, spillX: number): number {
  const above = -y;
  const beside = x < 0 ? -x : x - width;
  if (above <= 0 && beside <= 0 && y <= height) return 1;
  if (y > height) return 0;
  const fadeTop = above <= 0 ? 1 : spillTop > 0 ? 1 - above / spillTop : 0;
  const fadeSide = beside <= 0 ? 1 : spillX > 0 ? 1 - beside / spillX : 0;
  return Math.max(0, SPILL_DIM * Math.min(fadeTop, fadeSide));
}

/**
 * Sparks pass of the Sparks mode, run unclipped after `drawParticles` (which spawns and moves them),
 * so sparks fly out of the frame into the spill room. Fills are batched per colour × alpha bucket.
 */
export const drawSparkSpill: Drawer = ({ ctx, width, height, rt, spillTop = 0, spillX = 0 }) => {
  const pool = rt.particles;
  for (let c = 0; c < SPARK_FILLS.length; c++) {
    for (let b = 0; b < SPARK_BUCKETS; b++) {
      let any = false;
      ctx.beginPath();
      for (let p = 0; p < pool.capacity; p++) {
        if (pool.life[p] <= 0 || pool.color[p] !== c) continue;
        const alpha =
          (pool.life[p] / pool.maxLife[p]) * sparkEdgeAlpha(pool.x[p], pool.y[p], width, height, spillTop, spillX);
        // Below half the lowest bucket the spark is effectively gone
        if (alpha < 0.5 / SPARK_BUCKETS) continue;
        const bucket = Math.min(SPARK_BUCKETS - 1, Math.floor(alpha * SPARK_BUCKETS));
        if (bucket !== b) continue;
        ctx.rect(pool.x[p] - SPARK_SIZE / 2, pool.y[p] - SPARK_SIZE / 2, SPARK_SIZE, SPARK_SIZE);
        any = true;
      }
      if (!any) continue;
      ctx.fillStyle = SPARK_FILLS[c][b];
      ctx.fill();
    }
  }
};
