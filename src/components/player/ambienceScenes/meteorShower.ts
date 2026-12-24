import { countFor, growPool } from './detail';
import { createScatter } from './motion';
import { lit } from './pulse';
import { bakeLight, bakeSprite, createSprites, type Rgb } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

interface Meteor {
  x: number;
  y: number;
  speed: number;
  angle: number;
  scale: number;
  kind: number;
  /** Frames since it lit up; negative while it waits. */
  age: number;
  life: number;
}

interface Star {
  /** Position as a part of the window, so the sky fits any size. */
  x: number;
  y: number;
  radius: number;
  tint: Rgb;
  phase: number;
  speed: number;
}

const TINTS: readonly Rgb[] = [
  [255, 255, 255],
  [255, 255, 255],
  [200, 216, 255],
  [214, 190, 255],
  [255, 232, 205],
];
const TAILS: readonly Rgb[] = [
  [150, 110, 255],
  [80, 190, 255],
  [130, 230, 215],
];
const STILL_STARS = 170;
const LIVE_STARS = 20;
const LIVE_STAR_RADIUS = 5;
const TAIL_LENGTH = 130;
const METEOR_HEIGHT = 22;
/** One meteor in this many is a large, slow fireball. */
const FIREBALL_ODDS = 12;

const rgba = ([red, green, blue]: Rgb, alpha: number) => `rgba(${red}, ${green}, ${blue}, ${alpha})`;

/** A tapered tail to the left and the glowing head on the right. */
function paintMeteor(ctx: CanvasRenderingContext2D, color: Rgb, resolution: number) {
  const head = TAIL_LENGTH / 2 - METEOR_HEIGHT / 2;
  const tail = -TAIL_LENGTH / 2;
  const gradient = ctx.createLinearGradient(tail, 0, head, 0);
  gradient.addColorStop(0, rgba(color, 0));
  gradient.addColorStop(0.5, rgba(color, 0.35));
  gradient.addColorStop(0.88, rgba(color, 0.95));
  gradient.addColorStop(1, '#ffffff');
  ctx.fillStyle = gradient;
  ctx.shadowColor = rgba(color, 0.8);
  ctx.shadowBlur = 6 * resolution;
  ctx.beginPath();
  ctx.moveTo(tail, 0);
  ctx.lineTo(head, -1.1);
  ctx.arc(head, 0, 1.1, -Math.PI / 2, Math.PI / 2);
  ctx.closePath();
  ctx.fill();

  ctx.shadowBlur = 0;
  const flare = ctx.createRadialGradient(head, 0, 0, head, 0, METEOR_HEIGHT / 2);
  flare.addColorStop(0, 'rgba(255, 255, 255, 1)');
  flare.addColorStop(0.16, rgba([225, 235, 255], 0.75));
  flare.addColorStop(0.45, rgba(color, 0.2));
  flare.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = flare;
  ctx.fillRect(head - METEOR_HEIGHT / 2, -METEOR_HEIGHT / 2, METEOR_HEIGHT, METEOR_HEIGHT);
}

/** A star field with a few twinkling stars, and a meteor now and then. */
export function meteorShowerScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const scatter = createScatter(rng);
  const createStar = (_: unknown, index: number): Star => {
    const { x, y } = scatter(index, 1, 1);
    return {
      // The even spread of the scatter would look like a grid in a still sky.
      x: (x + rng() * 0.12) % 1,
      y: (y + rng() * 0.12) % 1,
      radius: 0.3 + rng() ** 4 * 0.9,
      tint: TINTS[Math.floor(rng() * TINTS.length)],
      phase: rng() * Math.PI * 2,
      speed: 0.02 + rng() * 0.04,
    };
  };
  const stillStars = Array.from({ length: STILL_STARS }, createStar);
  const liveStars = Array.from({ length: LIVE_STARS }, createStar);

  const sprites = createSprites(stage, (resolution) => ({
    meteors: TAILS.map((color) =>
      bakeSprite(TAIL_LENGTH, METEOR_HEIGHT, resolution, (sprite) => paintMeteor(sprite, color, resolution)),
    ),
    star: bakeLight([255, 255, 255], [170, 190, 255], LIVE_STAR_RADIUS, resolution),
  }));

  const bakeSky = () => {
    const { width, height, resolution } = stage;
    const canvas = bakeSprite(width, height, resolution, (sky) => {
      for (const star of stillStars) {
        sky.fillStyle = rgba(star.tint, 0.35 + star.radius * 0.5);
        sky.beginPath();
        sky.arc((star.x - 0.5) * width, (star.y - 0.5) * height, star.radius, 0, Math.PI * 2);
        sky.fill();
      }
    });
    return { canvas, width, height };
  };
  let sky = bakeSky();

  const rest = () => -(50 + rng() * 260);
  const meteors: Meteor[] = [];
  const createMeteor = (): Meteor => ({ x: 0, y: 0, speed: 0, angle: 0, scale: 1, kind: 0, age: rest() * rng(), life: 1 });
  const launch = (m: Meteor) => {
    const isFireball = rng() * FIREBALL_ODDS < 1;
    m.scale = isFireball ? 1.9 : 0.55 + rng() * 0.6;
    m.speed = isFireball ? 7 : 8 + rng() * 7;
    m.life = isFireball ? 85 : 34 + rng() * 30;
    m.angle = 0.62 + rng() * 0.14;
    m.kind = Math.floor(rng() * TAILS.length);
    m.x = (rng() * 1.05 - 0.2) * stage.width;
    m.y = (rng() * 0.55 - 0.08) * stage.height;
  };

  return (k) => {
    if (sky.width !== stage.width || sky.height !== stage.height) sky = bakeSky();
    const baked = sprites();
    if (sky.canvas) ctx.drawImage(sky.canvas, 0, 0, stage.width, stage.height);

    ctx.globalCompositeOperation = 'lighter';
    for (const star of liveStars) {
      star.phase += star.speed * k;
      if (!baked.star) continue;
      const light = 0.5 + Math.sin(star.phase) * 0.5;
      const half = LIVE_STAR_RADIUS * (0.55 + star.radius * 0.5 + light * 0.2);
      ctx.globalAlpha = lit(0.2 + light * 0.8, stage.pulse, 0.4);
      ctx.drawImage(baked.star, star.x * stage.width - half, star.y * stage.height - half, half * 2, half * 2);
    }

    const count = growPool(meteors, countFor(stage, 6), createMeteor);
    for (let i = 0; i < count; i += 1) {
      const m = meteors[i];
      const waited = m.age < 0;
      m.age += k;
      if (m.age < 0) continue;
      if (waited) launch(m);
      if (m.age >= m.life) {
        m.age = rest();
        continue;
      }
      const cos = Math.cos(m.angle);
      const sin = Math.sin(m.angle);
      m.x += cos * m.speed * k;
      m.y += sin * m.speed * k;
      const sprite = baked.meteors[m.kind];
      if (!sprite) continue;
      // It flares up quickly, burns, and goes out in mid-air. The tail grows behind it.
      const part = m.age / m.life;
      ctx.globalAlpha = Math.min(1, part / 0.15, (1 - part) / 0.4);
      const scale = m.scale * stage.resolution;
      const length = scale * Math.min(1, 0.3 + part * 2.5);
      ctx.setTransform(cos * length, sin * length, -sin * scale, cos * scale, m.x * stage.resolution, m.y * stage.resolution);
      ctx.drawImage(sprite, -TAIL_LENGTH + METEOR_HEIGHT / 2, -METEOR_HEIGHT / 2, TAIL_LENGTH, METEOR_HEIGHT);
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(stage.resolution, 0, 0, stage.resolution, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  };
}
