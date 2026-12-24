/** A frame that takes longer than this on the main thread is slow. */
const SLOW_DRAW_MS = 6;
/** Slow frames must last this long before the scene gets fewer particles. */
const PATIENCE_SEC = 2;
const STEP_DOWN = 0.7;
export const MIN_DENSITY_FACTOR = 0.4;
/** Weight of the newest frame, so that a single slow one (a sprite being baked) changes nothing. */
const SMOOTHING = 0.1;

/**
 * Safety net for weak machines: takes the draw time of each frame (`dt` = seconds since the previous
 * one) and returns the factor for the particle density. The factor only goes down, because raising it
 * again would make the count swing; a new scene starts at 1. It sees main-thread work only, not what
 * the GPU or the compositor does.
 */
export function createDrawBudget(): (drawMs: number, dt: number) => number {
  let average = 0;
  let slowFor = 0;
  let factor = 1;

  return (drawMs, dt) => {
    average += (drawMs - average) * SMOOTHING;
    slowFor = average > SLOW_DRAW_MS ? slowFor + dt : 0;
    if (slowFor >= PATIENCE_SEC) {
      factor = Math.max(MIN_DENSITY_FACTOR, factor * STEP_DOWN);
      slowFor = 0;
    }
    return factor;
  };
}
