/** Shared motion for the particle scenes. Times are 60 Hz frames, distances are logical units. */

/** One distance from the viewer. Every value but `share` and `blur` multiplies the scene's own value. */
export interface DepthLayer {
  /** Part of the particles that belongs to this layer. */
  share: number;
  size: number;
  speed: number;
  alpha: number;
  /** Softness of the sprite in units, for `bakeSprite`. */
  blur: number;
}

export const FAR: DepthLayer = { share: 0.5, size: 0.55, speed: 0.6, alpha: 0.55, blur: 0.4 };
export const MID: DepthLayer = { share: 0.38, size: 1, speed: 1, alpha: 0.9, blur: 0 };
export const NEAR: DepthLayer = { share: 0.12, size: 1.9, speed: 1.55, alpha: 0.6, blur: 2.2 };

/** Back to front, the order to draw them in. */
export const DEPTH_LAYERS: readonly DepthLayer[] = [FAR, MID, NEAR];

/** How many of `count` particles belong to `layer`. The three layers always add up to `count`. */
export function layerCount(count: number, layer: DepthLayer): number {
  const far = Math.round(count * FAR.share);
  if (layer === FAR) return far;
  const near = Math.round(count * NEAR.share);
  return layer === NEAR ? near : count - far - near;
}

const GUST_THRESHOLD = 0.6;
const GUST_STRENGTH = 1.4;
/** A gust reaches the bottom of a 1080p window about 1.5 seconds after the top. */
const GUST_DELAY_PER_UNIT = 0.17;

/**
 * Sideways wind at height `y`, in units per frame: a slow breeze to both sides (up to ±0.75), and now
 * and then a gust to the right.
 */
export function windAt(t: number, y: number): number {
  const local = t - y * GUST_DELAY_PER_UNIT;
  const breeze = Math.sin(local * 0.008) * 0.5 + Math.sin(local * 0.0031 + 1.7) * 0.25;
  // Two slow waves that seldom peak together, so gusts come at uneven times.
  const swell = Math.sin(local * 0.0113) * Math.sin(local * 0.0047 + 0.6);
  const gust = Math.max(0, (swell - GUST_THRESHOLD) / (1 - GUST_THRESHOLD));
  // Smoothstep: a gust starts and ends without a jerk.
  return breeze + gust * gust * (3 - 2 * gust) * GUST_STRENGTH;
}

/**
 * Brings a coordinate that left the window back in at the other side; `margin` hides the jump. Keeps
 * the distance past the edge, so a window that got much smaller does not stack its particles in a line.
 */
export function wrap(value: number, size: number, margin: number): number {
  const span = size + margin * 2;
  const offset = (value + margin) % span;
  return (offset < 0 ? offset + span : offset) - margin;
}

/** Steps of the R2 low-discrepancy sequence. */
const R2_X = 0.7548776662466927;
const R2_Y = 0.5698402909980532;

/**
 * Start positions spread evenly over the window. Unlike plain random numbers they leave no clumps or
 * holes, and the first n positions are even for every n, so a pool can grow at any time.
 */
export function createScatter(rng: () => number): (index: number, width: number, height: number) => { x: number; y: number } {
  const startX = rng();
  const startY = rng();
  return (index, width, height) => ({
    x: ((startX + index * R2_X) % 1) * width,
    y: ((startY + index * R2_Y) % 1) * height,
  });
}
