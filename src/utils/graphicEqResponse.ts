/**
 * Frequency-response model of the engine's 10-band graphic equalizer.
 *
 * The engine uses GStreamer's `equalizer-10bands` (a direct-form IIR cascade). Its bands are
 * log-spaced between 20 Hz and 20 kHz: band 0 is a low shelf, band 9 is a high shelf and
 * bands 1 to 8 are peaking filters. A band's centre is the mean of its two edges, and its
 * width is the distance between the edges in Hz. Because the width is in Hz (not Q), the
 * response depends slightly on the sample rate.
 *
 * The coefficient formulas below are ported from `gstiirequalizer.c`
 * (`setup_peak_filter`, `setup_low_shelf_filter`, `setup_high_shelf_filter`), and the golden
 * values in `graphicEqResponse.test.ts` are checked against the real element by
 * `crates/audio-engine/tests/it/graphic_eq_response_test.rs`.
 */

export const GRAPHIC_EQ_BAND_COUNT = 10;
/** Nominal sample rate used to draw the curve. */
export const GRAPHIC_EQ_NOMINAL_RATE = 48000;
/** Gain range of one band in dB (same as the engine clamp). */
export const GRAPHIC_EQ_MIN_DB = -24;
export const GRAPHIC_EQ_MAX_DB = 12;

const LOWEST_FREQ = 20;
const HIGHEST_FREQ = 20000;

export type GraphicEqBandKind = 'low-shelf' | 'peak' | 'high-shelf';

export interface GraphicEqBandShape {
  kind: GraphicEqBandKind;
  /** Centre frequency in Hz. */
  freq: number;
  /** Band width in Hz (distance between the band edges). */
  width: number;
}

function buildBandShapes(): GraphicEqBandShape[] {
  const step = Math.pow(HIGHEST_FREQ / LOWEST_FREQ, 1 / GRAPHIC_EQ_BAND_COUNT);
  const shapes: GraphicEqBandShape[] = [];
  let lower = LOWEST_FREQ;
  for (let i = 0; i < GRAPHIC_EQ_BAND_COUNT; i++) {
    const upper = lower * step;
    const kind: GraphicEqBandKind =
      i === 0 ? 'low-shelf' : i === GRAPHIC_EQ_BAND_COUNT - 1 ? 'high-shelf' : 'peak';
    shapes.push({ kind, freq: lower + (upper - lower) / 2, width: upper - lower });
    lower = upper;
  }
  return shapes;
}

/** Shape (type, centre, width) of each of the ten engine bands, low to high. */
export const GRAPHIC_EQ_BAND_SHAPES: readonly GraphicEqBandShape[] = buildBandShapes();

interface Biquad {
  a0: number;
  a1: number;
  a2: number;
  b1: number;
  b2: number;
}

function omegaOf(freq: number, rate: number): number {
  if (freq / rate >= 0.5) return Math.PI;
  if (freq <= 0) return 0;
  return (2 * Math.PI * freq) / rate;
}

function bandwidthOf(width: number, rate: number): number {
  if (width / rate >= 0.5) return Math.PI - 1e-8;
  if (width <= 0) return 0;
  return (2 * Math.PI * width) / rate;
}

/** Coefficients exactly as GStreamer computes them (`y = a0 x + a1 x1 + a2 x2 + b1 y1 + b2 y2`). */
function coefficients(shape: GraphicEqBandShape, gainDb: number, rate: number): Biquad {
  const identity: Biquad = { a0: 1, a1: 0, a2: 0, b1: 0, b2: 0 };
  const gain = Math.pow(10, gainDb / 40);
  const omega = omegaOf(shape.freq, rate);
  const bw = bandwidthOf(shape.width, rate);
  if (bw === 0) return identity;

  const cosW = Math.cos(omega);
  const alpha = Math.tan(bw / 2);

  if (shape.kind === 'peak') {
    const alpha1 = alpha * gain;
    const alpha2 = alpha / gain;
    const b0 = 1 + alpha2;
    return {
      a0: (1 + alpha1) / b0,
      a1: (-2 * cosW) / b0,
      a2: (1 - alpha1) / b0,
      b1: (2 * cosW) / b0,
      b2: -(1 - alpha2) / b0,
    };
  }

  const egm = gain - 1;
  const egp = gain + 1;
  const delta = 2 * Math.sqrt(gain) * alpha;

  if (shape.kind === 'low-shelf') {
    const b0 = egp + egm * cosW + delta;
    return {
      a0: ((egp - egm * cosW + delta) * gain) / b0,
      a1: ((egm - egp * cosW) * 2 * gain) / b0,
      a2: ((egp - egm * cosW - delta) * gain) / b0,
      b1: ((egm + egp * cosW) * 2) / b0,
      b2: -(egp + egm * cosW - delta) / b0,
    };
  }

  const b0 = egp - egm * cosW + delta;
  return {
    a0: ((egp + egm * cosW + delta) * gain) / b0,
    a1: ((egm + egp * cosW) * -2 * gain) / b0,
    a2: ((egp + egm * cosW - delta) * gain) / b0,
    b1: ((egm - egp * cosW) * -2) / b0,
    b2: -(egp - egm * cosW - delta) / b0,
  };
}

/** Magnitude in dB of `H(z) = (a0 + a1 z^-1 + a2 z^-2) / (1 - b1 z^-1 - b2 z^-2)` at `freq`. */
function magnitudeDb(c: Biquad, freq: number, rate: number): number {
  const w = (2 * Math.PI * freq) / rate;
  const cos1 = Math.cos(w);
  const sin1 = Math.sin(w);
  const cos2 = Math.cos(2 * w);
  const sin2 = Math.sin(2 * w);

  const numRe = c.a0 + c.a1 * cos1 + c.a2 * cos2;
  const numIm = -(c.a1 * sin1 + c.a2 * sin2);
  const denRe = 1 - c.b1 * cos1 - c.b2 * cos2;
  const denIm = c.b1 * sin1 + c.b2 * sin2;

  const den = denRe * denRe + denIm * denIm;
  if (den < 1e-12) return 0;
  const mag = (numRe * numRe + numIm * numIm) / den;
  if (mag <= 1e-12) return -120;
  return 10 * Math.log10(mag);
}

/** Response of a single engine band at `freq`. */
export function graphicEqBandResponseDb(
  bandIndex: number,
  gainDb: number,
  freq: number,
  rate: number = GRAPHIC_EQ_NOMINAL_RATE,
): number {
  const shape = GRAPHIC_EQ_BAND_SHAPES[bandIndex];
  if (!shape || !Number.isFinite(gainDb) || gainDb === 0) return 0;
  return magnitudeDb(coefficients(shape, gainDb, rate), freq, rate);
}

/** Combined response of the whole cascade (sum of the per-band dB values) at `freq`. */
export function graphicEqResponseDb(
  bands: readonly number[],
  freq: number,
  rate: number = GRAPHIC_EQ_NOMINAL_RATE,
): number {
  let total = 0;
  for (let i = 0; i < GRAPHIC_EQ_BAND_COUNT; i++) {
    total += graphicEqBandResponseDb(i, bands[i] ?? 0, freq, rate);
  }
  return total;
}

export interface CurvePoint {
  freq: number;
  db: number;
}

/** Log-spaced frequencies from 20 Hz to 20 kHz (inclusive), `count` points. */
export function logFrequencyGrid(count: number): number[] {
  const minLog = Math.log10(LOWEST_FREQ);
  const maxLog = Math.log10(HIGHEST_FREQ);
  const last = Math.max(1, count - 1);
  return Array.from({ length: count }, (_, i) => Math.pow(10, minLog + (i / last) * (maxLog - minLog)));
}

/** Samples the response of `bands` on a log grid (20 Hz to 20 kHz). */
export function sampleGraphicEqCurve(
  bands: readonly number[],
  count = 160,
  rate: number = GRAPHIC_EQ_NOMINAL_RATE,
): CurvePoint[] {
  return logFrequencyGrid(count).map((freq) => ({ freq, db: graphicEqResponseDb(bands, freq, rate) }));
}

export interface CurveBox {
  width: number;
  height: number;
  minDb: number;
  maxDb: number;
}

function pointToXY(point: CurvePoint, box: CurveBox): [number, number] {
  const normX = (Math.log10(point.freq) - Math.log10(LOWEST_FREQ)) / (Math.log10(HIGHEST_FREQ) - Math.log10(LOWEST_FREQ));
  const clamped = Math.max(box.minDb, Math.min(box.maxDb, point.db));
  const normY = 1 - (clamped - box.minDb) / (box.maxDb - box.minDb);
  return [normX * box.width, normY * box.height];
}

/** SVG path data for the curve line, and for the area between the curve and the 0 dB line. */
export function curvePaths(points: readonly CurvePoint[], box: CurveBox): { line: string; area: string } {
  if (points.length === 0) return { line: '', area: '' };
  const coords = points.map((p) => pointToXY(p, box));
  const fmt = (n: number) => n.toFixed(1);
  const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${fmt(x)},${fmt(y)}`).join(' ');
  const zeroY = (1 - (0 - box.minDb) / (box.maxDb - box.minDb)) * box.height;
  const first = coords[0];
  const last = coords[coords.length - 1];
  const area = `${line} L${fmt(last[0])},${fmt(zeroY)} L${fmt(first[0])},${fmt(zeroY)} Z`;
  return { line, area };
}
