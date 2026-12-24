import { createField } from './field';
import { DEPTH_LAYERS, wrap } from './motion';
import { lit } from './pulse';
import { bakeSprite, createSprites, type Rgb } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

interface Disc {
  x: number;
  y: number;
  driftX: number;
  driftY: number;
  scale: number;
  color: number;
  phase: number;
  speed: number;
}

/** Warm city lights with some violet in between. */
const COLORS: readonly Rgb[] = [
  [255, 190, 95],
  [255, 140, 80],
  [255, 120, 165],
  [175, 120, 255],
  [120, 150, 255],
];
const RADIUS = 30;
/** Largest size a disc can get: its own scale times the breathing. */
const MAX_SCALE = 1.4;

/** Out-of-focus light: an even disc with a brighter rim, as a lens draws it. */
function paintDisc(ctx: CanvasRenderingContext2D, [red, green, blue]: Rgb, radius: number) {
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  for (const [distance, alpha] of [[0, 0.38], [0.6, 0.4], [0.82, 0.47], [0.9, 0.6], [0.94, 0.42], [1, 0]]) {
    gradient.addColorStop(distance, `rgba(${red}, ${green}, ${blue}, ${alpha})`);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
}

/** Large soft discs of light that drift and breathe. */
export function bokehScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const sprites = createSprites(stage, (resolution) =>
    DEPTH_LAYERS.map(({ size }) => {
      const radius = RADIUS * size;
      return COLORS.map((color) => bakeSprite(radius * 2, radius * 2, resolution, (sprite) => paintDisc(sprite, color, radius)));
    }),
  );
  const eachDisc = createField<Disc>(stage, 26, (layer, x, y) => ({
    x,
    y,
    driftX: (rng() - 0.5) * 0.24 * layer.speed,
    driftY: -(0.04 + rng() * 0.14) * layer.speed,
    scale: 0.7 + rng() * 0.6,
    color: Math.floor(rng() * COLORS.length),
    phase: rng() * Math.PI * 2,
    speed: 0.008 + rng() * 0.012,
  }));

  return (k) => {
    const baked = sprites();
    ctx.globalCompositeOperation = 'lighter';
    eachDisc((d, layer, depth) => {
      const margin = RADIUS * layer.size * MAX_SCALE;
      d.x = wrap(d.x + d.driftX * k, stage.width, margin);
      d.y = wrap(d.y + d.driftY * k, stage.height, margin);
      d.phase += d.speed * k;
      const sprite = baked[depth][d.color];
      if (!sprite) return;
      const breath = Math.sin(d.phase);
      const half = RADIUS * layer.size * d.scale * (1 + breath * 0.05);
      ctx.globalAlpha = lit(layer.alpha * (0.74 + breath * 0.26), stage.pulse, 0.2 * layer.alpha);
      ctx.drawImage(sprite, d.x - half, d.y - half, half * 2, half * 2);
    });
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };
}
