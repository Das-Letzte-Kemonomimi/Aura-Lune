// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { DEFAULT_WAVE_COLORS, type BandPalette } from './waveformColors';
import {
  bandShares,
  computeBarLayout,
  LOADING_PULSE_PERIOD_MS,
  loadingPulseAlpha,
  peakLevel,
  resampleBands,
  resamplePeaks,
  sanitizeBands,
  sanitizePeaks,
  spectralColor,
} from './waveformGeometry';

describe('sanitizePeaks', () => {
  it('keeps missing data empty instead of inventing a wave', () => {
    expect(sanitizePeaks([])).toEqual([]);
    expect(sanitizePeaks(null)).toEqual([]);
  });

  it('clamps to 0..100 and zeroes non-finite values', () => {
    expect(sanitizePeaks([-5, 50, 150, NaN, Infinity])).toEqual([0, 50, 100, 0, 0]);
  });
});

describe('peakLevel', () => {
  it('draws silence as nothing and the loudest part at full height', () => {
    expect(peakLevel(5)).toBe(0);
    expect(peakLevel(100)).toBe(1);
    expect(peakLevel(10)).toBeLessThan(0.1);
  });
});

describe('resamplePeaks', () => {
  it('keeps the peak (max) of each bucket', () => {
    expect(resamplePeaks([10, 90, 20, 30, 70, 5], 3)).toEqual([90, 30, 70]);
  });

  it('returns a copy unchanged when no reduction is needed', () => {
    expect(resamplePeaks([1, 2, 3], 10)).toEqual([1, 2, 3]);
    expect(resamplePeaks([1, 2, 3], 0)).toEqual([1, 2, 3]);
  });
});

describe('computeBarLayout', () => {
  it('fills the full width exactly when the bars fit', () => {
    const l = computeBarLayout(800, 160, 3, 2.5);
    expect(l.count).toBeLessThanOrEqual(160);
    expect(l.barWidth).toBeGreaterThanOrEqual(2.5);
    expect(l.count * l.barWidth + (l.count - 1) * l.gap).toBeCloseTo(800, 6);
  });

  it('never overflows a narrow canvas (regression: bars were clipped past the right edge)', () => {
    for (const width of [120, 300, 480, 640]) {
      const l = computeBarLayout(width, 160, 3, 2.5);
      const total = l.count * l.barWidth + (l.count - 1) * l.gap;
      expect(total).toBeCloseTo(width, 6);
      expect(l.barWidth).toBeGreaterThanOrEqual(2.5 - 1e-9);
    }
  });

  it('handles a single bar and tiny widths', () => {
    expect(computeBarLayout(100, 1, 3, 2).barWidth).toBe(100);
    const tiny = computeBarLayout(1, 160, 3, 2);
    expect(tiny.count).toBe(1);
    expect(tiny.barWidth).toBe(1);
  });
});

describe('loadingPulseAlpha', () => {
  it('blinks lightly: dim at the start of a cycle, brightest in the middle, never fully invisible', () => {
    expect(loadingPulseAlpha(0)).toBeCloseTo(0.35, 6);
    expect(loadingPulseAlpha(LOADING_PULSE_PERIOD_MS / 2)).toBeCloseTo(1, 6);
    for (let t = 0; t < LOADING_PULSE_PERIOD_MS * 2; t += 37) {
      const a = loadingPulseAlpha(t);
      expect(a).toBeGreaterThanOrEqual(0.35 - 1e-9);
      expect(a).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('repeats every period', () => {
    expect(loadingPulseAlpha(300)).toBeCloseTo(loadingPulseAlpha(300 + LOADING_PULSE_PERIOD_MS * 3), 6);
  });

  it('holds one steady value with reduced motion', () => {
    const values = new Set([0, 200, 700, 1111].map((t) => loadingPulseAlpha(t, true)));
    expect(values.size).toBe(1);
  });
});

describe('spectral band helpers', () => {
  it('colours a band with the palette it is given', () => {
    const palette: BandPalette = { low: [10, 20, 30], mid: [40, 50, 60], high: [70, 80, 90] };
    expect(spectralColor([1, 0, 0], palette)).toBe('rgba(10, 20, 30, 1)');
    expect(spectralColor([0, 0, 0.4], palette, 0.5)).toBe('rgba(70, 80, 90, 0.5)');
    expect(spectralColor([0, 0, 0], DEFAULT_WAVE_COLORS.bands)).toBe('rgba(168, 85, 247, 1)');
  });

  it('divides a bar into shares that fill it', () => {
    const shares = bandShares([0.8, 0.4, 0.4]);
    expect(shares).toEqual([0.5, 0.25, 0.25]);
    expect(bandShares([0, 0, 0])).toEqual([0, 0, 0]);
  });

  it('sanitizes band triples to 0..1 and returns empty for missing data', () => {
    expect(sanitizeBands(null)).toEqual([]);
    expect(sanitizeBands([])).toEqual([]);
    expect(sanitizeBands([[-0.2, 0.5, 1.4], [NaN, Infinity, 0.25]])).toEqual([
      [0, 0.5, 1],
      [0, 0, 0.25],
    ]);
  });

  it('resamples spectral bands while preserving dominant frequencies', () => {
    const resampled = resampleBands(
      [
        [1.0, 0.0, 0.0],
        [0.6, 0.0, 0.0],
        [0.0, 0.0, 1.0],
        [0.0, 0.0, 0.8],
      ],
      2,
    );
    expect(resampled).toHaveLength(2);
    expect(resampled[0][0]).toBeGreaterThan(resampled[0][2]);
    expect(resampled[1][2]).toBeGreaterThan(resampled[1][0]);
  });
});
