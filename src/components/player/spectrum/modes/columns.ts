/** Shared column model of the bar-family modes: width-derived column count and Winamp ballistics. */
import { attackRelease, updateGravityPeaks } from '../../../../utils/peakBallistics';
import { resampleBands } from '../../../../utils/spectrumResample';
import type { ColumnState, VisualizerRuntime } from '../runtime';

/** Below this a column counts as settled. */
const SETTLED_EPSILON = 0.001;

/** Number of columns for `width` CSS px at roughly `targetPx` per column, clamped to `min..max`. */
export function columnsFor(width: number, targetPx: number, min: number, max: number): number {
  const n = Math.floor(width / Math.max(1, targetPx));
  return Math.max(min, Math.min(max, n));
}

/**
 * Resamples `count` bands into `n` columns of the runtime slot `slot` and advances their ballistics
 * by `dt`: fast attack and linear release for the bars, gravity peaks above them (`holdSec` overrides
 * the peak hold). Returns the column state; its `moving` says whether anything still moves.
 */
export function stepColumns(
  rt: VisualizerRuntime,
  slot: string,
  bands: ArrayLike<number>,
  count: number,
  n: number,
  dt: number,
  holdSec?: number,
): ColumnState {
  const cols = rt.columns(slot, n);
  const target = cols.target;
  resampleBands(bands, count, n, target);
  let moving = false;
  for (let i = 0; i < n; i++) {
    const level = attackRelease(cols.levels[i], target[i], dt);
    cols.levels[i] = level;
    if (level > SETTLED_EPSILON) moving = true;
  }
  if (updateGravityPeaks(cols.levels, cols.peaks, cols.velocity, cols.hold, n, dt, holdSec)) moving = true;
  cols.moving = moving;
  return cols;
}
