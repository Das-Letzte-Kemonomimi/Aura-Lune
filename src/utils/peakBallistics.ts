/** Winamp-style bar and peak ballistics: snappy attack, linear release, peak dots that hold then fall. */
import type { BandBuffer } from './spectrumResample';

/** How long a peak dot stays put after it was pushed up (s). */
export const PEAK_HOLD_SEC = 0.3;
/** Peak fall acceleration (bar heights per s²). */
export const PEAK_GRAVITY = 2.4;
/** Attack time constant of a bar (s): almost instant, like the classic analyzer. */
export const ATTACK_TAU = 0.015;
/** Linear bar release (bar heights per s). */
export const RELEASE_PER_SEC = 1.8;
/** Below this a peak counts as settled. */
const SETTLED_EPSILON = 0.001;

/**
 * Advances `count` gravity peaks by `dt` seconds. A level at or above its peak lifts it (velocity 0,
 * hold reset); after the hold the peak falls with constant acceleration and never sinks below the
 * level. `holdSec` overrides the hold time (level meters hold longer). Returns `true` while any
 * peak is above zero.
 */
export function updateGravityPeaks(
  levels: ArrayLike<number>,
  peaks: BandBuffer,
  velocity: BandBuffer,
  holdLeft: BandBuffer,
  count: number,
  dt: number,
  holdSec = PEAK_HOLD_SEC,
): boolean {
  let moving = false;
  for (let i = 0; i < count; i++) {
    const level = levels[i];
    if (level >= peaks[i]) {
      peaks[i] = level;
      velocity[i] = 0;
      holdLeft[i] = holdSec;
    } else if (holdLeft[i] > 0) {
      holdLeft[i] = Math.max(0, holdLeft[i] - dt);
    } else {
      velocity[i] += PEAK_GRAVITY * dt;
      const next = peaks[i] - velocity[i] * dt;
      if (next <= level) {
        peaks[i] = level;
        velocity[i] = 0;
      } else {
        peaks[i] = next;
      }
    }
    if (peaks[i] > SETTLED_EPSILON) moving = true;
  }
  return moving;
}

/** One bar step: exponential attack towards a higher target, linear release towards a lower one. */
export function attackRelease(current: number, target: number, dt: number): number {
  if (target > current) return current + (target - current) * (1 - Math.exp(-dt / ATTACK_TAU));
  return Math.max(target, current - RELEASE_PER_SEC * dt);
}
