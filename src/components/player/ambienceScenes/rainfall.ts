import { createField } from './field';
import { lit } from './pulse';
import type { AmbienceScene, AmbienceStage } from './stage';

/** Rain of one kind: how it looks and how it falls. */
export interface RainKind {
  /** Drops at 1080p. */
  count: number;
  /** Slowest and fastest fall in units per frame. */
  fall: readonly [slow: number, fast: number];
  /** Sideways way per unit of fall. All drops fall in one direction, as in a steady wind. */
  slant: number;
  /** Size of a streak sprite; its bright end is at the bottom. */
  streakWidth: number;
  /** Length of a streak relative to the way the drop falls between two pictures. */
  stretch: number;
  /** Width and height of a splash sprite, how long it spreads in frames, and how strong it is. */
  splashWidth: number;
  splashHeight: number;
  splashFrames: number;
  splashAlpha: number;
  /** Height of the ground where the drops land, in units. */
  groundDepth: number;
  colors: number;
  blend: GlobalCompositeOperation;
  /** How much brighter a beat makes the drops, 0 to 1. */
  beatGlow: number;
}

export interface RainSprites {
  /** Per depth layer, then per colour. */
  streaks: ReadonlyArray<ReadonlyArray<HTMLCanvasElement | null>>;
  /** Per colour. */
  splashes: ReadonlyArray<HTMLCanvasElement | null>;
}

interface Drop {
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
  /** Frames since the hit; `splashFrames` = over. */
  age: number;
  color: number;
  size: number;
}

/** Frames (60 Hz) between two drawn pictures: a streak covers the way a drop falls in that time. */
const FRAMES_PER_PICTURE = 2;
const MAX_SPLASHES = 28;

/** Drops in three depths that splash on the ground at the bottom of the window. */
export function rainfallScene(stage: AmbienceStage, kind: RainKind, sprites: () => RainSprites): AmbienceScene {
  const { ctx, rng } = stage;
  const { slant, streakWidth, splashWidth, splashHeight, splashFrames } = kind;
  const eachDrop = createField<Drop>(stage, kind.count, (layer, x, y) => ({
    x,
    y,
    speed: (kind.fall[0] + rng() * (kind.fall[1] - kind.fall[0])) * layer.speed,
    color: Math.floor(rng() * kind.colors),
    // Distant drops land higher up in the picture.
    ground: (1.6 - layer.size) * kind.groundDepth + rng() * 14,
  }));
  const splashes: Splash[] = Array.from({ length: MAX_SPLASHES }, () => ({ x: 0, y: 0, age: splashFrames, color: 0, size: 1 }));
  let nextSplash = 0;

  return (k) => {
    const baked = sprites();
    ctx.globalCompositeOperation = kind.blend;
    const { resolution } = stage;
    eachDrop((d, layer, depth) => {
      d.y += d.speed * k;
      d.x -= d.speed * slant * k;
      const ground = stage.height - d.ground;
      if (d.y >= ground) {
        const splash = splashes[nextSplash];
        nextSplash = (nextSplash + 1) % MAX_SPLASHES;
        splash.x = d.x + (d.y - ground) * slant;
        splash.y = ground;
        splash.age = 0;
        splash.color = d.color;
        splash.size = 0.5 + layer.size * 0.35;
        d.y = -rng() * 80;
        d.x = rng() * (stage.width + stage.height * slant);
        return;
      }
      const sprite = baked.streaks[depth][d.color];
      if (!sprite) return;
      const length = d.speed * FRAMES_PER_PICTURE * kind.stretch;
      ctx.globalAlpha = lit(layer.alpha, stage.pulse, kind.beatGlow);
      // A sheared copy leans the streak without turning it; the head is at the drop.
      ctx.setTransform(resolution, 0, -slant * resolution, resolution, d.x * resolution, d.y * resolution);
      ctx.drawImage(sprite, -streakWidth / 2, -length, streakWidth, length);
    });
    ctx.setTransform(resolution, 0, 0, resolution, 0, 0);

    for (const splash of splashes) {
      if (splash.age >= splashFrames) continue;
      const part = splash.age / splashFrames;
      splash.age += k;
      const sprite = baked.splashes[splash.color];
      if (!sprite) continue;
      const grow = splash.size * (0.25 + 0.75 * Math.sqrt(part));
      ctx.globalAlpha = (1 - part) * kind.splashAlpha;
      ctx.drawImage(sprite, splash.x - (splashWidth / 2) * grow, splash.y - (splashHeight / 2) * grow, splashWidth * grow, splashHeight * grow);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  };
}
