// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { BAND_COUNT, bandHeight, foldBands, meanPowerLevel, splitStereo, updateBands, type BandState } from './spectrumBands';

describe('foldBands', () => {
  it('folds L and R by power, reusing the output array', () => {
    const spectrum = [...Array(BAND_COUNT).fill(0.6), ...Array(BAND_COUNT).fill(0.6)];
    const out: number[] = [];
    expect(foldBands(spectrum, out)).toBe(BAND_COUNT);
    expect(out).toHaveLength(BAND_COUNT);
    expect(out.every((v) => Math.abs(v - 0.6) < 1e-12)).toBe(true);
    const same = out;
    foldBands(spectrum, out);
    expect(out).toBe(same);
  });

  it('passes through mono input and falls back to BAND_COUNT zeros without data', () => {
    const out: number[] = [];
    expect(foldBands([0.1, 0.2, 0.3], out)).toBe(3);
    expect(out.slice(0, 3)).toEqual([0.1, 0.2, 0.3]);
    expect(foldBands(Array(BAND_COUNT).fill(0.5), out)).toBe(BAND_COUNT);
    expect(foldBands([], out)).toBe(BAND_COUNT);
    expect(foldBands(undefined, out)).toBe(BAND_COUNT);
    expect(out.slice(0, BAND_COUNT).every((v) => v === 0)).toBe(true);
  });
});

describe('splitStereo', () => {
  it('copies the L and R halves of a stereo spectrum', () => {
    const spectrum = [...Array(BAND_COUNT).fill(0.2), ...Array(BAND_COUNT).fill(0.6)];
    const left: number[] = [];
    const right: number[] = [];
    expect(splitStereo(spectrum, left, right)).toBe(BAND_COUNT);
    expect(left.every((v) => v === 0.2)).toBe(true);
    expect(right.every((v) => v === 0.6)).toBe(true);
  });

  it('duplicates mono input into both channels', () => {
    const left: number[] = [];
    const right: number[] = [];
    expect(splitStereo([0.1, 0.9], left, right)).toBe(2);
    expect(left.slice(0, 2)).toEqual([0.1, 0.9]);
    expect(right.slice(0, 2)).toEqual([0.1, 0.9]);
  });

  it('fills both channels with zeros without data', () => {
    const left = Array(BAND_COUNT).fill(1);
    const right = Array(BAND_COUNT).fill(1);
    expect(splitStereo(undefined, left, right)).toBe(BAND_COUNT);
    expect(left.every((v) => v === 0) && right.every((v) => v === 0)).toBe(true);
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
