/** Pure wave geometry functions (no canvas), testable without a browser. */
import type { SpectralBandTriple } from '../../types/analysis';
import { rgba } from './canvasArt';
import type { BandPalette } from './waveformColors';

/** Peak (0..100) of a silent stretch: the backend never sends less (`MIN_AMPLITUDE` in `audio-engine`). */
const SILENT_PEAK = 5;

const clampFinite = (value: number, max: number) => (Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0);

/** Returns peaks in the 0..100 range; no data stays empty, NaN/∞ → 0. */
export function sanitizePeaks(peaks: readonly number[] | null | undefined): number[] {
  return (peaks ?? []).map((peak) => clampFinite(peak, 100));
}

/** Clamps spectral `[low, mid, high]` triples to `0..1`, returning `[]` when no bands exist. */
export function sanitizeBands(bands: readonly SpectralBandTriple[] | null | undefined): SpectralBandTriple[] {
  return (bands ?? []).map(([low, mid, high]) => [clampFinite(low, 1), clampFinite(mid, 1), clampFinite(high, 1)]);
}

/** Drawn loudness (0..1) of a peak. Silence is 0, so quiet and silent parts look different. */
export function peakLevel(peak: number): number {
  return Math.min(1, Math.max(0, (peak - SILENT_PEAK) / (100 - SILENT_PEAK)));
}

/** Splits `values` into `target` runs of neighbours, or into one run per value when there are not more of them. */
function pool<T>(values: readonly T[], target: number): (readonly T[])[] {
  const count = Math.floor(target);
  if (count < 1 || count >= values.length) return values.map((value) => [value]);
  const startOf = (run: number) => Math.floor((run * values.length) / count);
  return Array.from({ length: count }, (_, run) => values.slice(startOf(run), startOf(run + 1)));
}

/** Reduces the number of peaks to `target` (max pooling) so the bars fit in the width. */
export function resamplePeaks(peaks: readonly number[], target: number): number[] {
  return pool(peaks, target).map((run) => Math.max(...run));
}

/** Reduces spectral `[low, mid, high]` triples to `target`: mostly the strongest of each run, and some of the average. */
export function resampleBands(bands: readonly SpectralBandTriple[], target: number): SpectralBandTriple[] {
  return pool(bands, target).map((run) => {
    const blend = (band: 0 | 1 | 2) => {
      const levels = run.map((triple) => triple[band]);
      const average = levels.reduce((sum, level) => sum + level, 0) / levels.length;
      return Math.max(...levels) * 0.65 + average * 0.35;
    };
    return [blend(0), blend(1), blend(2)];
  });
}

/** Mixes the palette by how strong bass, mids and treble are; the strongest one leads. */
export function spectralColor(band: SpectralBandTriple, palette: BandPalette, alpha = 1): string {
  // The levels are log-compressed and so close together: sharpen them, or every mix looks the same grey-violet.
  const [wl, wm, wh] = band.map((level) => level ** 3);
  const sum = wl + wm + wh;
  if (sum <= 1e-4) return rgba(palette.mid, alpha);
  const channel = (c: 0 | 1 | 2) => Math.round((wl * palette.low[c] + wm * palette.mid[c] + wh * palette.high[c]) / sum);
  return rgba([channel(0), channel(1), channel(2)], alpha);
}

/** How a bar is divided between bass, mids and treble; the parts add up to 1 (or to 0 in silence). */
export function bandShares([low, mid, high]: SpectralBandTriple): SpectralBandTriple {
  const sum = low + mid + high;
  return sum <= 1e-4 ? [0, 0, 0] : [low / sum, mid / sum, high / sum];
}

/**
 * Bar layout that fills exactly `width` (the first bar at 0, the last one ending at `width`),
 * so a bar's position matches the playback progress. When bars of width
 * `minBarWidth` do not fit, the number of bars is limited (instead of overflowing the canvas).
 */
export function computeBarLayout(width: number, availableBars: number, gap: number, minBarWidth: number) {
  const maxCount = Math.max(1, Math.floor((width + gap) / (minBarWidth + gap)));
  const count = Math.min(availableBars, maxCount);
  const barWidth = (width - (count - 1) * gap) / count;
  /** `step` is the distance between the starts of consecutive bars. */
  return { count, barWidth, step: barWidth + gap };
}

/** Duration of one loading pulse (ms). */
export const LOADING_PULSE_PERIOD_MS = 1400;
const LOADING_PULSE_MIN = 0.35;
const LOADING_PULSE_STILL = 0.7;

/**
 * Opacity (0.35..1) of the "analysing the track" placeholder at time `nowMs`: a slow, light blink.
 * With reduced motion it stays at one steady value, so nothing flashes.
 */
export function loadingPulseAlpha(nowMs: number, reducedMotion = false): number {
  if (reducedMotion) return LOADING_PULSE_STILL;
  const phase = (nowMs % LOADING_PULSE_PERIOD_MS) / LOADING_PULSE_PERIOD_MS;
  const wave = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2); // 0 → 1 → 0, starts dim
  return LOADING_PULSE_MIN + (1 - LOADING_PULSE_MIN) * wave;
}
