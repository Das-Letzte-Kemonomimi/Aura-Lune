// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { totalPitchShiftSemitones, transposeKeyIndex } from './keyTranspose';

describe('totalPitchShiftSemitones', () => {
  it('adds the shift from the playback rate to the explicit pitch', () => {
    expect(totalPitchShiftSemitones(0, 1)).toBe(0);
    expect(totalPitchShiftSemitones(0, 2)).toBeCloseTo(12);
    expect(totalPitchShiftSemitones(0, 0.5)).toBeCloseTo(-12);
    expect(totalPitchShiftSemitones(2, 2)).toBeCloseTo(14);
    expect(totalPitchShiftSemitones(0, 0.87)).toBeCloseTo(-2.41, 1);
  });

  it('falls back to neutral values for invalid input', () => {
    expect(totalPitchShiftSemitones(Number.NaN, 0)).toBe(0);
  });
});

describe('transposeKeyIndex', () => {
  it('wraps around the octave in both directions', () => {
    expect(transposeKeyIndex(10, 3)).toBe(1);
    expect(transposeKeyIndex(1, -3)).toBe(10);
    expect(transposeKeyIndex(7, 12)).toBe(7);
    expect(transposeKeyIndex(7, -24)).toBe(7);
  });

  it('rounds to the nearest key', () => {
    expect(transposeKeyIndex(0, 2.4)).toBe(2);
    expect(transposeKeyIndex(0, -2.41)).toBe(10);
  });
});
