// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  VU_PEAK_FALL_PER_SEC,
  VU_REFERENCE_DBFS,
  calcDb,
  isVuSettled,
  stepVuChannel,
  vuDeflection,
  type VuChannelState,
} from './vuMeterMath';

describe('calcDb (locks the dial scale)', () => {
  it('maps the printed scale marks to their dB values', () => {
    expect(calcDb(0.26)).toBe('-10.0 dB');
    expect(calcDb(0.44)).toBe('-7.0 dB');
    expect(calcDb(0.6)).toBe('-5.0 dB');
    expect(calcDb(0.72)).toBe('-3.0 dB');
    expect(calcDb(0.8)).toBe('0.0 dB');
    expect(calcDb(0.9)).toBe('+1.0 dB');
    expect(calcDb(1.0)).toBe('+3.0 dB');
  });

  it('interpolates between marks and handles the extremes', () => {
    expect(calcDb(0.35)).toBe('-8.5 dB'); // halfway between -10 and -7
    expect(calcDb(0.0)).toBe('-∞ dB');
    expect(calcDb(1.05)).toBe('+3.8 dB');
    expect(calcDb(2)).toBe('+3.8 dB');
  });
});

describe('vuDeflection', () => {
  const amplitude = (dbfs: number) => Math.pow(10, dbfs / 20);

  it('puts the needle on the printed mark of the level', () => {
    for (const db of [-10, -7, -5, -3]) {
      expect(calcDb(vuDeflection(amplitude(VU_REFERENCE_DBFS + db), 1))).toBe(`${db}.0 dB`);
    }
    expect(calcDb(vuDeflection(amplitude(VU_REFERENCE_DBFS), 1))).toBe('0.0 dB');
    expect(calcDb(vuDeflection(amplitude(VU_REFERENCE_DBFS + 3), 1))).toBe('+3.0 dB');
  });

  it('rests below the scale and stops above it', () => {
    expect(vuDeflection(0, 1)).toBe(0);
    expect(vuDeflection(1, 0)).toBe(0);
    expect(vuDeflection(amplitude(-40), 1)).toBe(0);
    expect(vuDeflection(1, 1)).toBe(1.05);
  });

  it('lowers the reading by 6 dB at half the volume', () => {
    expect(vuDeflection(0.2, 0.5)).toBeCloseTo(vuDeflection(0.1, 1), 10);
  });
});

describe('stepVuChannel ballistics', () => {
  const run = (start: VuChannelState, raw: number, seconds: number, dt: number) => {
    let s = start;
    for (let t = 0; t < seconds - 1e-9; t += dt) s = stepVuChannel(s, raw, dt);
    return s;
  };

  it('covers 99 % of a step in 300 ms, up and down', () => {
    const up = run({ level: 0, peak: 0 }, 1, 0.3, 1 / 60);
    const down = run({ level: 1, peak: 1 }, 0, 0.3, 1 / 60);
    expect(up.level).toBeCloseTo(0.99, 6);
    expect(down.level).toBeCloseTo(0.01, 6);
  });

  it('is frame-rate independent', () => {
    const a = run({ level: 0, peak: 0 }, 0.9, 0.3, 1 / 60);
    const b = run({ level: 0, peak: 0 }, 0.9, 0.3, 1 / 120);
    expect(b.level).toBeCloseTo(a.level, 6);
  });

  it('holds the peak and lets it fall at the configured rate', () => {
    let s: VuChannelState = { level: 0, peak: 0 };
    s = stepVuChannel(s, 1, 0.5); // high level => peak = level
    expect(s.peak).toBe(s.level);
    const peak0 = s.peak;
    s = stepVuChannel({ level: 0, peak: peak0 }, 0, 0.1);
    expect(s.peak).toBeCloseTo(peak0 - VU_PEAK_FALL_PER_SEC * 0.1, 6);
  });

  it('reports settled only when stopped and both level and peak are ~0', () => {
    expect(isVuSettled({ level: 0, peak: 0 }, false)).toBe(true);
    expect(isVuSettled({ level: 0, peak: 0 }, true)).toBe(false);
    expect(isVuSettled({ level: 0.2, peak: 0.2 }, false)).toBe(false);
  });
});
