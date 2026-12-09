import { describe, expect, it } from 'vitest';
import {
  GRAPHIC_EQ_BAND_SHAPES,
  curvePaths,
  graphicEqResponseDb,
  logFrequencyGrid,
  sampleGraphicEqCurve,
} from './graphicEqResponse';

// Keep in sync with `GOLDEN_A` / `GOLDEN_B` in crates/audio-engine/tests/graphic_eq_response_test.rs,
// which measures the real equalizer-10bands element.
const FREQS = [25, 60, 120, 250, 500, 1000, 2000, 4000, 8000, 16000];
const BANDS_A = [6, 5, 4, 2, 0.5, 0, 0, 0, 0, 0];
const BANDS_B = [-6, 3, -4, 5, -2, 4, -5, 6, -3, 5];
const GOLDEN_A = [7.01, 4.56, 4.89, 2.72, 0.91, 0.16, 0.03, 0.01, 0.0, 0.0];
const GOLDEN_B = [-6.13, 3.66, -2.38, 4.18, -0.64, 2.94, -3.17, 4.58, -1.87, 2.85];

describe('GRAPHIC_EQ_BAND_SHAPES', () => {
  it('has a low shelf, eight peaks and a high shelf', () => {
    const kinds = GRAPHIC_EQ_BAND_SHAPES.map((s) => s.kind);
    expect(kinds).toEqual(['low-shelf', ...Array(8).fill('peak'), 'high-shelf']);
  });

  it('centres match the engine labels (29, 59, 119 ... 15011 Hz)', () => {
    const centres = GRAPHIC_EQ_BAND_SHAPES.map((s) => Math.floor(s.freq));
    expect(centres).toEqual([29, 59, 119, 237, 474, 947, 1889, 3770, 7523, 15011]);
  });
});

describe('graphicEqResponseDb', () => {
  it('is flat for all-zero bands', () => {
    for (const f of FREQS) expect(graphicEqResponseDb(Array(10).fill(0), f)).toBe(0);
  });

  it.each([
    ['A', BANDS_A, GOLDEN_A],
    ['B', BANDS_B, GOLDEN_B],
  ])('matches the measured engine response (%s)', (_name, bands, golden) => {
    FREQS.forEach((f, i) => {
      expect(Math.abs(graphicEqResponseDb(bands, f) - golden[i])).toBeLessThan(0.05);
    });
  });

  it('reaches roughly the band gain at a peak centre', () => {
    const bands = Array(10).fill(0);
    bands[5] = 6;
    expect(graphicEqResponseDb(bands, GRAPHIC_EQ_BAND_SHAPES[5].freq)).toBeCloseTo(6, 0);
  });

  it('treats missing bands as 0 dB', () => {
    expect(graphicEqResponseDb([], 1000)).toBe(0);
  });
});

describe('sampleGraphicEqCurve', () => {
  it('spans 20 Hz to 20 kHz with the requested point count', () => {
    const points = sampleGraphicEqCurve(BANDS_A, 50);
    expect(points).toHaveLength(50);
    expect(points[0].freq).toBeCloseTo(20, 5);
    expect(points[49].freq).toBeCloseTo(20000, 3);
  });

  it('logFrequencyGrid is strictly increasing', () => {
    const grid = logFrequencyGrid(30);
    for (let i = 1; i < grid.length; i++) expect(grid[i]).toBeGreaterThan(grid[i - 1]);
  });
});

describe('curvePaths', () => {
  const box = { width: 1000, height: 300, minDb: -24, maxDb: 12 };

  it('returns empty paths for no points', () => {
    expect(curvePaths([], box)).toEqual({ line: '', area: '' });
  });

  it('puts a 0 dB flat curve on the zero line', () => {
    const { line } = curvePaths(sampleGraphicEqCurve(Array(10).fill(0), 3), box);
    const zeroY = ((1 - 24 / 36) * 300).toFixed(1);
    expect(line).toBe(`M0.0,${zeroY} L500.0,${zeroY} L1000.0,${zeroY}`);
  });

  it('closes the area path', () => {
    const { area } = curvePaths(sampleGraphicEqCurve(BANDS_A, 5), box);
    expect(area.endsWith('Z')).toBe(true);
  });
});
