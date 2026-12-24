import { DEPTH_LAYERS } from './motion';
import { rainfallScene, type RainSprites } from './rainfall';
import { bakeSprite, createSprites, type Rgb } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

/** Grey-blue tones that show on dark and on bright backgrounds. */
const COLORS: readonly Rgb[] = [
  [168, 194, 226],
  [142, 172, 212],
];
const STREAK_WIDTH = 5;
const STREAK_LENGTH = 60;
const RIPPLE_WIDTH = 44;
const RIPPLE_HEIGHT = 13;

const rgba = ([red, green, blue]: Rgb, alpha: number) => `rgba(${red}, ${green}, ${blue}, ${alpha})`;

/** A thin thread of water, clearest near its lower end. */
function paintStreak(ctx: CanvasRenderingContext2D, color: Rgb, width: number) {
  const half = STREAK_LENGTH / 2;
  const gradient = ctx.createLinearGradient(0, -half, 0, half);
  gradient.addColorStop(0, rgba(color, 0));
  gradient.addColorStop(0.75, rgba(color, 0.7));
  gradient.addColorStop(0.96, rgba(color, 1));
  gradient.addColorStop(1, rgba(color, 0.3));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(0, -half);
  ctx.lineTo(width / 2, half - width);
  ctx.arc(0, half - width, width / 2, 0, Math.PI);
  ctx.closePath();
  ctx.fill();
}

/** Two rings on the water, one inside the other. */
function paintRipple(ctx: CanvasRenderingContext2D, color: Rgb) {
  for (const [part, alpha, width] of [[1, 0.9, 0.8], [0.55, 0.5, 0.6]]) {
    ctx.strokeStyle = rgba(color, alpha);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.ellipse(0, 0, (RIPPLE_WIDTH / 2 - 1) * part, (RIPPLE_HEIGHT / 2 - 1) * part, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** Quiet rain that draws rings on the water at the bottom of the window. */
export function rainScene(stage: AmbienceStage): AmbienceScene {
  const sprites = createSprites<RainSprites>(stage, (resolution) => ({
    streaks: DEPTH_LAYERS.map(({ size, blur }) =>
      COLORS.map((color) =>
        bakeSprite(STREAK_WIDTH, STREAK_LENGTH, resolution, (sprite) => paintStreak(sprite, color, 1.35 * size), { blur: blur * 0.2 }),
      ),
    ),
    splashes: COLORS.map((color) => bakeSprite(RIPPLE_WIDTH, RIPPLE_HEIGHT, resolution, (sprite) => paintRipple(sprite, color))),
  }));
  return rainfallScene(
    stage,
    {
      count: 90,
      fall: [10, 15],
      slant: 0.05,
      streakWidth: STREAK_WIDTH,
      stretch: 1.75,
      splashWidth: RIPPLE_WIDTH,
      splashHeight: RIPPLE_HEIGHT,
      splashFrames: 46,
      splashAlpha: 0.8,
      groundDepth: 44,
      colors: COLORS.length,
      blend: 'source-over',
      beatGlow: 0,
    },
    sprites,
  );
}
