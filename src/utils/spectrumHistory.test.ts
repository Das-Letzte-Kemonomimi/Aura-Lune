// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { BandHistory } from './spectrumHistory';

describe('BandHistory', () => {
  it('returns rows newest first and wraps around at capacity', () => {
    const h = new BandHistory(3, 2);
    const out = new Float32Array(2);
    for (let i = 1; i <= 5; i++) h.push([i, i * 10], 2);
    expect(h.length).toBe(3);
    expect(h.row(0, out)).toBe(2);
    expect([...out]).toEqual([5, 50]);
    h.row(1, out);
    expect([...out]).toEqual([4, 40]);
    h.row(2, out);
    expect([...out]).toEqual([3, 30]);
    expect(h.row(3, out)).toBe(0);
    expect(h.row(-1, out)).toBe(0);
  });

  it('keeps the per-row band count and drops extra values', () => {
    const h = new BandHistory(4, 3);
    const out = new Float32Array(3);
    h.push([0.1, 0.2, 0.3, 0.4], 4);
    h.push([0.9], 1);
    expect(h.row(0, out)).toBe(1);
    expect(out[0]).toBeCloseTo(0.9, 6);
    expect(h.row(1, out)).toBe(3);
  });

  it('clears to empty', () => {
    const h = new BandHistory(2, 1);
    h.push([1], 1);
    h.clear();
    expect(h.length).toBe(0);
    expect(h.row(0, new Float32Array(1))).toBe(0);
  });
});
