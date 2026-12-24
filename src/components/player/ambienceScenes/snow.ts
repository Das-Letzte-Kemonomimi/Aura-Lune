import { createField } from './field';
import { DEPTH_LAYERS, MID, windAt, wrap } from './motion';
import { bakeSprite, createSprites } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

interface Flake {
  x: number;
  y: number;
  scale: number;
  fall: number;
  sway: number;
  swaySpeed: number;
  angle: number;
  spin: number;
  isCrystal: boolean;
}

const FLAKE_RADIUS = 2.7;
const CRYSTAL_RADIUS = 5.5;
const CRYSTAL_SHARE = 0.4;
const MARGIN = 18;

function paintFlake(ctx: CanvasRenderingContext2D, radius: number) {
  // The faint blue rim shows a flake on a bright background.
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(0.5, 'rgba(248, 252, 255, 0.95)');
  gradient.addColorStop(1, 'rgba(150, 188, 236, 0.45)');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
}

/** A six-armed snow crystal. */
function paintCrystal(ctx: CanvasRenderingContext2D, radius: number) {
  ctx.lineCap = 'round';
  // A wider blue line below the white one, for bright backgrounds.
  for (const [color, width] of [['rgba(120, 168, 226, 0.65)', 0.22], ['#ffffff', 0.11]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = radius * width;
    for (let arm = 0; arm < 6; arm += 1) {
      ctx.save();
      ctx.rotate((arm * Math.PI) / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -radius);
      for (const [from, length] of [[0.36, 0.24], [0.62, 0.3]]) {
        for (const side of [-1, 1]) {
          ctx.moveTo(0, -radius * from);
          ctx.lineTo(side * radius * length * 0.8, -radius * (from + length * 0.75));
        }
      }
      ctx.stroke();
      ctx.restore();
    }
  }
}

/** Soft snow in the distance, a few crystals, and large flakes out of focus up close. */
export function snowScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const halfOf = (depth: number) => FLAKE_RADIUS * DEPTH_LAYERS[depth].size + DEPTH_LAYERS[depth].blur * 3 + 0.5;
  const sprites = createSprites(stage, (resolution) => ({
    flakes: DEPTH_LAYERS.map(({ size, blur }, depth) =>
      bakeSprite(halfOf(depth) * 2, halfOf(depth) * 2, resolution, (sprite) => paintFlake(sprite, FLAKE_RADIUS * size), { blur }),
    ),
    crystal: bakeSprite(CRYSTAL_RADIUS * 2.4, CRYSTAL_RADIUS * 2.4, resolution, (sprite) => paintCrystal(sprite, CRYSTAL_RADIUS)),
  }));

  const eachFlake = createField<Flake>(stage, 90, (layer, x, y) => ({
    x,
    y,
    scale: 0.7 + rng() * 0.6,
    fall: (0.55 + rng() * 0.55) * layer.speed,
    sway: rng() * Math.PI * 2,
    swaySpeed: 0.012 + rng() * 0.02,
    angle: rng() * Math.PI,
    spin: (rng() - 0.5) * 0.02,
    isCrystal: layer === MID && rng() < CRYSTAL_SHARE,
  }));
  let tick = 0;

  return (k) => {
    tick += k;
    const { flakes, crystal } = sprites();
    eachFlake((f, layer, depth) => {
      f.sway += f.swaySpeed * k;
      f.angle += f.spin * k;
      f.x = wrap(f.x + (windAt(tick, f.y) * 0.5 + Math.sin(f.sway) * 0.35) * layer.speed * k, stage.width, MARGIN);
      f.y += f.fall * k;
      if (f.y > stage.height + MARGIN) {
        f.y = wrap(f.y, stage.height, MARGIN);
        f.x = rng() * stage.width;
      }

      ctx.globalAlpha = layer.alpha;
      if (f.isCrystal) {
        if (!crystal) return;
        const scale = f.scale * stage.resolution;
        const cos = Math.cos(f.angle) * scale;
        const sin = Math.sin(f.angle) * scale;
        const half = CRYSTAL_RADIUS * 1.2;
        ctx.setTransform(cos, sin, -sin, cos, f.x * stage.resolution, f.y * stage.resolution);
        ctx.drawImage(crystal, -half, -half, half * 2, half * 2);
        ctx.setTransform(stage.resolution, 0, 0, stage.resolution, 0, 0);
        return;
      }
      const sprite = flakes[depth];
      if (!sprite) return;
      const half = halfOf(depth) * f.scale;
      ctx.drawImage(sprite, f.x - half, f.y - half, half * 2, half * 2);
    });
    ctx.globalAlpha = 1;
  };
}
