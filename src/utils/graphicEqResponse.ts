/**
 * Frequency-response model of the engine's 10-band graphic equalizer.
 *
 * The engine uses GStreamer's `equalizer-10bands` (a direct-form IIR cascade). Its bands are
 * log-spaced between 20 Hz and 20 kHz: band 0 is a low shelf, band 9 is a high shelf and
 * bands 1 to 8 are peaking filters. A band's centre is the mean of its two edges, and its
 * width is the distance between the edges in Hz. Because the width is in Hz (not Q), the
 * response depends slightly on the sample rate.
 *
 * The element (`gstiirequalizer.c`) uses the Audio EQ Cookbook filters, and the golden
 * values in `graphicEqResponse.test.ts` are checked against the real element by
 * `crates/audio-engine/tests/it/graphic_eq_response_test.rs`.
 */

import {
  cookbookResponseDb,
  freqToNormX,
  gainToNormY,
  logFrequencyGrid,
  type CurvePoint,
  type ParametricFilterType,
} from './parametricEqMath';

export type { CurvePoint };

export const GRAPHIC_EQ_BAND_COUNT = 10;
/** Sample rate used to draw the curve. */
const NOMINAL_RATE = 48000;
/** Gain range of one band in dB (same as the engine clamp). */
export const GRAPHIC_EQ_MIN_DB = -24;
export const GRAPHIC_EQ_MAX_DB = 12;

interface GraphicEqBandShape {
  kind: ParametricFilterType;
  /** Centre frequency in Hz. */
  freq: number;
  /** Band width in Hz (distance between the band edges). */
  width: number;
}

/** Shape (type, centre, width) of each of the ten engine bands, low to high. */
export const GRAPHIC_EQ_BAND_SHAPES: readonly GraphicEqBandShape[] = Array.from(
  { length: GRAPHIC_EQ_BAND_COUNT },
  (_, i) => {
    const [lower, upper] = [i, i + 1].map((edge) => 20 * 1000 ** (edge / GRAPHIC_EQ_BAND_COUNT));
    const kind = i === 0 ? 'low-shelf' : i === GRAPHIC_EQ_BAND_COUNT - 1 ? 'high-shelf' : 'peak';
    return { kind, freq: (lower + upper) / 2, width: upper - lower };
  },
);

/** Response of a single engine band at `freq`. */
export function graphicEqBandResponseDb(bandIndex: number, gainDb: number, freq: number): number {
  if (!Number.isFinite(gainDb) || gainDb === 0) return 0;
  const { kind, freq: centre, width } = GRAPHIC_EQ_BAND_SHAPES[bandIndex];
  const w0 = (2 * Math.PI * centre) / NOMINAL_RATE;
  const alpha = Math.tan((Math.PI * width) / NOMINAL_RATE);
  return cookbookResponseDb(kind, w0, alpha, gainDb, freq, NOMINAL_RATE);
}

/** Combined response of the whole cascade (sum of the per-band dB values) at `freq`. */
export function graphicEqResponseDb(bands: readonly number[], freq: number): number {
  return bands
    .slice(0, GRAPHIC_EQ_BAND_COUNT)
    .reduce((total, gain, i) => total + graphicEqBandResponseDb(i, gain, freq), 0);
}

/** Samples the response of `bands` on a log grid (20 Hz to 20 kHz). */
export function sampleGraphicEqCurve(bands: readonly number[], count = 160): CurvePoint[] {
  return logFrequencyGrid(count).map((freq) => ({ freq, db: graphicEqResponseDb(bands, freq) }));
}

interface CurveBox {
  width: number;
  height: number;
  minDb: number;
  maxDb: number;
}

/** SVG path data for the curve line, and for the area between the curve and the 0 dB line. */
export function curvePaths(points: readonly CurvePoint[], box: CurveBox): { line: string; area: string } {
  if (points.length === 0) return { line: '', area: '' };
  const x = (freq: number) => (freqToNormX(freq) * box.width).toFixed(1);
  const y = (db: number) => (gainToNormY(db, box.minDb, box.maxDb) * box.height).toFixed(1);
  const line = points.map(({ freq, db }, i) => `${i === 0 ? 'M' : 'L'}${x(freq)},${y(db)}`).join(' ');
  const last = points[points.length - 1];
  return { line, area: `${line} L${x(last.freq)},${y(0)} L${x(points[0].freq)},${y(0)} Z` };
}
