import { createField } from './field';
import { DEPTH_LAYERS } from './motion';
import { bakeSprite, createSprites, type Rgb } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

interface NeonDrop {
  x: number;
  y: number;
  speed: number;
  color: number;
  /** Where it hits the ground, in units above the bottom edge. */
  ground: number;
}

interface Splash {
  x: number;
  y: number;
  /** Frames since the hit; `SPLASH_FRAMES` = over. */
  age: number;
  color: number;
  size: number;
}

const COLORS: readonly Rgb[] = [
  [34, 211, 238], // Cyan
  [178, 102, 255], // Purple
  [255, 82, 130], // Pink
];
const STREAK_WIDTH = 9;
const STREAK_LENGTH = 60;
/** All drops fall in one direction, as in a steady wind. */
const SLANT = 0.075;
/** Frames (60 Hz) between two drawn pictures: a streak is as long as the way a drop falls in that time. */
const FRAMES_PER_PICTURE = 2;
const SPLASH_WIDTH = 26;
const SPLASH_HEIGHT = 9;
const SPLASH_FRAMES = 20;
const MAX_SPLASHES = 28;

const rgba = ([red, green, blue]: Rgb, alpha: number) => `rgba(${red}, ${green}, ${blue}, ${alpha})`;

/** A streak with a fading tail above and a bright head below. */
function paintStreak(ctx: CanvasRenderingContext2D, color: Rgb, width: number, resolution: number) {
  const top = -STREAK_LENGTH / 2;
  const head = STREAK_LENGTH / 2 - width;
  const gradient = ctx.createLinearGradient(0, top, 0, head);
  gradient.addColorStop(0, rgba(color, 0));
  gradient.addColorStop(0.7, rgba(color, 0.65));
  gradient.addColorStop(0.93, rgba(color, 1));
  gradient.addColorStop(1, '#ffffff');
  ctx.fillStyle = gradient;
  ctx.shadowColor = rgba(color, 0.9);
  ctx.shadowBlur = 5 * resolution;
  ctx.beginPath();
  ctx.moveTo(0, top);
  ctx.lineTo(width / 2, head - width);
  ctx.arc(0, head, width / 2, 0, Math.PI);
  ctx.closePath();
  ctx.fill();
}

/** Neon rain that splashes on the ground at the bottom of the window. */
export function neonRainScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const sprites = createSprites(stage, (resolution) => ({
    streaks: DEPTH_LAYERS.map(({ size }) =>
      COLORS.map((color) =>
        bakeSprite(STREAK_WIDTH, STREAK_LENGTH, resolution, (sprite) => paintStreak(sprite, color, 1.3 * size, resolution)),
      ),
    ),
    rings: COLORS.map((color) =>
      bakeSprite(SPLASH_WIDTH, SPLASH_HEIGHT, resolution, (sprite) => {
        sprite.strokeStyle = rgba(color, 0.9);
        sprite.lineWidth = 0.8;
        sprite.shadowColor = rgba(color, 1);
        sprite.shadowBlur = 2.5 * resolution;
        sprite.beginPath();
        sprite.ellipse(0, 0, SPLASH_WIDTH / 2 - 2, SPLASH_HEIGHT / 2 - 1.5, 0, 0, Math.PI * 2);
        sprite.stroke();
      }),
    ),
  }));

  const eachDrop = createField<NeonDrop>(stage, 80, (layer, x, y) => ({
    x,
    y,
    speed: (11 + rng() * 7) * layer.speed,
    color: Math.floor(rng() * COLORS.length),
    // Distant drops land higher up in the picture.
    ground: (1.6 - layer.size) * 26 + rng() * 14,
  }));
  const splashes: Splash[] = Array.from({ length: MAX_SPLASHES }, () => ({ x: 0, y: 0, age: SPLASH_FRAMES, color: 0, size: 1 }));
  let nextSplash = 0;

  return (k) => {
    const baked = sprites();
    ctx.globalCompositeOperation = 'lighter';
    const { resolution } = stage;
    eachDrop((d, layer, depth) => {
      d.y += d.speed * k;
      d.x -= d.speed * SLANT * k;
      const ground = stage.height - d.ground;
      if (d.y >= ground) {
        const splash = splashes[nextSplash];
        nextSplash = (nextSplash + 1) % MAX_SPLASHES;
        splash.x = d.x + (d.y - ground) * SLANT;
        splash.y = ground;
        splash.age = 0;
        splash.color = d.color;
        splash.size = 0.5 + layer.size * 0.35;
        d.y = -rng() * 80;
        d.x = rng() * (stage.width + stage.height * SLANT);
        return;
      }
      const sprite = baked.streaks[depth][d.color];
      if (!sprite) return;
      const length = d.speed * FRAMES_PER_PICTURE * 1.35;
      ctx.globalAlpha = layer.alpha;
      // A sheared copy leans the streak without turning it; the head is at the drop.
      ctx.setTransform(resolution, 0, -SLANT * resolution, resolution, d.x * resolution, d.y * resolution);
      ctx.drawImage(sprite, -STREAK_WIDTH / 2, -length, STREAK_WIDTH, length);
    });
    ctx.setTransform(resolution, 0, 0, resolution, 0, 0);

    for (const splash of splashes) {
      if (splash.age >= SPLASH_FRAMES) continue;
      const part = splash.age / SPLASH_FRAMES;
      splash.age += k;
      const ring = baked.rings[splash.color];
      if (!ring) continue;
      const grow = splash.size * (0.25 + 0.75 * Math.sqrt(part));
      ctx.globalAlpha = (1 - part) * 0.75;
      ctx.drawImage(ring, splash.x - (SPLASH_WIDTH / 2) * grow, splash.y - (SPLASH_HEIGHT / 2) * grow, SPLASH_WIDTH * grow, SPLASH_HEIGHT * grow);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };
}
