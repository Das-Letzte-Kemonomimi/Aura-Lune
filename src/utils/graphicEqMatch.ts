/**
 * Makes an AutoEQ profile sound the way it was designed on the engine's real filters.
 *
 * AutoEq's `FixedBandEQ` profiles use ten peaking filters (Q 1.41) at 31 Hz ... 16 kHz. The
 * engine's ten bands sit at slightly different centres, and its first and last bands are shelves
 * (see `graphicEqResponse.ts`), so applying the gains one to one gives a different curve,
 * mostly at the two ends. This solves for ten engine gains whose combined response follows the
 * AutoEQ target as closely as possible (damped Gauss-Newton least squares on a log grid).
 */
import { calculateBiquadResponseDb, logFrequencyGrid, type CurvePoint } from './parametricEqMath';
import {
  GRAPHIC_EQ_BAND_COUNT,
  GRAPHIC_EQ_MAX_DB,
  GRAPHIC_EQ_MIN_DB,
  graphicEqBandResponseDb,
  graphicEqResponseDb,
} from './graphicEqResponse';

/** Centre frequencies of the ten AutoEQ filters in Hz. */
const AUTO_EQ_BAND_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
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
  return AUTO_EQ_BAND_FREQS.reduce(
    (total, centre, i) => total + calculateBiquadResponseDb(freq, 'peak', centre, gains[i], AUTO_EQ_Q),
    0,
  );
}

const FIT_GRID = logFrequencyGrid(GRID_POINTS, FIT_MIN_HZ, FIT_MAX_HZ);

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

interface EngineMatch {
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
  let max = 0;
  let sumSq = 0;
  for (const freq of FIT_GRID) {
    const diff = graphicEqResponseDb(bands, freq) - autoEqTargetResponseDb(targetGains, freq);
    max = Math.max(max, Math.abs(diff));
    sumSq += diff * diff;
  }
  return { maxDb: max, rmsDb: Math.sqrt(sumSq / FIT_GRID.length) };
}

/**
 * Finds the engine gains that best reproduce the AutoEQ `targetGains`.
 * `upstreamPreampDb` is the profile's own headroom cut; the result never uses less.
 */
export function matchEngineToTarget(targetGains: readonly number[], upstreamPreampDb: number): EngineMatch {
  const target = FIT_GRID.map((freq) => autoEqTargetResponseDb(targetGains, freq));
  const start = Array.from({ length: GRAPHIC_EQ_BAND_COUNT }, (_, i) => clampGain(targetGains[i] ?? 0));

  let x = [...start];
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    // Slope of each band's response (dB per dB of gain) at every grid frequency, at the current gain.
    const jacobian = FIT_GRID.map((freq) =>
      x.map((gain, i) => {
        const up = graphicEqBandResponseDb(i, gain + SLOPE_STEP_DB, freq);
        const down = graphicEqBandResponseDb(i, gain - SLOPE_STEP_DB, freq);
        return (up - down) / (2 * SLOPE_STEP_DB);
      }),
    );
    const residual = FIT_GRID.map((freq, k) => target[k] - graphicEqResponseDb(x, freq));

    const normal = Array.from({ length: GRAPHIC_EQ_BAND_COUNT }, (_, i) =>
      Array.from({ length: GRAPHIC_EQ_BAND_COUNT }, (_, j) => {
        let sum = 0;
        for (let k = 0; k < FIT_GRID.length; k++) sum += jacobian[k][i] * jacobian[k][j];
        return sum + (i === j ? RIDGE : 0);
      }),
    );
    const rhs = Array.from({ length: GRAPHIC_EQ_BAND_COUNT }, (_, i) => {
      let sum = 0;
      for (let k = 0; k < FIT_GRID.length; k++) sum += jacobian[k][i] * residual[k];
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
  const error = engineError(bands, targetGains);
  const display = logFrequencyGrid(DISPLAY_POINTS);
  const result = display.map((freq) => ({ freq, db: graphicEqResponseDb(bands, freq) }));
  const peak = Math.max(0, ...result.map((point) => point.db));

  return {
    bands,
    // `|| 0` keeps a flat profile at 0 instead of -0.
    preampDb: round1(Math.min(0, upstreamPreampDb, -peak)) || 0,
    target: display.map((freq) => ({ freq, db: autoEqTargetResponseDb(targetGains, freq) })),
    result,
    maxErrorDb: error.maxDb,
    rmsErrorDb: error.rmsDb,
  };
}
