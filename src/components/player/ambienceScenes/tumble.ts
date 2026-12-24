import { createField } from './field';
import { DEPTH_LAYERS, windAt, wrap, type DepthLayer } from './motion';
import { bakeSprite, createSprites } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

/** Something flat that tumbles down: a petal, a leaf. */
export interface TumbleKind {
  /** Particles at 1080p. */
  count: number;
  /** Size of the artwork square in units, in the middle depth layer. */
  size: number;
  /** Slowest and fastest fall in units per frame. */
  fall: readonly [slow: number, fast: number];
  /** How strongly the wind moves it. */
  wind: number;
  /** Sideways swing in units per frame, and how far it tilts with it in radians. */
  sway: number;
  tilt: number;
  /** Highest turning and flipping speed in radians per frame. */
  spin: number;
  flip: number;
  /** Paints artwork `variant`, `size` units large and centred on the origin; `back` is its shaded side. */
  paint: (ctx: CanvasRenderingContext2D, variant: number, size: number, back: boolean) => void;
  /** Share of each variant; they add up to 1. */
  variants: readonly number[];
}

interface Tumbler {
  x: number;
  y: number;
  scale: number;
  fall: number;
  sway: number;
  swaySpeed: number;
  angle: number;
  spin: number;
  flip: number;
  flipSpeed: number;
  variant: number;
}

/** Seen exactly from the side it would vanish for a frame. */
const THINNEST = 0.12;

/** A scene of falling, flipping things that share one wind. */
export function tumbleScene(stage: AmbienceStage, kind: TumbleKind): AmbienceScene {
  const { ctx, rng } = stage;
  const sizeOf = (layer: DepthLayer) => kind.size * layer.size;
  /** Half the sprite, with the room its soft focus needs. */
  const halfOf = (layer: DepthLayer) => sizeOf(layer) / 2 + 1 + layer.blur * 3;

  const sprites = createSprites(stage, (resolution) =>
    DEPTH_LAYERS.map((layer) => {
      const bake = (variant: number, back: boolean) =>
        bakeSprite(
          halfOf(layer) * 2,
          halfOf(layer) * 2,
          resolution,
          (sprite) => kind.paint(sprite, variant, sizeOf(layer), back),
          { blur: layer.blur },
        );
      return kind.variants.map((_, variant) => ({ front: bake(variant, false), back: bake(variant, true) }));
    }),
  );

  const pickVariant = () => {
    let rest = rng();
    const variant = kind.variants.findIndex((share) => (rest -= share) < 0);
    return Math.max(0, variant);
  };
  const eachTumbler = createField<Tumbler>(stage, kind.count, (layer, x, y) => ({
    x,
    y,
    scale: 0.85 + rng() * 0.25,
    fall: (kind.fall[0] + rng() * (kind.fall[1] - kind.fall[0])) * layer.speed,
    sway: rng() * Math.PI * 2,
    swaySpeed: 0.018 + rng() * 0.022,
    angle: rng() * Math.PI * 2,
    spin: (rng() * 2 - 1) * kind.spin,
    flip: rng() * Math.PI * 2,
    flipSpeed: (0.4 + rng() * 0.6) * kind.flip,
    variant: pickVariant(),
  }));
  let tick = 0;

  return (k) => {
    tick += k;
    const baked = sprites();
    eachTumbler((p, layer, depth) => {
      p.sway += p.swaySpeed * k;
      p.angle += p.spin * k;
      p.flip += p.flipSpeed * k;
      const swing = Math.sin(p.sway);
      const wind = windAt(tick, p.y) * kind.wind;
      p.x += (wind + swing * kind.sway) * layer.speed * k;
      // It sinks fastest in the middle of a swing and hangs at both ends.
      p.y += p.fall * (1.2 - 0.45 * swing * swing) * k;

      const half = halfOf(layer);
      p.x = wrap(p.x, stage.width, half);
      if (p.y > stage.height + half) {
        p.y = wrap(p.y, stage.height, half);
        p.x = rng() * stage.width;
      }

      const facing = Math.cos(p.flip);
      const { front, back } = baked[depth][p.variant];
      const sprite = facing < 0 ? back : front;
      if (!sprite) return;
      const angle = p.angle + swing * kind.tilt;
      const scale = p.scale * stage.resolution;
      const squash = (facing < 0 ? -1 : 1) * Math.max(THINNEST, Math.abs(facing)) * scale;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      ctx.globalAlpha = layer.alpha;
      ctx.setTransform(cos * scale, sin * scale, -sin * squash, cos * squash, p.x * stage.resolution, p.y * stage.resolution);
      ctx.drawImage(sprite, -half, -half, half * 2, half * 2);
    });
    ctx.globalAlpha = 1;
    ctx.setTransform(stage.resolution, 0, 0, stage.resolution, 0, 0);
  };
}
