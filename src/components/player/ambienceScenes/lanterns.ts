import { createField } from './field';
import { DEPTH_LAYERS, windAt, wrap } from './motion';
import { lit } from './pulse';
import { bakeSprite, createSprites } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

interface Lantern {
  x: number;
  y: number;
  scale: number;
  rise: number;
  sway: number;
  swaySpeed: number;
  flicker: number;
  flickerSpeed: number;
  tint: number;
}

/** Paper colour near the flame, in the middle and at the top. */
const TINTS = [
  ['#fff3c4', '#ffb545', '#e8702a'],
  ['#ffe9b0', '#ff9640', '#cf4a28'],
  ['#fff6d6', '#ffcb6b', '#ef9440'],
] as const;
const WIDTH = 23;
const HEIGHT = 30;
/** Half the sprite: the lantern with the light around it. */
const HALF = 40;

/** A paper sky lantern, open at the bottom, lit from inside. */
function paintLantern(ctx: CanvasRenderingContext2D, [low, middle, high]: readonly [string, string, string], size: number) {
  ctx.scale(size, size);
  const glow = ctx.createRadialGradient(0, 4, 4, 0, 4, HALF - 4);
  for (let i = 0; i <= 8; i += 1) glow.addColorStop(i / 8, `rgba(255, 150, 50, ${(0.42 * (1 - i / 8) ** 2).toFixed(4)})`);
  ctx.fillStyle = glow;
  ctx.fillRect(-HALF, -HALF, HALF * 2, HALF * 2);

  const top = -HEIGHT / 2;
  const bottom = HEIGHT / 2;
  const half = WIDTH / 2;
  ctx.beginPath();
  ctx.moveTo(-half * 0.66, bottom);
  ctx.bezierCurveTo(-half * 0.85, bottom * 0.3, -half * 1.12, top * 0.3, -half * 0.96, top * 0.66);
  ctx.quadraticCurveTo(-half * 0.8, top, 0, top);
  ctx.quadraticCurveTo(half * 0.8, top, half * 0.96, top * 0.66);
  ctx.bezierCurveTo(half * 1.12, top * 0.3, half * 0.85, bottom * 0.3, half * 0.66, bottom);
  ctx.closePath();
  const paper = ctx.createRadialGradient(0, bottom * 0.75, 1, 0, bottom * 0.4, HEIGHT * 0.92);
  paper.addColorStop(0, low);
  paper.addColorStop(0.45, middle);
  paper.addColorStop(1, high);
  ctx.fillStyle = paper;
  ctx.fill();

  // Folds of the paper, kept inside its outline.
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = 'rgba(150, 50, 15, 0.28)';
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  for (const fold of [-0.62, -0.22, 0.22, 0.62]) {
    ctx.moveTo(half * fold * 0.66, bottom);
    ctx.quadraticCurveTo(half * fold * 1.25, 0, half * fold * 0.75, top);
  }
  ctx.stroke();
  ctx.restore();

  // The opening with the flame behind its rim.
  ctx.fillStyle = '#8a3414';
  ctx.beginPath();
  ctx.ellipse(0, bottom, half * 0.66, 1.9, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fffbe6';
  ctx.beginPath();
  ctx.ellipse(0, bottom - 0.4, half * 0.4, 1.1, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** Glowing paper lanterns that rise into the sky. */
export function lanternsScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const sprites = createSprites(stage, (resolution) =>
    DEPTH_LAYERS.map(({ size, blur }) =>
      TINTS.map((tint) =>
        bakeSprite(HALF * 2 * size, HALF * 2 * size, resolution, (sprite) => paintLantern(sprite, tint, size), { blur: blur * 0.7 }),
      ),
    ),
  );
  const eachLantern = createField<Lantern>(stage, 22, (layer, x, y) => ({
    x,
    y,
    scale: 0.75 + rng() * 0.35,
    rise: (0.28 + rng() * 0.3) * layer.speed,
    sway: rng() * Math.PI * 2,
    swaySpeed: 0.009 + rng() * 0.01,
    flicker: rng() * Math.PI * 2,
    flickerSpeed: 0.07 + rng() * 0.07,
    tint: Math.floor(rng() * TINTS.length),
  }));
  let tick = 0;

  return (k) => {
    tick += k;
    const baked = sprites();
    const { resolution } = stage;
    eachLantern((l, layer, depth) => {
      l.sway += l.swaySpeed * k;
      l.flicker += l.flickerSpeed * k;
      const swing = Math.sin(l.sway);
      const half = HALF * layer.size;
      l.x = wrap(l.x + (windAt(tick, l.y) * 0.22 + swing * 0.16) * layer.speed * k, stage.width, half);
      l.y = wrap(l.y - l.rise * k, stage.height, half);

      const sprite = baked[depth][l.tint];
      if (!sprite) return;
      const angle = Math.cos(l.sway) * 0.09;
      const scale = l.scale * resolution;
      const cos = Math.cos(angle) * scale;
      const sin = Math.sin(angle) * scale;
      const flame = 0.92 + (Math.sin(l.flicker) + Math.sin(l.flicker * 2.7)) * 0.04;
      ctx.globalAlpha = lit(Math.min(1, layer.alpha + 0.1) * flame, stage.pulse, 0.2);
      ctx.setTransform(cos, sin, -sin, cos, l.x * resolution, l.y * resolution);
      ctx.drawImage(sprite, -half, -half, half * 2, half * 2);
    });
    ctx.globalAlpha = 1;
    ctx.setTransform(resolution, 0, 0, resolution, 0, 0);
  };
}
