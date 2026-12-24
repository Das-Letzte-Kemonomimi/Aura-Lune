import { DEPTH_LAYERS } from './motion';
import { rainfallScene, type RainSprites } from './rainfall';
import { bakeSprite, createSprites, type Rgb } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

const COLORS: readonly Rgb[] = [
  [34, 211, 238], // Cyan
  [178, 102, 255], // Purple
  [255, 82, 130], // Pink
];
const STREAK_WIDTH = 9;
const STREAK_LENGTH = 60;
const SPLASH_WIDTH = 26;
const SPLASH_HEIGHT = 9;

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
  const sprites = createSprites<RainSprites>(stage, (resolution) => ({
    streaks: DEPTH_LAYERS.map(({ size }) =>
      COLORS.map((color) =>
        bakeSprite(STREAK_WIDTH, STREAK_LENGTH, resolution, (sprite) => paintStreak(sprite, color, 1.3 * size, resolution)),
      ),
    ),
    splashes: COLORS.map((color) =>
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
  return rainfallScene(
    stage,
    {
      count: 80,
      fall: [11, 18],
      slant: 0.075,
      streakWidth: STREAK_WIDTH,
      stretch: 1.35,
      splashWidth: SPLASH_WIDTH,
      splashHeight: SPLASH_HEIGHT,
      splashFrames: 20,
      splashAlpha: 0.75,
      groundDepth: 26,
      colors: COLORS.length,
      blend: 'lighter',
      beatGlow: 0.3,
    },
    sprites,
  );
}
