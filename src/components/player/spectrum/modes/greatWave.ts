/**
 * Great Wave: a woodblock-print sea. Four layers of leaning waves carry the bass at the back and the
 * highs in front, with foam on the crests, a red sun, Mount Fuji and a small boat riding it out.
 */
import { roundRectPath } from '../../../../utils/canvasDraw';
import { resampleBands } from '../../../../utils/spectrumResample';
import { TAU, withColors } from '../../canvasArt';
import type { CreateDrawer } from '../visualizer';
import { Columns } from './columns';
import { Beat, clamp, createBackdrop, mean } from './shared';

interface SeaLayer {
  /** Water line, height of the waves and their length, in parts of the frame height. */
  base: number;
  amp: number;
  len: number;
  speed: number;
  /** How far tall crests curl over. */
  lean: number;
  fill: readonly [top: string, bottom: string];
  foam: string;
}

/** Back to front. */
const LAYERS: readonly SeaLayer[] = [
  { base: 0.62, amp: 0.3, len: 1.75, speed: 0.32, lean: 0.42, fill: ['#5b7fb0', '#2c4c86'], foam: 'rgba(253, 244, 227, 0.75)' },
  { base: 0.72, amp: 0.36, len: 1.3, speed: -0.42, lean: 0.55, fill: ['#2f5fa3', '#17356f'], foam: 'rgba(253, 244, 227, 0.85)' },
  { base: 0.86, amp: 0.36, len: 1.05, speed: 0.55, lean: 0.62, fill: ['#1f4a93', '#0e2559'], foam: 'rgba(255, 248, 234, 0.95)' },
  { base: 1, amp: 0.3, len: 0.8, speed: -0.7, lean: 0.5, fill: ['#173a7d', '#081638'], foam: '#fff8ea' },
];
/** The boat rides on this layer and is half hidden by the next one. */
const BOAT_LAYER = 2;
/** Each layer listens to its own quarter of the columns. */
const COLUMNS_PER_LAYER = 8;

function paintSky(g: CanvasRenderingContext2D, width: number, height: number): void {
  g.fillStyle = withColors(g.createLinearGradient(0, 0, 0, height * 0.75), ['#1c1440', '#a5416f', '#f6b98f']);
  g.fillRect(0, 0, width, height);
  g.fillStyle = '#e5304c';
  g.beginPath();
  g.arc(width * 0.3, height * 0.42, height * 0.27, 0, TAU);
  g.fill();
  // Flat print clouds
  g.fillStyle = 'rgba(255, 236, 214, 0.28)';
  for (const [x, y, w] of [[0.12, 0.2, 0.9], [0.46, 0.13, 1.3], [0.88, 0.26, 1]]) {
    g.beginPath();
    roundRectPath(g, width * x - height * w * 0.5, height * y, height * w, height * 0.05, height * 0.03);
    g.fill();
    g.beginPath();
    roundRectPath(g, width * x - height * w * 0.28, height * (y + 0.06), height * w * 0.8, height * 0.04, height * 0.02);
    g.fill();
  }
}

function paintFuji(g: CanvasRenderingContext2D, width: number, height: number): void {
  const x = width * 0.68;
  const y = height * 0.7;
  const h = height * 0.46;
  const w = height * 0.95;
  g.fillStyle = '#3b3268';
  g.beginPath();
  g.moveTo(x - w, y);
  g.quadraticCurveTo(x - w * 0.3, y - h * 0.35, x - w * 0.1, y - h);
  g.lineTo(x + w * 0.1, y - h);
  g.quadraticCurveTo(x + w * 0.3, y - h * 0.35, x + w, y);
  g.fill();
  // Snow cap
  g.fillStyle = '#fff4e2';
  g.beginPath();
  for (const [u, v] of [[-0.1, 1], [0.1, 1], [0.24, 0.62], [0.13, 0.7], [0.05, 0.55], [-0.04, 0.7], [-0.13, 0.56], [-0.24, 0.62]]) {
    g.lineTo(x + w * u, y - h * v);
  }
  g.fill();
}

/** The boat, `w` units from the middle to the stern, on the water at the origin. */
function drawBoat(ctx: CanvasRenderingContext2D, w: number): void {
  ctx.fillStyle = '#3a1d1a';
  ctx.beginPath();
  ctx.moveTo(-w, -w * 0.3);
  ctx.quadraticCurveTo(0, w * 0.35, w * 1.15, -w * 0.42);
  ctx.quadraticCurveTo(0, 0, -w, -w * 0.3);
  ctx.fill();
  ctx.fillStyle = '#fff1d8';
  ctx.beginPath();
  ctx.moveTo(-w * 0.05, -w * 1.3);
  ctx.quadraticCurveTo(w * 0.75, -w * 0.8, w * 0.55, -w * 0.18);
  ctx.lineTo(-w * 0.05, -w * 0.12);
  ctx.fill();
  ctx.fillStyle = '#e5304c';
  ctx.beginPath();
  ctx.arc(w * 0.26, -w * 0.6, w * 0.15, 0, TAU);
  ctx.fill();
}

export const createGreatWave: CreateDrawer = (stage) => {
  const { ctx, width, height } = stage;
  const drawBack = createBackdrop(stage, (g) => {
    paintSky(g, width, height);
    paintFuji(g, width, height);
  });
  const fills = LAYERS.map(({ base, amp, fill }) =>
    withColors(ctx.createLinearGradient(0, height * (base - amp), 0, height), fill),
  );
  const beat = new Beat(0.45);
  const cols = new Columns(LAYERS.length * COLUMNS_PER_LAYER);
  const quarters = LAYERS.map((_, k) => cols.levels.subarray(k * COLUMNS_PER_LAYER, (k + 1) * COLUMNS_PER_LAYER));
  const n = clamp(Math.round(width / 5), 48, 320);
  /** The surface of the layer being drawn, as `n + 1` points, and the music under each point. */
  const xs = new Float32Array(n + 1);
  const ys = new Float32Array(n + 1);
  const lift = new Float32Array(n + 1);
  let t = 0;

  const shapeSurface = (layer: SeaLayer, k: number) => {
      resampleBands(quarters[k], COLUMNS_PER_LAYER, n + 1, lift);
    const waveLength = height * layer.len * 1.5;
    for (let i = 0; i <= n; i++) {
      const x = (i / n) * (width + height) - height / 2;
      const crest = ((1 + Math.sin((x / waveLength) * TAU + t * layer.speed * 4 + k * 2)) / 2) ** 2.2;
      const swell = 0.5 + 0.5 * Math.sin((x / waveLength) * 0.37 * TAU - t * layer.speed + k);
      const loud = 0.16 + (0.45 + 0.55 * swell) * (0.18 + 1.05 * lift[i]);
      const h = height * layer.amp * loud * (1 + 0.18 * beat.pulse) * crest;
      // Leaning forward by height squared makes tall crests curl over
      xs[i] = x + Math.sign(-layer.speed) * layer.lean * h * (h / (height * 0.3));
      ys[i] = height * layer.base - h;
    }
  };

  const fillWater = (k: number) => {
    ctx.beginPath();
    ctx.moveTo(xs[0], height + 2);
    for (let i = 0; i <= n; i++) ctx.lineTo(xs[i], ys[i]);
    ctx.lineTo(xs[n], height + 2);
    ctx.closePath();
    ctx.fillStyle = fills[k];
    ctx.fill();
  };

  /** Print lines that follow the surface. */
  const strokePrintLines = (waterLine: number) => {
    ctx.strokeStyle = 'rgba(214, 230, 255, 0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let depth = 1; depth <= 3; depth++) {
      ctx.moveTo(xs[0], ys[0] + depth * height * 0.045 + (waterLine - ys[0]) * 0.1 * depth);
      for (let i = 1; i <= n; i++) {
        ctx.lineTo(xs[i], ys[i] + depth * height * 0.045 + (waterLine - ys[i]) * 0.1 * depth);
      }
    }
    ctx.stroke();
  };

  /** Foam: thicker towards each crest, with claw-like drops on the tall ones. */
  const fillFoam = ({ base, amp, speed, foam }: SeaLayer) => {
    ctx.fillStyle = foam;
    ctx.beginPath();
    for (let i = 1; i < n; i++) {
      const h = (height * base - ys[i]) / (height * amp);
      const r = height * 0.03 * clamp(h * 1.5 - 0.14, 0, 1);
      if (r < 0.35) continue;
      ctx.moveTo(xs[i] + r, ys[i]);
      ctx.arc(xs[i], ys[i], r * (0.75 + 0.35 * ((i * 7) % 3)), 0, TAU);
      if (h <= 0.55 || i % 3 !== 0) continue;
      const reach = height * (0.03 + 0.05 * (h - 0.55));
      const dropX = xs[i] + Math.sign(-speed) * reach * (1 + (i % 2));
      const dropY = ys[i] - reach * (0.4 + (i % 4) * 0.35);
      ctx.moveTo(dropX + r * 0.45, dropY);
      ctx.arc(dropX, dropY, r * 0.45, 0, TAU);
    }
    ctx.fill();
  };

  const drawLayer = (k: number) => {
    const layer = LAYERS[k];
    shapeSurface(layer, k);
    fillWater(k);
    strokePrintLines(height * layer.base);
    fillFoam(layer);
  };

  /** Draws the boat on the surface of the last shaped layer. */
  const floatBoat = () => {
    const i = clamp(Math.round(n * (0.5 + 0.06 * Math.sin(t * 0.4))), 2, n - 2);
    const tilt = Math.atan2(ys[i + 2] - ys[i - 2], xs[i + 2] - xs[i - 2]);
    ctx.save();
    ctx.translate(xs[i], ys[i]);
    ctx.rotate(clamp(tilt, -0.5, 0.5));
    drawBoat(ctx, height * 0.16);
    ctx.restore();
  };

  return (frame) => {
    beat.follow(frame);
    cols.follow(frame.bands, frame.dt);
    if (frame.isPlaying) t += frame.dt * (0.8 + 1.6 * mean(cols.levels, 0, 6));
    drawBack();
    for (let k = 0; k < LAYERS.length; k++) {
      drawLayer(k);
      if (k === BOAT_LAYER) floatBoat();
    }
    return cols.moving || beat.pulse > 0;
  };
};
