/** Artwork that is drawn once and then only copied with `drawImage`. */
import { createLayer, rgba, type Rgb } from '../canvasArt';
import type { AmbienceStage } from './stage';

/** One direction of `blurPixels`; `step` is the distance between neighbours, `length` the pixels in a line. */
function blurLines(source: Float32Array, weights: number[], step: number, length: number): Float32Array {
  const result = new Float32Array(source.length);
  const reach = (weights.length - 1) / 2;
  for (let pixel = 0; pixel < source.length / 4; pixel += 1) {
    const position = Math.floor(pixel / step) % length;
    const from = Math.max(-reach, -position);
    const to = Math.min(reach, length - 1 - position);
    for (let offset = from; offset <= to; offset += 1) {
      const weight = weights[offset + reach];
      const neighbour = (pixel + offset * step) * 4;
      for (let channel = 0; channel < 4; channel += 1) result[pixel * 4 + channel] += source[neighbour + channel] * weight;
    }
  }
  return result;
}

/**
 * Gaussian blur of RGBA pixels, in place. Not done with faint copies on a canvas: that rounds after
 * every copy and leaves a visible box around the sprite.
 */
export function blurPixels(data: Uint8ClampedArray, width: number, height: number, sigma: number): void {
  const reach = Math.ceil(sigma * 3);
  const raw = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma ** 2)));
  const total = raw.reduce((sum, weight) => sum + weight, 0);
  const weights = raw.map((weight) => weight / total);

  // Colours count as much as they are opaque, so that empty pixels do not darken the edge.
  const premultiplied = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    for (let channel = 0; channel < 3; channel += 1) premultiplied[i + channel] = data[i + channel] * data[i + 3];
    premultiplied[i + 3] = data[i + 3];
  }
  const blurred = blurLines(blurLines(premultiplied, weights, 1, width), weights, width, height);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = blurred[i + 3];
    for (let channel = 0; channel < 3; channel += 1) data[i + channel] = alpha > 0 ? blurred[i + channel] / alpha : 0;
    data[i + 3] = alpha;
  }
}

/** A blur of this many pixels leaves no detail that a sharper sprite could show. */
const SOFT_SIGMA = 2;

/**
 * Draws a sprite of `width` × `height` units at `resolution` canvas pixels per unit. `draw` works in
 * units with the origin in the middle, and gets the resolution for sizes that ignore the scale
 * (`shadowBlur`). It is lower for a soft sprite, because blurring many pixels takes long. `blur` is the
 * soft focus in units; leave this much empty room around the artwork. Bake at the size the sprite is
 * shown: one that is shrunk a lot shimmers.
 */
export function bakeSprite(
  width: number,
  height: number,
  resolution: number,
  draw: (ctx: CanvasRenderingContext2D, resolution: number) => void,
  blur = 0,
): HTMLCanvasElement {
  const baked = blur > 0 ? Math.min(resolution, SOFT_SIGMA / blur) : resolution;
  const ctx = createLayer(Math.ceil(width * baked), Math.ceil(height * baked));
  const { canvas } = ctx;
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, canvas.width / 2, canvas.height / 2);
  draw(ctx, baked);

  const sigma = blur * baked;
  // Less than half a pixel cannot be seen.
  if (sigma >= 0.5) {
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    blurPixels(image.data, canvas.width, canvas.height, sigma);
    ctx.putImageData(image, 0, 0);
  }
  return canvas;
}

/**
 * The sprites of a scene. Baked again when the canvas resolution changed enough to see, so that
 * dragging a window edge does not bake on every step.
 */
export function createSprites<T>(stage: Pick<AmbienceStage, 'resolution'>, bake: (resolution: number) => T): () => T {
  let bakedAt = stage.resolution;
  let sprites = bake(bakedAt);
  return () => {
    const ratio = stage.resolution / bakedAt;
    if (ratio > 1.25 || ratio < 0.8) {
      bakedAt = stage.resolution;
      sprites = bake(bakedAt);
    }
    return sprites;
  };
}

/** A gradient that is strongest at its start and fades out without a visible edge. */
export function withFade(gradient: CanvasGradient, color: Rgb, strength: number): CanvasGradient {
  const steps = 10;
  for (let i = 0; i <= steps; i += 1) {
    // The colour stays the same down to alpha 0: fading to transparent black leaves a grey ring.
    gradient.addColorStop(i / steps, rgba(color, (strength * (1 - i / steps) ** 2).toFixed(4)));
  }
  return gradient;
}

/** A light with a wide coloured glow and a small bright core, `radius` units to the edge of the glow. */
export function bakeLight(core: Rgb, glow: Rgb, radius: number, resolution: number): HTMLCanvasElement {
  return bakeSprite(radius * 2, radius * 2, resolution, (ctx) => {
    for (const [color, reach, strength] of [[glow, radius, 0.75], [core, radius * 0.4, 1], [core, radius * 0.24, 1]] as const) {
      ctx.fillStyle = withFade(ctx.createRadialGradient(0, 0, 0, 0, 0, reach), color, strength);
      ctx.fillRect(-reach, -reach, reach * 2, reach * 2);
    }
  });
}
