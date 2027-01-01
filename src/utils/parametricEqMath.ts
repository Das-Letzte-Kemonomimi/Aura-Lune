/** Maths of the EQ curves: the response of a filter, and the 20 Hz - 20 kHz chart it is drawn on. */

/** Mirrors `domain::ParametricFilterType`; the backend always answers with these spellings. */
export type ParametricFilterType = 'peak' | 'low-shelf' | 'high-shelf';

export interface ParametricBandDto {
  id: string;
  filter_type: ParametricFilterType;
  freq: number;
  gain_db: number;
  q: number;
  enabled: boolean;
}

export interface ParametricEqStateDto {
  enabled: boolean;
  preamp_db: number;
  bands: ParametricBandDto[];
}

export interface ParametricEqPresetDto {
  /** Stable kebab-case key: select and localise by this, never by `name`. */
  id: string;
  /** English fallback text from the backend. */
  name: string;
  description: string;
  state: ParametricEqStateDto;
}

/**
 * Accent colours for the successive parametric bands in the UI.
 */
export const PEQ_BAND_COLORS = [
  '#f43f5e', // Rose
  '#38bdf8', // Sky
  '#a855f7', // Purple
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#ec4899', // Pink
  '#06b6d4', // Cyan
  '#84cc16', // Lime
  '#6366f1', // Indigo
  '#fb923c', // Orange
];

/** `|c0 + c1 z^-1 + c2 z^-2|^2` on the unit circle at `w` rad/sample. */
function powerAt(c0: number, c1: number, c2: number, w: number): number {
  const re = c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w);
  const im = c1 * Math.sin(w) + c2 * Math.sin(2 * w);
  return re * re + im * im;
}

/**
 * Response in dB at `freq` of a filter from Robert Bristow-Johnson's Audio EQ Cookbook: `w0` is its
 * centre in rad/sample and `alpha` its width.
 */
export function cookbookResponseDb(
  shape: ParametricFilterType,
  w0: number,
  alpha: number,
  gainDb: number,
  freq: number,
  sampleRate: number,
): number {
  const w = (2 * Math.PI * freq) / sampleRate;
  const A = Math.pow(10, gainDb / 40);
  let power: number;
  if (shape === 'peak') {
    const b1 = -2 * Math.cos(w0);
    power = powerAt(1 + alpha * A, b1, 1 - alpha * A, w) / powerAt(1 + alpha / A, b1, 1 - alpha / A, w);
  } else {
    // A high shelf is a low shelf with the frequency axis turned around.
    const side = shape === 'low-shelf' ? 1 : -1;
    const cos = side * Math.cos(w0);
    const slope = 2 * Math.sqrt(A) * alpha;
    const b0 = A + 1 - (A - 1) * cos;
    const b1 = side * 2 * (A - 1 - (A + 1) * cos);
    const a0 = A + 1 + (A - 1) * cos;
    const a1 = side * -2 * (A - 1 + (A + 1) * cos);
    power = (A * A * powerAt(b0 + slope, b1, b0 - slope, w)) / powerAt(a0 + slope, a1, a0 - slope, w);
  }
  return 10 * Math.log10(Math.max(1e-12, power));
}

/** Response in dB at `f` Hz of one parametric band, at 48 kHz. */
export function calculateBiquadResponseDb(
  f: number,
  filterType: ParametricFilterType,
  f0: number,
  gainDb: number,
  q: number,
): number {
  if (gainDb === 0) return 0;
  const w0 = (2 * Math.PI * f0) / 48000;
  const alpha = Math.sin(w0) / (2 * Math.max(0.05, q));
  return cookbookResponseDb(filterType, w0, alpha, gainDb, f, 48000);
}

export interface CurvePoint {
  freq: number;
  db: number;
}

const CHART_MIN_HZ = 20;
const CHART_MAX_HZ = 20000;

/** `count` log-spaced frequencies from `min` to `max` (inclusive). */
export function logFrequencyGrid(count: number, min = CHART_MIN_HZ, max = CHART_MAX_HZ): number[] {
  const last = Math.max(1, count - 1);
  return Array.from({ length: count }, (_, i) => min * (max / min) ** (i / last));
}

/** Response of the whole parametric EQ over 20 Hz to 20 kHz, cut to the range of the chart. */
export function generateFrequencyResponseCurve(
  bands: ParametricBandDto[],
  preampDb: number,
  enabled = true,
  numPoints = 180,
): CurvePoint[] {
  const activeBands = enabled ? bands.filter((band) => band.enabled) : [];
  return logFrequencyGrid(numPoints + 1).map((freq) => {
    const total = activeBands.reduce(
      (sum, band) => sum + calculateBiquadResponseDb(freq, band.filter_type, band.freq, band.gain_db, band.q),
      enabled ? preampDb : 0,
    );
    return { freq, db: Math.max(-28, Math.min(16, total)) };
  });
}

/** Position (0..1) of a frequency on the logarithmic axis of the chart. */
export function freqToNormX(freq: number): number {
  const clamped = Math.max(CHART_MIN_HZ, Math.min(CHART_MAX_HZ, freq));
  return Math.log(clamped / CHART_MIN_HZ) / Math.log(CHART_MAX_HZ / CHART_MIN_HZ);
}

/** Frequency in Hz at a position (0..1) of the axis. */
export function normXToFreq(normX: number): number {
  return CHART_MIN_HZ * (CHART_MAX_HZ / CHART_MIN_HZ) ** Math.max(0, Math.min(1, normX));
}

/** Position (0..1, from the top) of a gain on the chart. */
export function gainToNormY(gainDb: number, minDb = -24, maxDb = 12): number {
  const clamped = Math.max(minDb, Math.min(maxDb, gainDb));
  return 1 - (clamped - minDb) / (maxDb - minDb);
}

/** Gain in dB at a position (0..1, from the top) of the chart. */
export function normYToGain(normY: number, minDb = -24, maxDb = 12): number {
  const clamped = Math.max(0, Math.min(1, normY));
  return minDb + (1 - clamped) * (maxDb - minDb);
}
