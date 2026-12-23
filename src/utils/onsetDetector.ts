/** Spectral-flux onset (beat) detection on the smoothed bands, for bursts in the scene visualizers. */

/** Flux must exceed the running mean by this factor to count as an onset. */
export const ONSET_THRESHOLD_RATIO = 1.6;
/** Small absolute floor so near-silence never triggers. */
export const ONSET_MIN_FLUX = 0.02;
/** Time constant of the running mean of the flux (s). */
export const ONSET_MEAN_TAU = 0.5;
/** No new onset this soon after the previous one (s). */
export const ONSET_REFRACTORY_SEC = 0.12;
/** A band rises relative to its level this long ago (s), as one beat is spread over several frames. */
export const ONSET_FOLLOW_TAU = 0.04;
const MAX_BANDS = 64;

export class OnsetDetector {
  private readonly followed = new Float32Array(MAX_BANDS);
  private primed = false;
  private mean = 0;
  private refractory = 0;

  /**
   * Feeds one frame and returns the burst strength `0..1` (0 = no onset). Uses the positive flux of
   * the low half of the bands (kick, bass, snare body) against an exponential running mean.
   */
  update(bands: ArrayLike<number>, count: number, dt: number): number {
    const n = Math.min(count, MAX_BANDS, bands.length);
    const low = Math.max(1, Math.ceil(n / 2));
    const follow = this.primed ? 1 - Math.exp(-Math.max(0, dt) / ONSET_FOLLOW_TAU) : 1;
    let flux = 0;
    for (let i = 0; i < n; i++) {
      const v = bands[i];
      if (i < low && this.primed) flux += Math.max(0, v - this.followed[i]);
      this.followed[i] += (v - this.followed[i]) * follow;
    }
    if (!this.primed) {
      this.primed = true;
      return 0;
    }
    flux /= low;

    const threshold = Math.max(ONSET_MIN_FLUX, this.mean * ONSET_THRESHOLD_RATIO);
    this.mean += (flux - this.mean) * (1 - Math.exp(-Math.max(0, dt) / ONSET_MEAN_TAU));

    if (this.refractory > 0) {
      this.refractory = Math.max(0, this.refractory - dt);
      return 0;
    }
    if (flux <= threshold) return 0;
    this.refractory = ONSET_REFRACTORY_SEC;
    return Math.min(1, (flux - threshold) / (threshold + 0.05) + 0.25);
  }

  reset(): void {
    this.followed.fill(0);
    this.primed = false;
    this.mean = 0;
    this.refractory = 0;
  }
}
