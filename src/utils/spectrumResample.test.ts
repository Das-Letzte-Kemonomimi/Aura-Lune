// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { resampleBands } from './spectrumResample';

describe('resampleBands', () => {
  it('hits the source values exactly at the band positions', () => {
    const src = [0.1, 0.5, 0.9];
    const out = new Float32Array(5);
    expect(resampleBands(src, 3, 5, out)).toBe(5);
    expect(out[0]).toBeCloseTo(0.1, 6);
    expect(out[2]).toBeCloseTo(0.5, 6);
    expect(out[4]).toBeCloseTo(0.9, 6);
    expect(out[1]).toBeGreaterThan(0.1);
    expect(out[1]).toBeLessThan(0.5);
  });

  it('is smooth and monotonic for a linear ramp, and clamps to 0..1', () => {
    const src = Array.from({ length: 32 }, (_, i) => i / 31);
    const out = new Float32Array(128);
    resampleBands(src, 32, 128, out);
    for (let j = 1; j < 128; j++) expect(out[j]).toBeGreaterThanOrEqual(out[j - 1] - 1e-6);
    const spiky = new Float32Array(16);
    resampleBands([0, 1, 0, 1, 0], 5, 16, spiky);
    expect(spiky.every((v) => v >= 0 && v <= 1)).toBe(true);
  });

  it('handles one source band, one column and no data', () => {
    const out = new Float32Array(8);
    resampleBands([0.4], 1, 8, out);
    expect([...out].every((v) => Math.abs(v - 0.4) < 1e-6)).toBe(true);
    expect(resampleBands([0.2, 0.8], 2, 1, out)).toBe(1);
    expect(out[0]).toBeCloseTo(0.8, 6);
    resampleBands([], 0, 4, out);
    expect([out[0], out[1], out[2], out[3]]).toEqual([0, 0, 0, 0]);
    expect(resampleBands([1], 1, 0, out)).toBe(0);
  });

  it('keeps every narrow tone when there are fewer columns than bands', () => {
    const out = new Float32Array(16);
    for (const columns of [16, 9, 2]) {
      for (let tone = 0; tone < 64; tone++) {
        const src = Array(64).fill(0.1);
        src[tone] = 0.9;
        resampleBands(src, 64, columns, out);
        expect(Math.max(...out.slice(0, columns))).toBeCloseTo(0.9, 6);
      }
    }
  });
});
