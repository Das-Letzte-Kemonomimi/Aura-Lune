import { ParticlePool } from '../spectrum/particlePool';
import { countFor } from './detail';
import { bakeLight, bakeSprite, createSprites, type Rgb } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

type Shape = 'round' | 'willow' | 'ring';

interface Rocket {
  phase: 'waiting' | 'rising' | 'burst';
  /** Frames left in this phase. */
  timer: number;
  x: number;
  y: number;
  /** Height at which it bursts. */
  top: number;
  shape: Shape;
  color: number;
}

const COLORS: ReadonlyArray<readonly [core: Rgb, glow: Rgb]> = [
  [[255, 244, 205], [255, 180, 70]],
  [[255, 220, 230], [255, 80, 120]],
  [[215, 235, 255], [70, 150, 255]],
  [[240, 220, 255], [170, 95, 255]],
  [[220, 255, 235], [60, 220, 150]],
  [[255, 226, 165], [255, 150, 50]], // Only for willows
];
const WILLOW = COLORS.length - 1;
/** Three rockets with at most this many sparks each stay below 260 sparks at 1080p. */
const SPARKS_PER_BURST = 86;
/** Room for the largest number of sparks at any window size and detail level. */
const POOL_SIZE = SPARKS_PER_BURST * 3 * 2.5;
/** Seconds and units: how sparks fall and how the air slows them down. */
const GRAVITY = 15;
const DRAG = 1.7;
const RISE_SPEED = 4.6;
/** A rocket this close to its burst, in frames, does not wait for it when a beat comes. */
const READY_FRAMES = 24;
const SPARK_LENGTH = 40;
const SPARK_HEIGHT = 9;
/** A spark's tail shows the way it flew in this many seconds. */
const TAIL_SECONDS = 0.42;
const WILLOW_TAIL_SECONDS = 1.15;
const FLASH_RADIUS = 46;
const FLASH_FRAMES = 16;
const BURST_FRAMES = 150;

const rgba = ([red, green, blue]: Rgb, alpha: number) => `rgba(${red}, ${green}, ${blue}, ${alpha})`;

/** A glowing head on the right and a tail that thins out to the left. */
function paintSpark(ctx: CanvasRenderingContext2D, [core, glow]: readonly [Rgb, Rgb], resolution: number) {
  const tail = -SPARK_LENGTH / 2;
  const head = SPARK_LENGTH / 2 - SPARK_HEIGHT / 2;
  const gradient = ctx.createLinearGradient(tail, 0, head, 0);
  gradient.addColorStop(0, rgba(glow, 0));
  gradient.addColorStop(0.5, rgba(glow, 0.28));
  gradient.addColorStop(0.9, rgba(glow, 0.8));
  gradient.addColorStop(1, rgba(core, 1));
  ctx.fillStyle = gradient;
  ctx.shadowColor = rgba(glow, 0.8);
  ctx.shadowBlur = 2.5 * resolution;
  ctx.beginPath();
  ctx.moveTo(tail, 0);
  ctx.lineTo(head, -0.75);
  ctx.arc(head, 0, 0.75, -Math.PI / 2, Math.PI / 2);
  ctx.closePath();
  ctx.fill();
}

/** Distant festival fireworks: a rocket rises, bursts, and its sparks fade while they fall. */
export function fireworksScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const sprites = createSprites(stage, (resolution) => ({
    sparks: COLORS.map((color) =>
      bakeSprite(SPARK_LENGTH, SPARK_HEIGHT, resolution, (sprite) => paintSpark(sprite, color, resolution)),
    ),
    flashes: COLORS.map(([core, glow]) => bakeLight(core, glow, FLASH_RADIUS, resolution)),
  }));
  const sparks = new ParticlePool(POOL_SIZE);

  const advance = (seconds: number) => {
    sparks.step(seconds, GRAVITY, DRAG, Infinity);
    // The pool slows sparks down sideways only.
    const drag = Math.exp(-DRAG * seconds);
    for (let i = 0; i < sparks.capacity; i += 1) sparks.vy[i] *= drag;
  };

  const launch = (r: Rocket) => {
    r.phase = 'rising';
    r.x = (0.12 + rng() * 0.76) * stage.width;
    r.y = stage.height;
    r.top = (0.16 + rng() * 0.3) * stage.height;
    r.timer = (r.y - r.top) / RISE_SPEED;
    const pick = rng();
    r.shape = pick < 0.6 ? 'round' : pick < 0.85 ? 'willow' : 'ring';
    r.color = r.shape === 'willow' ? WILLOW : Math.floor(rng() * WILLOW);
  };
  const burst = (r: Rocket) => {
    r.phase = 'burst';
    r.timer = BURST_FRAMES;
    const count = countFor(stage, r.shape === 'ring' ? 44 : SPARKS_PER_BURST);
    const speed = 140 + rng() * 80;
    const tilt = rng() * Math.PI;
    const isTwoColored = r.shape === 'round' && rng() < 0.4;
    const second = Math.floor(rng() * WILLOW);
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2;
      if (r.shape === 'ring') {
        // A circle seen from the side.
        const x = Math.cos(angle) * speed;
        const y = Math.sin(angle) * speed * 0.42;
        sparks.spawn(r.x, r.y, x * Math.cos(tilt) - y * Math.sin(tilt), x * Math.sin(tilt) + y * Math.cos(tilt), 1.8 + rng() * 0.3, r.color);
        continue;
      }
      // Even over a ball, seen from the front.
      const depth = rng() * 2 - 1;
      const spread = Math.sqrt(1 - depth * depth) * speed * (r.shape === 'willow' ? 0.35 + rng() * 0.6 : 0.92 + rng() * 0.16);
      const life = r.shape === 'willow' ? 2.4 + rng() * 0.9 : 1.6 + rng() * 0.7;
      const isInner = isTwoColored && i % 3 === 0;
      const reach = isInner ? spread * 0.5 : spread;
      sparks.spawn(r.x, r.y, Math.cos(angle) * reach, Math.sin(angle) * reach, life, isInner ? second : r.color);
    }
  };

  // One after the other, so that the still picture for reduced motion (240 frames in) shows a fresh burst.
  const rockets = Array.from({ length: 3 }, (_, i): Rocket => (
    { phase: 'waiting', timer: 1 + i * 55, x: 0, y: 0, top: 0, shape: 'round', color: 0 }
  ));
  // The show has already begun.
  launch(rockets[0]);
  rockets[0].y = rockets[0].top;
  burst(rockets[0]);
  advance(0.35);

  const step = (r: Rocket, k: number) => {
    r.timer -= k;
    if (r.phase === 'rising') r.y = Math.max(r.top, r.y - RISE_SPEED * k);
    if (r.phase === 'rising' && r.timer < READY_FRAMES && stage.pulse.isHit) return burst(r);
    if (r.timer > 0) return;
    if (r.phase === 'waiting') return launch(r);
    if (r.phase === 'rising') return burst(r);
    r.phase = 'waiting';
    r.timer = 5 + rng() * 50;
  };

  return (k) => {
    const baked = sprites();
    const { resolution } = stage;
    advance(k / 60);
    ctx.globalCompositeOperation = 'lighter';

    for (const r of rockets) {
      step(r, k);
      const spark = baked.sparks[r.color];
      if (r.phase === 'rising' && spark) {
        // Slightly unsteady, and dimmer the closer it is to its burst.
        ctx.globalAlpha = Math.min(1, 0.35 + r.timer / 60);
        ctx.setTransform(0, -resolution, resolution, 0, (r.x + Math.sin(r.y * 0.09) * 0.7) * resolution, r.y * resolution);
        ctx.drawImage(spark, SPARK_HEIGHT / 2 - SPARK_LENGTH, -SPARK_HEIGHT / 2, SPARK_LENGTH, SPARK_HEIGHT);
      }
      const flash = baked.flashes[r.color];
      const flashAge = BURST_FRAMES - r.timer;
      if (r.phase === 'burst' && flashAge < FLASH_FRAMES && flash) {
        ctx.setTransform(resolution, 0, 0, resolution, r.x * resolution, r.y * resolution);
        ctx.globalAlpha = 0.3 * (1 - flashAge / FLASH_FRAMES);
        ctx.drawImage(flash, -FLASH_RADIUS, -FLASH_RADIUS, FLASH_RADIUS * 2, FLASH_RADIUS * 2);
      }
    }

    for (let i = 0; i < sparks.capacity; i += 1) {
      const life = sparks.life[i];
      const sprite = baked.sparks[sparks.color[i]];
      if (life <= 0 || !sprite) continue;
      const vx = sparks.vx[i];
      const vy = sparks.vy[i];
      const speed = Math.max(1, Math.hypot(vx, vy));
      const part = life / sparks.maxLife[i];
      // Sparks glitter while they go out; the index gives each its own rhythm.
      const glitter = part < 0.35 ? 0.65 + 0.35 * Math.sin(life * 34 + i * 2.4) : 1;
      ctx.globalAlpha = Math.min(1, part * 2.4) * glitter;
      const across = (resolution * (0.75 + part * 0.5)) / speed;
      // Where it was a moment ago follows from its speed and the drag, so no positions have to be kept.
      const seconds = Math.min(sparks.maxLife[i] - life, sparks.color[i] === WILLOW ? WILLOW_TAIL_SECONDS : TAIL_SECONDS);
      const tail = (speed * (Math.exp(DRAG * seconds) - 1)) / DRAG;
      const along = (resolution * Math.max(0.12, tail / SPARK_LENGTH)) / speed;
      ctx.setTransform(vx * along, vy * along, -vy * across, vx * across, sparks.x[i] * resolution, sparks.y[i] * resolution);
      ctx.drawImage(sprite, SPARK_HEIGHT / 2 - SPARK_LENGTH, -SPARK_HEIGHT / 2, SPARK_LENGTH, SPARK_HEIGHT);
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(resolution, 0, 0, resolution, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  };
}
