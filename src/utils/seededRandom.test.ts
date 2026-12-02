// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { mulberry32 } from './seededRandom';

describe('mulberry32', () => {
  it('repeats the same sequence for the same seed and stays in 0..1', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const c = mulberry32(43);
    const seqA = Array.from({ length: 100 }, a);
    const seqB = Array.from({ length: 100 }, b);
    expect(seqA).toEqual(seqB);
    expect(Array.from({ length: 100 }, c)).not.toEqual(seqA);
    expect(seqA.every((v) => v >= 0 && v < 1)).toBe(true);
  });
});
