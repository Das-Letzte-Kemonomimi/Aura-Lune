/**
 * Ferrofluid: a pool of black liquid metal pulled into spikes by the music, like the magnetic
 * speaker toys. Rows further back show the spectrum a moment ago, so peaks roll away like ripples.
 */
import { mulberry32 } from '../../../../utils/seededRandom';
import { resampleBands } from '../../../../utils/spectrumResample';
import { TAU, withColors, withStops } from '../../canvasArt';
import { NEON } from '../palette';
import { ParticlePool } from '../particlePool';
import type { CreateDrawer } from '../visualizer';
import { Columns, columnsFor } from './columns';
import { Beat, RNG_SEED, SpectrumTrail, clamp, createBackdrop } from './shared';

const ROWS = 4;

export const createFerrofluid: CreateDrawer = (stage) => {
  const { ctx, width, height } = stage;
  const drawBack = createBackdrop(stage, (g) => {
    g.fillStyle = withColors(g.createLinearGradient(0, 0, width, 0), ['#0c2a3d', '#33155c', '#5a1640']);
    g.fillRect(0, 0, width, height);
    g.fillStyle = withStops(g.createLinearGradient(0, 0, 0, height), [
      [0, 'rgba(4, 3, 12, 0.82)'], [0.7, 'rgba(4, 3, 12, 0)'], [1, 'rgba(4, 3, 12, 0.6)'],
    ]);
    g.fillRect(0, 0, width, height);
  });

  const n = columnsFor(width, 32, 7, 56);
  const cols = new Columns(n);
  const beat = new Beat(0.35);
  const trail = new SpectrumTrail();
  const droplets = new ParticlePool();
  const rng = mulberry32(RNG_SEED);
  const jitter = Float32Array.from({ length: 256 }, mulberry32(77));
  /** The coloured light on every edge. */
  const rim = withColors(ctx.createLinearGradient(0, 0, width, 0), [NEON.cyan, '#8b5cf6', NEON.pink, NEON.amber]);
  const rows = Array.from({ length: ROWS }, (_, row) => {
    const near = 1 - row / ROWS;
    const base = height * (0.56 + 0.4 * near ** 1.25);
    const inset = width * 0.035 * row;
    const body = withColors(ctx.createLinearGradient(0, base - height * 0.55, 0, base + height * 0.1), ['#453a78', '#150f2c', '#020106']);
    return { near, inset, body, pitch: (width - inset * 2) / n, skin: base - height * 0.02 };
  });
  type Row = (typeof rows)[number];

  /** Spikes of the row being drawn: where they stand and how tall they are. */
  const xs = new Float32Array(n);
  const hs = new Float32Array(n);
  const past = new Float32Array(n);

  const shapeSpikes = ({ near, inset, pitch }: Row, row: number, levels: Float32Array, time: number) => {
    const amp = height * (0.4 + 0.2 * near) * (1 + 0.12 * beat.pulse);
    const shift = row % 2 ? pitch / 2 : 0;
    for (let i = 0; i < n; i++) {
      const j = jitter[(i * 7 + row * 31) & 255];
      xs[i] = inset + (i + 0.5) * pitch + shift + (j - 0.5) * pitch * 0.35 + Math.sin(time * 1.4 + j * 6) * pitch * 0.08;
      hs[i] = Math.max(height * 0.012, levels[i] ** 1.15 * amp * (0.7 + 0.45 * j));
    }
  };

  const drawBody = ({ inset, pitch, skin, body }: Row) => {
    const half = pitch * 0.5;
    ctx.beginPath();
    ctx.moveTo(inset - pitch, height + 4);
    ctx.lineTo(inset - pitch * 0.4, skin);
    for (let i = 0; i < n; i++) {
      const x = xs[i];
      const h = hs[i];
      // Concave flanks and a rounded point: the shape surface tension gives a magnet spike
      const r = Math.min(half * 0.16, h * 0.2);
      ctx.bezierCurveTo(x - half * 0.7, skin, x - half * 0.42, skin - h * 0.3, x - r, skin - h + r);
      ctx.quadraticCurveTo(x, skin - h - r * 0.7, x + r, skin - h + r);
      ctx.bezierCurveTo(x + half * 0.42, skin - h * 0.3, x + half * 0.7, skin, x + half, skin);
    }
    ctx.lineTo(width - inset + pitch, height + 4);
    ctx.closePath();
    ctx.fillStyle = body;
    ctx.fill();
  };

  /** The side facing the light: coloured, fading into the black pool, with a highlight down the flank. */
  const drawLight = ({ near, pitch, skin }: Row) => {
    const half = pitch * 0.5;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xs[i];
      const h = hs[i];
      const r = Math.min(half * 0.16, h * 0.2);
      ctx.moveTo(x - half, skin);
      ctx.bezierCurveTo(x - half * 0.7, skin, x - half * 0.42, skin - h * 0.3, x - r, skin - h * 0.96);
      ctx.quadraticCurveTo(x + half * 0.02, skin - h, x + half * 0.05, skin - h * 0.94);
      ctx.quadraticCurveTo(x - half * 0.16, skin - h * 0.4, x - half * 0.2, skin);
    }
    ctx.globalAlpha = 0.12 + 0.55 * near ** 1.5;
    ctx.fillStyle = rim;
    ctx.fill();
    ctx.globalAlpha = 0.1 + 0.45 * near ** 2;
    ctx.strokeStyle = rim;
    ctx.lineWidth = Math.max(0.8, height * 0.011 * near);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.lineWidth = Math.max(0.7, height * 0.009 * near);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xs[i];
      const h = hs[i];
      if (h < height * 0.07) continue;
      ctx.moveTo(x - pitch * 0.03, skin - h * 0.86);
      ctx.quadraticCurveTo(x - pitch * 0.07, skin - h * 0.6, x - pitch * 0.13, skin - h * 0.36);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  };

  /** Beats tear off droplets that fall back in. */
  const splash = () => {
    for (let k = 0; k < 5 + beat.hit * 7; k++) {
      const i = Math.floor(rng() * n);
      const y = height * 0.9 - cols.levels[i] * height * 0.5;
      droplets.spawn((i + 0.5) * (width / n), y, (rng() - 0.5) * height * 0.7, -height * (0.6 + rng() * 0.9), 1.4, 0);
    }
  };
  const drawDroplets = () => {
    const { x, y, life, capacity } = droplets;
    ctx.beginPath();
    for (let i = 0; i < capacity; i++) {
      if (life[i] <= 0) continue;
      const r = height * (0.014 + 0.013 * jitter[i]);
      ctx.moveTo(x[i] + r, y[i]);
      ctx.arc(x[i], y[i], r, 0, TAU);
    }
    ctx.fillStyle = '#221a45';
    ctx.fill();
    ctx.strokeStyle = rim;
    ctx.lineWidth = clamp(height * 0.005, 0.5, 1.2);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    for (let i = 0; i < capacity; i++) {
      if (life[i] > 0) ctx.rect(x[i] - height * 0.008, y[i] - height * 0.01, height * 0.007, height * 0.007);
    }
    ctx.fill();
  };

  return (frame) => {
    const { dt, time, isPlaying } = frame;
    trail.feed(frame);
    beat.follow(frame);
    cols.follow(frame.bands, dt);
    drawBack();
    for (let row = ROWS - 1; row > 0; row--) {
      const bands = trail.row(row * 2 - 1);
      if (bands) resampleBands(bands, bands.length, n, past);
      else past.fill(0);
      shapeSpikes(rows[row], row, past, time);
      drawBody(rows[row]);
      drawLight(rows[row]);
    }
    shapeSpikes(rows[0], 0, cols.levels, time);
    drawBody(rows[0]);
    drawLight(rows[0]);

    if (beat.hit > 0) splash();
    const alive = droplets.step(isPlaying ? dt : 0, height * 2.6, 0.4, height * 0.93);
    drawDroplets();
    return (isPlaying && alive > 0) || cols.moving || beat.pulse > 0;
  };
};
