import { createScatter } from './motion';
import { lit } from './pulse';
import { bakeLight, bakeSprite, createSprites, type Rgb } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

/** The light is drawn on this small canvas and scaled up: it has no detail that could get lost. */
const SKY_WIDTH = 128;
const SKY_HEIGHT = 72;
/** The small canvas covers this part of the window, from the top. */
const SKY_SHARE = 0.86;
const RAY_WIDTH = 4;
const RAY_HEIGHT = 38;
/** Rays stand closer than they are wide, so a ribbon has no gaps. */
const RAY_STEP = 2;
/** Frames (60 Hz) between two drawings of the light. It moves too slowly to need every picture. */
const REDRAW_FRAMES = 4;

interface Ribbon {
  color: number;
  /** Lower edge as a part of the sky, and how far it waves up and down. */
  y: number;
  wave: number;
  height: number;
  alpha: number;
  drift: number;
}

/** Colour at the lower edge and at the top of a ray. */
const COLORS: ReadonlyArray<readonly [low: Rgb, high: Rgb]> = [
  [[70, 255, 160], [60, 120, 255]],
  [[60, 235, 205], [150, 80, 255]],
  [[120, 130, 255], [230, 80, 200]],
];
/** Back to front. */
const RIBBONS: readonly Ribbon[] = [
  { color: 2, y: 0.48, wave: 0.1, height: 0.85, alpha: 0.4, drift: 0.7 },
  { color: 1, y: 0.62, wave: 0.12, height: 1, alpha: 0.55, drift: -0.9 },
  { color: 0, y: 0.76, wave: 0.13, height: 1.15, alpha: 0.75, drift: 1.1 },
  { color: 0, y: 0.9, wave: 0.08, height: 0.7, alpha: 0.35, drift: -1.4 },
];
const STARS = 34;
const STAR_RADIUS = 4;

const mix = (from: number, to: number, part: number) => Math.round(from + (to - from) * part);

/** One ray: bright at its lower edge, fading and changing colour upwards, soft on both sides. */
function bakeRay([low, high]: readonly [Rgb, Rgb]) {
  return bakeSprite(
    RAY_WIDTH * 2,
    RAY_HEIGHT + 8,
    1,
    (ctx) => {
      const bottom = RAY_HEIGHT / 2;
      const gradient = ctx.createLinearGradient(0, bottom, 0, -bottom);
      for (let i = 0; i <= 12; i += 1) {
        const up = i / 12;
        // The lower edge comes in quickly, the top fades out slowly.
        const alpha = Math.min(1, up / 0.1) * (1 - up) ** 1.7;
        const color = [0, 1, 2].map((channel) => mix(low[channel], high[channel], up));
        gradient.addColorStop(up, `rgba(${color.join(', ')}, ${alpha.toFixed(4)})`);
      }
      ctx.fillStyle = gradient;
      ctx.fillRect(-RAY_WIDTH / 2, -bottom, RAY_WIDTH, RAY_HEIGHT);
    },
    { blur: 1 },
  );
}

/** Slow ribbons of northern lights over a few stars. */
export function auroraScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const rays = COLORS.map(bakeRay);
  const star = createSprites(stage, (resolution) => bakeLight([255, 255, 255], [170, 200, 255], STAR_RADIUS, resolution));
  const scatter = createScatter(rng);
  const stars = Array.from({ length: STARS }, (_, index) => {
    const { x, y } = scatter(index, 1, 0.8);
    return { x: (x + rng() * 0.12) % 1, y: y + rng() * 0.08, size: 0.25 + rng() ** 3 * 0.6, phase: rng() * Math.PI * 2, speed: 0.012 + rng() * 0.03 };
  });
  const phases = RIBBONS.map(() => rng() * 100);

  const canvas = document.createElement('canvas');
  canvas.width = SKY_WIDTH;
  canvas.height = SKY_HEIGHT;
  const sky = canvas.getContext('2d');
  let tick = 0;
  let sinceRedraw = REDRAW_FRAMES;

  const drawRibbon = (target: CanvasRenderingContext2D, ribbon: Ribbon, phase: number) => {
    const sprite = rays[ribbon.color];
    if (!sprite) return;
    const t = tick * 0.0032 * ribbon.drift + phase;
    for (let x = -RAY_WIDTH; x < SKY_WIDTH + RAY_WIDTH; x += RAY_STEP) {
      const across = x / SKY_WIDTH;
      const fold = Math.sin(across * 4.2 + t) * 0.6 + Math.sin(across * 9.1 - t * 1.7) * 0.28 + Math.sin(across * 17 + t * 2.3) * 0.12;
      // Wide patches of light with narrow rays in them, both moving sideways.
      const patch = 0.55 + 0.45 * Math.sin(across * 5.3 - t * 1.3 + phase);
      const ray = 0.72 + 0.18 * Math.sin(across * 41 + t * 5) + 0.1 * Math.sin(across * 83 - t * 7);
      const height = RAY_HEIGHT * ribbon.height * (0.75 + 0.25 * ray + 0.2 * fold);
      const bottom = (ribbon.y + fold * ribbon.wave) * SKY_HEIGHT;
      target.globalAlpha = ribbon.alpha * patch * ray;
      target.drawImage(sprite, x - RAY_WIDTH, bottom - height, RAY_WIDTH * 2, height);
    }
  };

  return (k) => {
    tick += k;
    const starSprite = star();
    ctx.globalCompositeOperation = 'lighter';
    if (starSprite) {
      for (const s of stars) {
        s.phase += s.speed * k;
        const half = STAR_RADIUS * s.size;
        ctx.globalAlpha = 0.6 + Math.sin(s.phase) * 0.35;
        ctx.drawImage(starSprite, s.x * stage.width - half, s.y * stage.height - half, half * 2, half * 2);
      }
    }
    sinceRedraw += k;
    // Half a frame of tolerance: the time between two pictures is never exact.
    if (sky && sinceRedraw >= REDRAW_FRAMES - 0.5) {
      sinceRedraw = 0;
      sky.globalCompositeOperation = 'source-over';
      sky.clearRect(0, 0, SKY_WIDTH, SKY_HEIGHT);
      sky.globalCompositeOperation = 'lighter';
      for (let i = 0; i < RIBBONS.length; i += 1) drawRibbon(sky, RIBBONS[i], phases[i]);
    }
    if (sky) {
      ctx.globalAlpha = lit(0.8, stage.pulse, 0.2);
      ctx.drawImage(canvas, 0, 0, stage.width, stage.height * SKY_SHARE);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };
}
