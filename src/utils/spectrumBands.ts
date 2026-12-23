/** Spectrum band processing for the visualisations: L+R folding, boost, FPS-independent smoothing, peaks. */
import { fallPerSec, smoothTo } from './smoothing';

/**
 * Bands per channel from the backend: the spectrum arrives at 20 Hz as `2 * BAND_COUNT` values
 * (32 L, then 32 R).
 */
export const BAND_COUNT = 32;

/** Range of the backend levels: 0 = `-LEVEL_RANGE_DB` dBFS, 1 = 0 dBFS (`SPECTRUM_FLOOR_DB` in `audio-engine`). */
export const LEVEL_RANGE_DB = 75;
/** Band levels (dBFS) drawn as an empty and as a full bar. */
export const DISPLAY_FLOOR_DB = -65;
export const DISPLAY_CEILING_DB = -5;

/** Time constants (s) of a band: quick to rise, slow to fall. */
export const BAND_ATTACK_TAU = 0.015;
export const BAND_RELEASE_TAU = 0.15;
/** Peak cap decay: formerly 0.016 per 60 Hz frame. */
export const PEAK_FALL_PER_SEC = fallPerSec(0.016);
/** Below this value a band/peak counts as faded out. */
const SETTLED_EPSILON = 0.001;

/** Level of the mean power of two channels: one silent channel costs 3 dB, not half of the scale. */
export function meanPowerLevel(a: number, b: number): number {
  const high = Math.max(a, b);
  const gapDb = (high - Math.min(a, b)) * LEVEL_RANGE_DB;
  return Math.max(0, high + (10 * Math.log10((1 + Math.pow(10, -gapDb / 10)) / 2)) / LEVEL_RANGE_DB);
}

/**
 * Folds the bands into `out` (without allocating) and returns their count:
 * `2 * BAND_COUNT`+ values → stereo, mean power per band (L+R); fewer → unchanged (mono);
 * no data → `BAND_COUNT` zeros.
 */
export function foldBands(spectrum: readonly number[] | undefined, out: number[]): number {
  if (spectrum && spectrum.length >= 2 * BAND_COUNT) {
    const half = Math.floor(spectrum.length / 2);
    for (let i = 0; i < half; i++) out[i] = meanPowerLevel(spectrum[i], spectrum[i + half]);
    return half;
  }
  if (spectrum && spectrum.length > 0) {
    for (let i = 0; i < spectrum.length; i++) out[i] = spectrum[i];
    return spectrum.length;
  }
  for (let i = 0; i < BAND_COUNT; i++) out[i] = 0;
  return BAND_COUNT;
}

/**
 * Splits the spectrum into per-channel bands in `outL` / `outR` (without allocating) and returns
 * the per-channel count: stereo (`2 * BAND_COUNT`+ values) → the two halves; mono or short → the
 * same values in both; no data → `BAND_COUNT` zeros in both.
 */
export function splitStereo(spectrum: readonly number[] | undefined, outL: number[], outR: number[]): number {
  if (spectrum && spectrum.length >= 2 * BAND_COUNT) {
    const half = Math.floor(spectrum.length / 2);
    for (let i = 0; i < half; i++) {
      outL[i] = spectrum[i];
      outR[i] = spectrum[i + half];
    }
    return half;
  }
  if (spectrum && spectrum.length > 0) {
    for (let i = 0; i < spectrum.length; i++) {
      outL[i] = spectrum[i];
      outR[i] = spectrum[i];
    }
    return spectrum.length;
  }
  for (let i = 0; i < BAND_COUNT; i++) {
    outL[i] = 0;
    outR[i] = 0;
  }
  return BAND_COUNT;
}

/** Bar height (0..1) of a backend level: linear in dB from `DISPLAY_FLOOR_DB` to `DISPLAY_CEILING_DB`. */
export function bandHeight(level: number): number {
  const db = (level - 1) * LEVEL_RANGE_DB;
  return Math.min(1, Math.max(0, (db - DISPLAY_FLOOR_DB) / (DISPLAY_CEILING_DB - DISPLAY_FLOOR_DB)));
}

export interface BandState {
  smoothed: number[];
  peaks: number[];
}

/**
 * Updates the smoothed values and peaks by `dt` seconds. Returns `true` while anything changes
 * (the loop can sleep when it returns `false`).
 */
export function updateBands(state: BandState, bands: readonly number[], count: number, isPlaying: boolean, dt: number): boolean {
  while (state.peaks.length < count) state.peaks.push(0);
  while (state.smoothed.length < count) state.smoothed.push(0);

  let moving = false;
  for (let i = 0; i < count; i++) {
    const target = isPlaying ? bandHeight(bands[i]) : 0.0;
    const tau = target > state.smoothed[i] ? BAND_ATTACK_TAU : BAND_RELEASE_TAU;
    const smoothed = smoothTo(state.smoothed[i], target, dt, tau);
    state.smoothed[i] = smoothed;

    if (smoothed > state.peaks[i]) {
      state.peaks[i] = smoothed;
    } else {
      state.peaks[i] = Math.max(0, state.peaks[i] - PEAK_FALL_PER_SEC * dt);
    }

    if (smoothed > SETTLED_EPSILON || state.peaks[i] > SETTLED_EPSILON) moving = true;
    else if (!isPlaying) {
      state.smoothed[i] = 0;
      state.peaks[i] = 0;
    }
  }
  return moving;
}
