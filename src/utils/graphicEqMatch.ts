/**
 * Makes an AutoEQ profile sound the way it was designed on the engine's real filters.
 *
 * AutoEq's `FixedBandEQ` profiles use ten peaking filters (Q 1.41) at 31 Hz ... 16 kHz. The
 * engine's ten bands sit at slightly different centres, and its first and last bands are shelves
 * (see `graphicEqResponse.ts`), so applying the gains one to one gives a different curve,
 * mostly at the two ends. This solves for ten engine gains whose combined response follows the
 * AutoEQ target as closely as possible (damped Gauss-Newton least squares on a log grid).
 */
import { calculateBiquadResponseDb } from './parametricEqMath';
import {
  GRAPHIC_EQ_BAND_COUNT,
  GRAPHIC_EQ_MAX_DB,
  GRAPHIC_EQ_MIN_DB,
  graphicEqBandResponseDb,
  graphicEqResponseDb,
  logFrequencyGrid,
  type CurvePoint,
} from './graphicEqResponse';

/** Centre frequencies of the ten AutoEQ filters in Hz. */
export const AUTO_EQ_BAND_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
const AUTO_EQ_Q = 1.41;

const GRID_POINTS = 96;
/** Points of the curves returned for drawing (20 Hz to 20 kHz). */
const DISPLAY_POINTS = 160;
/** The span AutoEq designed for (its filters sit at 31 Hz ... 16 kHz); outside it nothing is fitted. */
const FIT_MIN_HZ = 30;
const FIT_MAX_HZ = 16000;
const MAX_ITERATIONS = 8;
/** Pulls the solution towards the plain gains so overlapping bands cannot fight each other. */
const RIDGE = 0.15;
/** Step in dB for the numerical slope of one band's response. */
const SLOPE_STEP_DB = 0.25;
const CONVERGED_DB = 0.005;

/** Response in dB of the ten AutoEQ peaking filters at `freq`. */
export function autoEqTargetResponseDb(gains: readonly number[], freq: number): number {
  let total = 0;
  for (let i = 0; i < GRAPHIC_EQ_BAND_COUNT; i++) {
    const gain = gains[i] ?? 0;
    if (gain !== 0) total += calculateBiquadResponseDb(freq, 'peak', AUTO_EQ_BAND_FREQS[i], gain, AUTO_EQ_Q);
  }
  return total;
}

/** Log-spaced frequencies over the fitted span. */
function fitGrid(count: number): number[] {
  const min = Math.log10(FIT_MIN_HZ);
  const max = Math.log10(FIT_MAX_HZ);
  return Array.from({ length: count }, (_, i) => Math.pow(10, min + (i / (count - 1)) * (max - min)));
}

const clampGain = (gain: number) => Math.min(GRAPHIC_EQ_MAX_DB, Math.max(GRAPHIC_EQ_MIN_DB, gain));
const round1 = (value: number) => Math.round(value * 10) / 10;

/** Solves `A x = b` (square, small) by Gaussian elimination with partial pivoting. */
function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let row = col + 1; row < n; row++) {
      const factor = m[row][col] / m[col][col];
      for (let k = col; k <= n; k++) m[row][k] -= factor * m[col][k];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = m[row][n];
    for (let k = row + 1; k < n; k++) sum -= m[row][k] * x[k];
    x[row] = sum / m[row][row];
  }
  return x;
}

export interface EngineMatch {
  /** Engine gains in dB (0.1 dB steps, inside the engine range). */
  bands: number[];
  /** Headroom cut in dB (never above 0) that keeps the result from clipping. */
  preampDb: number;
  /** The AutoEQ target curve over 20 Hz to 20 kHz. */
  target: CurvePoint[];
  /** What the engine does with `bands`, over 20 Hz to 20 kHz. */
  result: CurvePoint[];
  /** Largest and RMS difference between result and target over 30 Hz to 16 kHz. */
  maxErrorDb: number;
  rmsErrorDb: number;
}

/** How far `bands` is from the target: largest and RMS difference over 30 Hz to 16 kHz. */
export function engineError(bands: readonly number[], targetGains: readonly number[]): { maxDb: number; rmsDb: number } {
  const grid = fitGrid(GRID_POINTS);
  let max = 0;
  let sumSq = 0;
  for (const freq of grid) {
    const diff = graphicEqResponseDb(bands, freq) - autoEqTargetResponseDb(targetGains, freq);
    max = Math.max(max, Math.abs(diff));
    sumSq += diff * diff;
  }
  return { maxDb: max, rmsDb: Math.sqrt(sumSq / grid.length) };
}

/**
 * Finds the engine gains that best reproduce the AutoEQ `targetGains`.
 * `upstreamPreampDb` is the profile's own headroom cut; the result never uses less.
 */
export function matchEngineToTarget(targetGains: readonly number[], upstreamPreampDb: number): EngineMatch {
  const grid = fitGrid(GRID_POINTS);
  const target = grid.map((freq) => autoEqTargetResponseDb(targetGains, freq));
  const start = Array.from({ length: GRAPHIC_EQ_BAND_COUNT }, (_, i) => clampGain(targetGains[i] ?? 0));

  let x = [...start];
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    // Slope of each band's response (dB per dB of gain) at every grid frequency, at the current gain.
    const jacobian = grid.map((freq) =>
      x.map((gain, i) => {
        const up = graphicEqBandResponseDb(i, gain + SLOPE_STEP_DB, freq);
        const down = graphicEqBandResponseDb(i, gain - SLOPE_STEP_DB, freq);
        return (up - down) / (2 * SLOPE_STEP_DB);
      }),
    );
    const residual = grid.map((freq, k) => target[k] - graphicEqResponseDb(x, freq));

    const normal = Array.from({ length: GRAPHIC_EQ_BAND_COUNT }, (_, i) =>
      Array.from({ length: GRAPHIC_EQ_BAND_COUNT }, (_, j) => {
        let sum = 0;
        for (let k = 0; k < grid.length; k++) sum += jacobian[k][i] * jacobian[k][j];
        return sum + (i === j ? RIDGE : 0);
      }),
    );
    const rhs = Array.from({ length: GRAPHIC_EQ_BAND_COUNT }, (_, i) => {
      let sum = 0;
      for (let k = 0; k < grid.length; k++) sum += jacobian[k][i] * residual[k];
      return sum - RIDGE * (x[i] - start[i]);
    });

    const step = solveLinear(normal, rhs);
    if (!step) break;
    x = x.map((gain, i) => clampGain(gain + step[i]));
    if (Math.max(...step.map(Math.abs)) < CONVERGED_DB) break;
  }

  // The fit must never be worse than applying the gains as they are.
  const plain = start.map(round1);
  let bands = x.map(round1);
  if (engineError(bands, targetGains).rmsDb > engineError(plain, targetGains).rmsDb) bands = plain;
  // Error is measured where AutoEq designed the profile; the curves and the clipping guard cover
  // the whole audible range, because a boosted shelf also lifts everything below 30 Hz.
  const fitDiffs = grid.map((freq, k) => graphicEqResponseDb(bands, freq) - target[k]);
  const display = logFrequencyGrid(DISPLAY_POINTS);
  const result = display.map((freq) => ({ freq, db: graphicEqResponseDb(bands, freq) }));
  const peak = Math.max(0, ...result.map((point) => point.db));

  return {
    bands,
    // `|| 0` keeps a flat profile at 0 instead of -0.
    preampDb: round1(Math.min(0, upstreamPreampDb, -peak)) || 0,
    target: display.map((freq) => ({ freq, db: autoEqTargetResponseDb(targetGains, freq) })),
    result,
    maxErrorDb: Math.max(...fitDiffs.map(Math.abs)),
    rmsErrorDb: Math.sqrt(fitDiffs.reduce((sum, d) => sum + d * d, 0) / fitDiffs.length),
  };
}
