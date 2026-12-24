import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../../utils/seededRandom';
import { createScatter, DEPTH_LAYERS, layerCount, windAt, wrap } from './motion';

const TEN_MINUTES = 10 * 60 * 60;

describe('windAt', () => {
  const samples = Array.from({ length: TEN_MINUTES }, (_, t) => windAt(t, 100));

  it('blows to both sides and changes smoothly', () => {
    expect(Math.min(...samples)).toBeLessThan(-0.4);
    expect(Math.max(...samples)).toBeLessThan(2.2);
    const largestStep = samples.reduce((max, wind, t) => (t ? Math.max(max, Math.abs(wind - samples[t - 1])) : 0), 0);
    expect(largestStep).toBeLessThan(0.05);
  });

  it('has gusts now and then, not all the time', () => {
    const gusty = samples.filter((wind) => wind > 0.8).length / samples.length;
    expect(gusty).toBeGreaterThan(0.005);
    expect(gusty).toBeLessThan(0.2);
  });

  it('reaches the top of the window before the bottom', () => {
    expect(windAt(1000 + 540 * 0.17, 540)).toBeCloseTo(windAt(1000, 0));
  });
});

describe('depth layers', () => {
  it('share out every particle at any count', () => {
    for (let count = 0; count <= 260; count += 1) {
      const counts = DEPTH_LAYERS.map((layer) => layerCount(count, layer));
      expect(counts.reduce((sum, n) => sum + n, 0)).toBe(count);
      expect(Math.min(...counts)).toBeGreaterThanOrEqual(0);
    }
  });

  it('puts half far away and few up close', () => {
    expect(DEPTH_LAYERS.map((layer) => layerCount(100, layer))).toEqual([50, 38, 12]);
  });
});

describe('wrap', () => {
  it('leaves a coordinate inside the window and its margin alone', () => {
    expect(wrap(50, 100, 10)).toBeCloseTo(50);
    expect(wrap(-9, 100, 10)).toBeCloseTo(-9);
    expect(wrap(109, 100, 10)).toBeCloseTo(109);
  });

  it('brings one that left back in at the other side', () => {
    expect(wrap(112, 100, 10)).toBeCloseTo(-8);
    expect(wrap(-12, 100, 10)).toBeCloseTo(108);
  });

  it('keeps particles apart when the window got much smaller', () => {
    const xs = [400, 430, 460, 490].map((x) => wrap(x, 100, 10));
    expect(new Set(xs.map(Math.round)).size).toBe(4);
    for (const x of xs) expect(x).toBeGreaterThanOrEqual(-10);
    for (const x of xs) expect(x).toBeLessThanOrEqual(110);
  });
});

describe('createScatter', () => {
  it.each([12, 24, 48])('covers the whole window with the first %i particles', (count) => {
    for (let seed = 0; seed < 20; seed += 1) {
      const scatter = createScatter(mulberry32(seed));
      const perQuarter = [0, 0, 0, 0];
      for (let i = 0; i < count; i += 1) {
        const { x, y } = scatter(i, 960, 540);
        perQuarter[(x < 480 ? 0 : 1) + (y < 270 ? 0 : 2)] += 1;
      }
      expect(Math.min(...perQuarter)).toBeGreaterThanOrEqual(count / 8);
    }
  });
});
