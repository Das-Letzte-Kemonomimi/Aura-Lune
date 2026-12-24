import { describe, expect, it, vi } from 'vitest';
import { countFor, coverageFor, densityFor, growPool, resolutionFor, type AmbienceDetail } from './detail';

const pixels = (detail: AmbienceDetail, width: number, height: number, dpr: number) =>
  (width / 2) * (height / 2) * resolutionFor(detail, width, height, dpr) ** 2;

describe('resolutionFor', () => {
  it.each([
    ['light', 600_000],
    ['balanced', 2_100_000],
    ['rich', 2_600_000],
  ] as const)('keeps %s within its pixel budget on a large HiDPI screen', (detail, budget) => {
    expect(pixels(detail, 2560, 1440, 2)).toBeCloseTo(budget, 0);
  });

  it('never draws more pixels than the screen has', () => {
    expect(resolutionFor('rich', 880, 560, 1)).toBe(2);
    expect(resolutionFor('rich', 880, 560, 1.25)).toBe(2.5);
  });

  it('copes with a window that has no size yet', () => {
    expect(resolutionFor('balanced', 0, 0, 1)).toBe(2);
  });
});

describe('particle counts', () => {
  const count = (detail: AmbienceDetail, width: number, height: number) =>
    countFor({ density: densityFor(detail, width, height) }, 60);

  it('shows the base count at 1080p and follows the detail level', () => {
    expect(count('balanced', 960, 540)).toBe(60);
    expect(count('light', 960, 540)).toBe(36);
    expect(count('rich', 960, 540)).toBe(90);
  });

  it('follows the window area within limits', () => {
    expect(count('balanced', 960, 405)).toBe(45);
    expect(count('balanced', 100, 100)).toBe(30);
    expect(count('balanced', 5000, 5000)).toBe(96);
  });

  it('never goes over 2.5 times the base count', () => {
    expect(count('rich', 5000, 5000)).toBeLessThanOrEqual(150);
    expect(countFor({ density: 9 }, 60)).toBe(150);
  });
});

describe('coverageFor', () => {
  it.each([[440, 280], [960, 540], [1920, 1080]])('fills a %i×%i window unless detail or drawing time is short', (width, height) => {
    const coverage = (density: number) => coverageFor({ density, width, height });
    expect(coverage(densityFor('balanced', width, height))).toBe(1);
    expect(coverage(densityFor('rich', width, height))).toBe(1);
    expect(coverage(densityFor('light', width, height))).toBeCloseTo(0.6);
    expect(coverage(densityFor('balanced', width, height) * 0.4)).toBeCloseTo(0.4);
  });
});

describe('growPool', () => {
  it('adds what is missing and keeps the particles it has', () => {
    let next = 0;
    const create = vi.fn(() => next++);
    const pool: number[] = [];
    expect(growPool(pool, 3, create)).toBe(3);
    expect(growPool(pool, 2, create)).toBe(2);
    expect(growPool(pool, 4, create)).toBe(4);
    expect(pool).toEqual([0, 1, 2, 3]);
    expect(create).toHaveBeenCalledTimes(4);
  });
});
