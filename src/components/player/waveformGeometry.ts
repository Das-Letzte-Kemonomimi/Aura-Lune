/** Pure wave geometry functions (no canvas), testable in jsdom. */
import type { SpectralBandTriple } from '../../types/analysis';
import { rgba, type BandPalette, type Rgb } from './waveformColors';

/** Peak (0..100) of a silent stretch: the backend never sends less (`MIN_AMPLITUDE` in `audio-engine`). */
const SILENT_PEAK = 5;

/** Returns peaks in the 0..100 range; no data stays empty, NaN/∞ → 0. */
export function sanitizePeaks(peaks: readonly number[] | null | undefined): number[] {
  if (!peaks) return [];
  return peaks.map((v) => (Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0));
}

/** Drawn loudness (0..1) of a peak. Silence is 0, so quiet and silent parts look different. */
export function peakLevel(peak: number): number {
  return Math.min(1, Math.max(0, (peak - SILENT_PEAK) / (100 - SILENT_PEAK)));
}

/** Clamps spectral `[low, mid, high]` triples to `0..1`, returning `[]` when no bands exist. */
export function sanitizeBands(
  bands: readonly SpectralBandTriple[] | null | undefined,
): SpectralBandTriple[] {
  if (!bands || bands.length === 0) return [];
  return bands.map(([l, m, h]) => [
    Number.isFinite(l) ? Math.min(1, Math.max(0, l)) : 0,
    Number.isFinite(m) ? Math.min(1, Math.max(0, m)) : 0,
    Number.isFinite(h) ? Math.min(1, Math.max(0, h)) : 0,
  ]);
}

/** Reduces the number of peaks to `target` (max pooling) so the bars fit in the width. */
export function resamplePeaks(peaks: readonly number[], target: number): number[] {
  const n = Math.floor(target);
  if (n < 1 || n >= peaks.length) return [...peaks];
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const start = Math.floor((i * peaks.length) / n);
    const end = Math.max(start + 1, Math.floor(((i + 1) * peaks.length) / n));
    let max = 0;
    for (let j = start; j < end && j < peaks.length; j++) max = Math.max(max, peaks[j]);
    out.push(max);
  }
  return out;
}

/** Reduces spectral `[low, mid, high]` triples to `target` buckets via max-blended pooling. */
export function resampleBands(
  bands: readonly SpectralBandTriple[],
  target: number,
): SpectralBandTriple[] {
  if (bands.length === 0) return [];
  const n = Math.floor(target);
  if (n < 1 || n >= bands.length) return bands.map(([l, m, h]) => [l, m, h]);
  const out: SpectralBandTriple[] = [];
  for (let i = 0; i < n; i++) {
    const start = Math.floor((i * bands.length) / n);
    const end = Math.max(start + 1, Math.floor(((i + 1) * bands.length) / n));
    let maxL = 0;
    let maxM = 0;
    let maxH = 0;
    let sumL = 0;
    let sumM = 0;
    let sumH = 0;
    let count = 0;
    for (let j = start; j < end && j < bands.length; j++) {
      const [l, m, h] = bands[j];
      if (l > maxL) maxL = l;
      if (m > maxM) maxM = m;
      if (h > maxH) maxH = h;
      sumL += l;
      sumM += m;
      sumH += h;
      count++;
    }
    const inv = count > 0 ? 1 / count : 0;
    out.push([
      maxL * 0.65 + sumL * inv * 0.35,
      maxM * 0.65 + sumM * inv * 0.35,
      maxH * 0.65 + sumH * inv * 0.35,
    ]);
  }
  return out;
}

/** Mixes the palette by how strong bass, mids and treble are; the strongest one leads. */
export function spectralColor(band: SpectralBandTriple, palette: BandPalette, alpha = 1): string {
  // The levels are log-compressed and so close together: sharpen them, or every mix looks the same grey-violet.
  const [wl, wm, wh] = band.map((v) => Math.pow(Math.max(0, v), 3));
  const sum = wl + wm + wh;
  if (sum <= 1e-4) return rgba(palette.mid, alpha);
  const channel = (c: 0 | 1 | 2) => Math.round((wl * palette.low[c] + wm * palette.mid[c] + wh * palette.high[c]) / sum);
  const mixed: Rgb = [channel(0), channel(1), channel(2)];
  return rgba(mixed, alpha);
}

/** How a bar is divided between bass, mids and treble; the parts add up to 1 (or to 0 in silence). */
export function bandShares([low, mid, high]: SpectralBandTriple): SpectralBandTriple {
  const sum = low + mid + high;
  return sum <= 1e-4 ? [0, 0, 0] : [low / sum, mid / sum, high / sum];
}

export interface BarLayout {
  /** Number of bars drawn. */
  count: number;
  barWidth: number;
  gap: number;
  /** Distance between the starts of consecutive bars. */
  step: number;
}

/**
 * Bar layout that fills exactly `width` (the first bar at 0, the last one ending at `width`),
 * so a bar's position matches the playback progress. When bars of width
 * `minBarWidth` do not fit, the number of bars is limited (instead of overflowing the canvas).
 */
export function computeBarLayout(
  width: number,
  availableBars: number,
  gap: number,
  minBarWidth: number,
): BarLayout {
  const safeWidth = Math.max(1, width);
  const maxCount = Math.max(1, Math.floor((safeWidth + gap) / (minBarWidth + gap)));
  const count = Math.max(1, Math.min(Math.floor(availableBars), maxCount));
  const barWidth = count === 1 ? safeWidth : (safeWidth - (count - 1) * gap) / count;
  return { count, barWidth, gap, step: barWidth + gap };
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
