// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  BAND_COUNT,
  LEVEL_RANGE_DB,
  bandHeight,
  columnHz,
  foldBands,
  heightOfDb,
  meanPowerLevel,
  updateBands,
  type BandState,
} from './spectrumBands';

describe('foldBands', () => {
  it('folds L and R by power, reusing the output array', () => {
    const out: number[] = [];
    foldBands(Array(BAND_COUNT).fill(0.6), Array(BAND_COUNT).fill(0.6), out);
    expect(out).toHaveLength(BAND_COUNT);
    expect(out.every((v) => Math.abs(v - 0.6) < 1e-12)).toBe(true);
  });
});

describe('meanPowerLevel', () => {
  it('costs a hard-panned band 3 dB and never drops below 0', () => {
    expect((meanPowerLevel(0.8, 0) - 0.8) * 75).toBeCloseTo(-3.01, 2);
    expect(meanPowerLevel(0, 0.8)).toBe(meanPowerLevel(0.8, 0));
    expect(meanPowerLevel(0, 0)).toBe(0);
  });
});

describe('bandHeight', () => {
  it('is linear in dB between -65 and -5 dBFS', () => {
    const at = (db: number) => bandHeight(1 + db / 75);
    expect(at(-35)).toBeCloseTo(0.5, 10);
    expect(at(-5)).toBeCloseTo(1, 10);
    expect(at(-65)).toBeCloseTo(0, 10);
    expect([at(0), at(-75)]).toEqual([1, 0]);
  });
});

describe('updateBands', () => {
  const fresh = (): BandState => ({ smoothed: [], peaks: [] });
  const target = Array(16).fill(0.8);

  it('converges the same at 60 Hz and 120 Hz', () => {
    const a = fresh();
    const b = fresh();
    for (let i = 0; i < 12; i++) updateBands(a, target, 16, true, 1 / 60); // 0.2 s
    for (let i = 0; i < 24; i++) updateBands(b, target, 16, true, 1 / 120);
    expect(b.smoothed[0]).toBeCloseTo(a.smoothed[0], 6);
  });

  it('holds peaks above the bar and lets them fall at a fixed per-second rate', () => {
    const s = fresh();
    updateBands(s, target, 16, true, 0.5);
    const peak = s.peaks[0];
    expect(peak).toBeCloseTo(s.smoothed[0], 10);
    updateBands(s, Array(16).fill(0), 16, true, 0.1);
    expect(s.peaks[0]).toBeLessThan(peak);
    expect(s.peaks[0]).toBeGreaterThan(s.smoothed[0]);
  });

  it('reports moving while active and settles to exact zero when paused', () => {
    const s = fresh();
    updateBands(s, target, 16, true, 0.5);
    let moving = true;
    for (let i = 0; i < 400 && moving; i++) moving = updateBands(s, target, 16, false, 1 / 60);
    expect(moving).toBe(false);
    expect(s.smoothed.slice(0, 16).every((v) => v === 0)).toBe(true);
    expect(s.peaks.slice(0, 16).every((v) => v === 0)).toBe(true);
  });
});

describe('scale labels', () => {
  it('puts a dBFS mark where a bar of that level ends', () => {
    for (const db of [-10, -30, -50]) expect(heightOfDb(db)).toBeCloseTo(bandHeight(1 + db / LEVEL_RANGE_DB), 6);
  });

  it('names the frequency in the middle of a column, from 30 Hz to 20 kHz', () => {
    expect(columnHz(-0.5, 32)).toBeCloseTo(30, 6);
    expect(columnHz(31.5, 32)).toBeCloseTo(20_000, 3);
    // The middle of two pooled bands is the edge between them
    expect(columnHz(4, 32)).toBeCloseTo(columnHz(8.5, 64), 6);
  });
});
