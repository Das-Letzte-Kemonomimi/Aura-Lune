import { createField } from './field';
import { DEPTH_LAYERS, wrap } from './motion';
import { lit } from './pulse';
import { bakeLight, createSprites, type Rgb } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

const TRAIL_POINTS = 3;
/** Frames between two trail points. */
const TRAIL_INTERVAL = 8;

interface Firefly {
  x: number;
  y: number;
  speed: number;
  heading: number;
  turnPhase: number;
  turnSpeed: number;
  /** Position in the blink rhythm: 0 to 1, then again. */
  blink: number;
  blinkSpeed: number;
  color: number;
  /** The last positions as x, y pairs, written in a circle. */
  trail: Float32Array;
  trailAt: number;
  trailClock: number;
}

const GLOWS: readonly Rgb[] = [
  [250, 204, 21],
  [190, 242, 60],
  [120, 235, 130],
];
const CORE: Rgb = [255, 253, 220];
const GLOW_RADIUS = 17;
const MARGIN = 34;

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Brightness over one blink: a quick rise, a short glow, a slow fade and a dark pause. */
function blinkAt(phase: number): number {
  if (phase < 0.12) return smooth(phase / 0.12);
  if (phase < 0.4) return 1;
  if (phase < 0.75) return 1 - smooth((phase - 0.4) / 0.35);
  return 0;
}

/** Lights that wander in curves and blink. */
export function firefliesScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const sprites = createSprites(stage, (resolution) =>
    DEPTH_LAYERS.map(({ size }) => GLOWS.map((glow) => bakeLight(CORE, glow, GLOW_RADIUS * size, resolution))),
  );
  const eachFirefly = createField<Firefly>(stage, 36, (layer, x, y) => {
    const trail = new Float32Array(TRAIL_POINTS * 2);
    for (let i = 0; i < TRAIL_POINTS; i += 1) trail.set([x, y], i * 2);
    return {
      x,
      y,
      speed: (0.3 + rng() * 0.45) * layer.speed,
      heading: rng() * Math.PI * 2,
      turnPhase: rng() * Math.PI * 2,
      turnSpeed: 0.008 + rng() * 0.014,
      blink: rng(),
      blinkSpeed: 1 / (190 + rng() * 200),
      color: Math.floor(rng() * GLOWS.length),
      trail,
      trailAt: 0,
      trailClock: 0,
    };
  });

  return (k) => {
    const baked = sprites();
    ctx.globalCompositeOperation = 'lighter';
    eachFirefly((f, layer, depth) => {
      f.turnPhase += f.turnSpeed * k;
      f.heading += Math.sin(f.turnPhase) * 0.028 * k;
      f.x = wrap(f.x + Math.cos(f.heading) * f.speed * k, stage.width, MARGIN);
      f.y = wrap(f.y + (Math.sin(f.heading) * 0.7 - 0.12) * f.speed * k, stage.height, MARGIN);
      f.blink = (f.blink + f.blinkSpeed * k) % 1;
      f.trailClock += k;
      if (f.trailClock >= TRAIL_INTERVAL) {
        f.trailClock %= TRAIL_INTERVAL;
        f.trail[f.trailAt * 2] = f.x;
        f.trail[f.trailAt * 2 + 1] = f.y;
        f.trailAt = (f.trailAt + 1) % TRAIL_POINTS;
      }

      // On a beat also the dark ones glow a little.
      const light = lit(blinkAt(f.blink) * Math.min(1, layer.alpha + 0.15), stage.pulse, 0.3 * layer.alpha);
      const sprite = baked[depth][f.color];
      if (light < 0.01 || !sprite) return;
      const radius = GLOW_RADIUS * layer.size;
      // `trailAt` is the oldest point, so the tail gets brighter and larger towards the firefly.
      for (let i = 0; i < TRAIL_POINTS; i += 1) {
        const point = ((f.trailAt + i) % TRAIL_POINTS) * 2;
        const near = (i + 1) / (TRAIL_POINTS + 1);
        const half = radius * (0.15 + near * 0.3);
        ctx.globalAlpha = light * near * 0.3;
        ctx.drawImage(sprite, f.trail[point] - half, f.trail[point + 1] - half, half * 2, half * 2);
      }
      ctx.globalAlpha = light;
      ctx.drawImage(sprite, f.x - radius, f.y - radius, radius * 2, radius * 2);
    });
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };
}
