// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { autoEqTargetResponseDb, engineError, matchEngineToTarget } from './graphicEqMatch';
import { GRAPHIC_EQ_MAX_DB, GRAPHIC_EQ_MIN_DB, graphicEqResponseDb } from './graphicEqResponse';

// Real upstream profile: oratory1990 / Sennheiser HD 600 (FixedBandEQ.txt).
const HD600 = [6.9, 3.3, -1.1, -1.6, 0.6, -0.8, 0.1, -1, 3.9, -6.5];
const HD600_PREAMP = -7.5;

describe('autoEqTargetResponseDb', () => {
  it('is flat for flat gains and reaches the band gain at an AutoEQ band centre', () => {
    expect(autoEqTargetResponseDb(Array(10).fill(0), 1000)).toBe(0);
    const gains = Array(10).fill(0);
    gains[5] = 4;
    expect(autoEqTargetResponseDb(gains, 1000)).toBeCloseTo(4, 1);
  });
});

describe('matchEngineToTarget', () => {
  it('keeps a flat profile flat, with no preamp cut', () => {
    const match = matchEngineToTarget(Array(10).fill(0), 0);
    expect(match.bands).toEqual(Array(10).fill(0));
    expect(match.preampDb).toBe(0);
    expect(Object.is(match.preampDb, -0)).toBe(false);
    expect(match.maxErrorDb).toBeLessThan(0.01);
  });

  it('follows the target more closely than applying the gains one to one (real HD 600 profile)', () => {
    const raw = engineError(HD600, HD600);
    const match = matchEngineToTarget(HD600, HD600_PREAMP);
    expect(match.rmsErrorDb).toBeLessThan(raw.rmsDb * 0.75);
    expect(match.maxErrorDb).toBeLessThan(raw.maxDb * 0.75);
  });

  it('brings the two ends (shelf bands) towards the target', () => {
    const match = matchEngineToTarget(HD600, HD600_PREAMP);
    const gapAt = (bands: readonly number[], freq: number) =>
      Math.abs(graphicEqResponseDb(bands, freq) - autoEqTargetResponseDb(HD600, freq));
    expect(gapAt(match.bands, 31)).toBeLessThan(gapAt(HD600, 31));
    expect(gapAt(match.bands, 16000)).toBeLessThan(gapAt(HD600, 16000));
  });

  it('never leaves the engine range, and uses 0.1 dB steps', () => {
    const extreme = [-12, 12, -12, 12, -12, 12, -12, 12, -12, 12];
    for (const gains of [HD600, extreme, Array(10).fill(12), Array(10).fill(-24)]) {
      for (const gain of matchEngineToTarget(gains, -10).bands) {
        expect(gain).toBeGreaterThanOrEqual(GRAPHIC_EQ_MIN_DB);
        expect(gain).toBeLessThanOrEqual(GRAPHIC_EQ_MAX_DB);
        expect(Math.abs(gain * 10 - Math.round(gain * 10))).toBeLessThan(1e-9);
      }
    }
  });

  it('is never worse than the plain gains, for many profiles', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 60; i++) {
      const gains = Array.from({ length: 10 }, () => Math.round((random() * 20 - 10) * 10) / 10);
      const match = matchEngineToTarget(gains, -6);
      expect(match.rmsErrorDb).toBeLessThanOrEqual(engineError(gains, gains).rmsDb + 1e-9);
    }
  });

  it('chooses a preamp that keeps the loudest point of the result at or below 0 dB', () => {
    for (const gains of [HD600, [8, 6, 3, 1, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 2, 5, 8]]) {
      const match = matchEngineToTarget(gains, 0);
      const peak = Math.max(...match.result.map((p) => p.db));
      expect(match.preampDb).toBeLessThanOrEqual(0);
      expect(peak + match.preampDb).toBeLessThanOrEqual(0.06);
    }
  });

  it('never uses less headroom than the profile asks for', () => {
    const match = matchEngineToTarget(HD600, HD600_PREAMP);
    expect(match.preampDb).toBeLessThanOrEqual(HD600_PREAMP);
  });

  it('returns curves over the full audible range for drawing', () => {
    const match = matchEngineToTarget(HD600, HD600_PREAMP);
    expect(match.target).toHaveLength(match.result.length);
    expect(match.result[0].freq).toBeCloseTo(20, 5);
    expect(match.result.at(-1)?.freq).toBeCloseTo(20000, 2);
  });
});
