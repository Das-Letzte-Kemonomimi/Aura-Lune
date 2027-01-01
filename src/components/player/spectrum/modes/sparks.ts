/**
 * Sparks: analyzer columns throwing off particles on rises and beats. The particles are drawn without
 * the clip to the frame, so they fly out of it.
 */
import { OnsetDetector } from '../../../../utils/onsetDetector';
import { mulberry32 } from '../../../../utils/seededRandom';
import { rgba, withStops, type Rgb } from '../../canvasArt';
import { ParticlePool } from '../particlePool';
import type { VisualizerStage } from '../visualizer';
import type { Visualizer } from '../visualizers';
import { Columns, columnsFor } from './columns';
import { RNG_SEED } from './shared';

/** Spark physics: gravity (px/s²), horizontal drag (1/s) and lifetime range (s). */
const GRAVITY = 220;
const DRAG = 1.5;
const LIFE_MIN = 0.6;
const LIFE_SPREAD = 0.6;
/** A column must rise at least this much in one frame to throw a spark. */
const MIN_RISE = 0.04;
const BURST_MIN = 16;
const BURST_SPREAD = 24;
const SPARK_SIZE = 2;
const COLORS: readonly Rgb[] = [
  [6, 182, 212],
  [255, 77, 148],
  [251, 191, 36],
];
/** Precomputed fill per colour × alpha bucket, so a frame is at most 12 fills of sparks. */
const ALPHA_BUCKETS = 4;
const FILLS = COLORS.map((color) =>
  Array.from({ length: ALPHA_BUCKETS }, (_, i) => rgba(color, ((i + 1) / ALPHA_BUCKETS).toFixed(2))),
);
/** Sparks outside the frame are drawn dimmer, so they don't pull attention from the track title above. */
const SPILL_DIM = 0.8;

/**
 * How visible a spark at (`x`, `y`) is: 1 inside the frame, dimmed outside it and fading to 0 at the
 * edge of the spill room, so a spark never meets the hard edge of the canvas. Without spill room
 * nothing outside the frame shows.
 */
export function sparkEdgeAlpha(
  { width, height, spillTop, spillX }: Pick<VisualizerStage, 'width' | 'height' | 'spillTop' | 'spillX'>,
  x: number,
  y: number,
): number {
  const above = Math.max(0, -y);
  const beside = Math.max(0, -x, x - width);
  if (y > height || above > spillTop || beside > spillX) return 0;
  if (above === 0 && beside === 0) return 1;
  return SPILL_DIM * Math.min(1 - above / Math.max(1, spillTop), 1 - beside / Math.max(1, spillX));
}

export function createSparks(stage: VisualizerStage): Visualizer {
  const { ctx, width, height } = stage;
  const n = columnsFor(width, 8, 24, 160);
  const cols = new Columns(n);
  const previous = new Float32Array(n);
  const sparks = new ParticlePool();
  const onset = new OnsetDetector();
  const rng = mulberry32(RNG_SEED);
  const pitch = width / n;
  const barW = Math.max(1, pitch - 2);
  const span = height - 2;
  const ramp = withStops(ctx.createLinearGradient(0, height, 0, 0), [
    [0, 'rgba(6, 182, 212, 0.25)'], [0.6, 'rgba(168, 85, 247, 0.6)'], [1, 'rgba(255, 77, 148, 0.85)'],
  ]);

  /** Throws a spark off the top of a column. */
  const launch = (column: number, sideways: number, up: number, upSpread: number) => {
    sparks.spawn(
      (column + 0.5) * pitch,
      height - cols.levels[column] * span,
      (rng() - 0.5) * sideways,
      -(up + rng() * upSpread),
      LIFE_MIN + rng() * LIFE_SPREAD,
      Math.floor(rng() * COLORS.length),
    );
  };

  return {
    draw({ bands, isPlaying, dt }) {
      cols.follow(bands, dt);
      if (isPlaying) {
        for (let i = 0; i < n; i++) {
          const rise = cols.levels[i] - previous[i];
          if (rise > MIN_RISE && rng() < rise * 4) launch(i, 40, 70 + rise * 500, 60);
        }
        const burst = onset.update(bands, bands.length, dt);
        const count = burst > 0 ? BURST_MIN + Math.round(BURST_SPREAD * burst) : 0;
        for (let i = 0; i < count; i++) launch(Math.floor(rng() * n), 160, 120, 160);
      }
      previous.set(cols.levels);
      const alive = sparks.step(dt, GRAVITY, DRAG, height + SPARK_SIZE);

      ctx.fillStyle = ramp;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const h = cols.levels[i] * span;
        if (h > 0.25) ctx.rect(i * pitch + 1, height - h, barW, h);
      }
      ctx.fill();
      // The hot edge the sparks fly off
      ctx.fillStyle = '#ffd98a';
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (cols.levels[i] > 0.02) ctx.rect(i * pitch + 1, height - cols.levels[i] * span, barW, 1.6);
      }
      ctx.fill();
      return alive > 0 || cols.moving;
    },

    spill() {
      const { x, y, life, maxLife, color, capacity } = sparks;
      const fillSparks = (ink: number, bucket: number) => {
        ctx.beginPath();
        for (let p = 0; p < capacity; p++) {
          if (life[p] <= 0 || color[p] !== ink) continue;
          const alpha = (life[p] / maxLife[p]) * sparkEdgeAlpha(stage, x[p], y[p]);
          // Below half the lowest bucket the spark is effectively gone
          if (alpha < 0.5 / ALPHA_BUCKETS) continue;
          if (Math.min(ALPHA_BUCKETS - 1, Math.floor(alpha * ALPHA_BUCKETS)) !== bucket) continue;
          ctx.rect(x[p] - SPARK_SIZE / 2, y[p] - SPARK_SIZE / 2, SPARK_SIZE, SPARK_SIZE);
        }
        ctx.fillStyle = FILLS[ink][bucket];
        ctx.fill();
      };
      for (let ink = 0; ink < COLORS.length; ink++) {
        for (let bucket = 0; bucket < ALPHA_BUCKETS; bucket++) fillSparks(ink, bucket);
      }
    },
  };
}
