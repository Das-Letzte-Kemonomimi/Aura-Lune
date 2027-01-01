/** Column model of the bar-family modes: width-derived column count and Winamp ballistics. */
import { PEAK_HOLD_SEC, attackRelease, updateGravityPeaks } from '../../../../utils/peakBallistics';
import { resampleBands } from '../../../../utils/spectrumResample';

/** Number of columns for `width` CSS px at roughly `targetPx` per column, clamped to `min..max`. */
export function columnsFor(width: number, targetPx: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(width / targetPx)));
}

/** Bar levels with fast attack and linear release, and gravity peaks above them that hold for `holdSec`. */
export class Columns {
  readonly levels: Float32Array;
  readonly peaks: Float32Array;
  /** Whether a bar or peak still moved in the last step. */
  moving = false;
  private readonly target: Float32Array;
  private readonly velocity: Float32Array;
  private readonly holdLeft: Float32Array;
  private readonly holdSec: number;

  constructor(count: number, holdSec = PEAK_HOLD_SEC) {
    this.levels = new Float32Array(count);
    this.peaks = new Float32Array(count);
    this.target = new Float32Array(count);
    this.velocity = new Float32Array(count);
    this.holdLeft = new Float32Array(count);
    this.holdSec = holdSec;
  }

  /** Spreads `bands` over the columns and moves the bars and peaks towards them by `dt`. */
  follow(bands: ArrayLike<number>, dt: number): void {
    const { levels, target } = this;
    resampleBands(bands, bands.length, target.length, target);
    for (let i = 0; i < levels.length; i++) levels[i] = attackRelease(levels[i], target[i], dt);
    this.movePeaks(dt);
  }

  /** Moves only the peaks, for meters that set `levels` themselves. */
  movePeaks(dt: number): void {
    const { levels, peaks, velocity, holdLeft, holdSec } = this;
    // A peak is never below its bar, so settled peaks mean settled bars
    this.moving = updateGravityPeaks(levels, peaks, velocity, holdLeft, levels.length, dt, holdSec);
  }
}
