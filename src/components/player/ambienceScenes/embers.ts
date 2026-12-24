import { createField } from './field';
import { DEPTH_LAYERS, windAt, type DepthLayer } from './motion';
import { lit } from './pulse';
import { bakeLight, bakeSprite, createSprites, type Rgb } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

interface Ember {
  x: number;
  y: number;
  rise: number;
  sway: number;
  swaySpeed: number;
  age: number;
  life: number;
  flicker: number;
  flickerSpeed: number;
  scale: number;
}

/** Core and glow of an ember while it cools down. */
const HEAT: ReadonlyArray<readonly [core: Rgb, glow: Rgb]> = [
  [[255, 250, 225], [255, 190, 80]],
  [[255, 236, 170], [255, 150, 45]],
  [[255, 205, 120], [250, 110, 30]],
  [[255, 160, 80], [230, 70, 25]],
  [[240, 105, 55], [190, 40, 25]],
  [[190, 60, 40], [130, 22, 22]],
];
const GLOW_RADIUS = 13;
const START_BELOW = 20;
const FIRE_HEIGHT = 120;
/** An ember loses this part of its rising speed over its life. */
const SLOWDOWN = 0.45;
/** A beat lights the embers again that are past this part of their life, and so almost out. */
const SPENT = 0.88;

/** Sparks that rise from a fire below the window and cool down on the way. */
export function embersScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const sprites = createSprites(stage, (resolution) => ({
    embers: DEPTH_LAYERS.map(({ size }) =>
      HEAT.map(([core, glow]) => bakeLight(core, glow, GLOW_RADIUS * size, resolution)),
    ),
    // One narrow strip, stretched over the whole width.
    fire: bakeSprite(4, FIRE_HEIGHT, resolution, (sprite) => {
      const gradient = sprite.createLinearGradient(0, FIRE_HEIGHT / 2, 0, -FIRE_HEIGHT / 2);
      for (let i = 0; i <= 8; i += 1) gradient.addColorStop(i / 8, `rgba(255, 96, 28, ${(0.26 * (1 - i / 8) ** 2).toFixed(4)})`);
      sprite.fillStyle = gradient;
      sprite.fillRect(-2, -FIRE_HEIGHT / 2, 4, FIRE_HEIGHT);
    }),
  }));

  const ignite = (e: Ember, layer: DepthLayer) => {
    e.rise = (0.8 + rng() * 1.2) * layer.speed;
    // Most go out before they reach the top.
    e.life = (stage.height * (0.45 + rng() * 0.8)) / e.rise;
    e.age = 0;
    e.x = rng() * stage.width;
    e.y = stage.height + START_BELOW;
  };
  const eachEmber = createField<Ember>(stage, 64, (layer, x) => {
    const ember: Ember = {
      x: 0,
      y: 0,
      rise: 0,
      sway: rng() * Math.PI * 2,
      swaySpeed: 0.02 + rng() * 0.035,
      age: 0,
      life: 0,
      flicker: rng() * Math.PI * 2,
      flickerSpeed: 0.12 + rng() * 0.2,
      scale: 0.7 + rng() * 0.5,
    };
    ignite(ember, layer);
    // The first ones are already on their way.
    const part = rng();
    ember.x = x;
    ember.age = part * ember.life;
    ember.y -= ember.rise * ember.age * (1 - (SLOWDOWN * part) / 2);
    return ember;
  });
  let tick = 0;

  return (k) => {
    tick += k;
    const baked = sprites();
    ctx.globalCompositeOperation = 'lighter';
    if (baked.fire) {
      ctx.globalAlpha = lit(0.85 + Math.sin(tick * 0.045) * 0.08 + Math.sin(tick * 0.117) * 0.07, stage.pulse, 0.15);
      ctx.drawImage(baked.fire, 0, stage.height - FIRE_HEIGHT, stage.width, FIRE_HEIGHT);
    }

    eachEmber((e, layer, depth) => {
      e.age += k;
      if (e.age >= e.life || (stage.pulse.isHit && e.age > e.life * SPENT)) ignite(e, layer);
      const part = e.age / e.life;
      e.sway += e.swaySpeed * k;
      e.flicker += e.flickerSpeed * k;
      const speedX = (windAt(tick, e.y) * 0.5 + Math.sin(e.sway) * 0.55) * layer.speed;
      const speedY = -e.rise * (1 - SLOWDOWN * part);
      e.x += speedX * k;
      e.y += speedY * k;

      const sprite = baked.embers[depth][Math.min(HEAT.length - 1, Math.floor(part * HEAT.length))];
      if (!sprite) return;
      ctx.globalAlpha = (1 - part ** 3) * lit(layer.alpha * (0.78 + Math.sin(e.flicker) * 0.22), stage.pulse, 0.25);
      // The sprite's vertical axis follows the flight, and a faster ember is longer.
      const speed = Math.hypot(speedX, speedY);
      const across = (e.scale * stage.resolution) / speed;
      const along = across * (1 + speed * 0.35);
      ctx.setTransform(-speedY * across, speedX * across, speedX * along, speedY * along, e.x * stage.resolution, e.y * stage.resolution);
      const half = GLOW_RADIUS * layer.size;
      ctx.drawImage(sprite, -half, -half, half * 2, half * 2);
    });
    ctx.globalAlpha = 1;
    ctx.setTransform(stage.resolution, 0, 0, stage.resolution, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  };
}
