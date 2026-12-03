// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  calendarCells,
  collapseSmall,
  intensityLevel,
  maxOf,
  normalize,
  parseCamelot,
  polarToCartesian,
  ringSegmentPath,
  sliceAngles,
  sparklineGeometry,
  weekdayOf,
} from './scale';

describe('normalize and intensity', () => {
  it('scales to the maximum and survives all zeros', () => {
    expect(normalize([1, 2, 4])).toEqual([0.25, 0.5, 1]);
    expect(normalize([0, 0])).toEqual([0, 0]);
    expect(normalize([])).toEqual([]);
    expect(maxOf([3, -1, 2])).toBe(3);
  });

  it('gives an empty cell level 0 and any positive cell at least level 1', () => {
    expect(intensityLevel(0, 10)).toBe(0);
    expect(intensityLevel(0.001, 10)).toBe(1);
    expect(intensityLevel(5, 10)).toBe(2);
    expect(intensityLevel(10, 10)).toBe(4);
    expect(intensityLevel(20, 10)).toBe(4);
    expect(intensityLevel(5, 0)).toBe(0);
  });
});

describe('polar geometry', () => {
  it('puts 0 degrees at 12 o clock and 90 degrees at 3 o clock', () => {
    const top = polarToCartesian(50, 50, 10, 0);
    expect([Math.round(top.x), Math.round(top.y)]).toEqual([50, 40]);
    const right = polarToCartesian(50, 50, 10, 90);
    expect([Math.round(right.x), Math.round(right.y)]).toEqual([60, 50]);
  });

  it('builds a closed ring segment and flags large arcs', () => {
    const small = ringSegmentPath(50, 50, 20, 40, 0, 90);
    expect(small.startsWith('M ')).toBe(true);
    expect(small.endsWith('Z')).toBe(true);
    expect(small).toContain(' 0 0 1 ');
    expect(ringSegmentPath(50, 50, 20, 40, 0, 270)).toContain(' 0 1 1 ');
  });

  it('keeps a full circle drawable', () => {
    expect(ringSegmentPath(50, 50, 20, 40, 0, 360)).not.toContain('NaN');
  });
});

describe('sliceAngles', () => {
  it('splits a circle in proportion and skips empty values', () => {
    const slices = sliceAngles([1, 0, 3]);
    expect(slices.map((s) => s.index)).toEqual([0, 2]);
    expect(slices[0]).toMatchObject({ startDeg: 0, endDeg: 90, fraction: 0.25 });
    expect(slices[1]).toMatchObject({ startDeg: 90, endDeg: 360 });
  });

  it('is empty when there is nothing to show', () => {
    expect(sliceAngles([0, 0])).toEqual([]);
    expect(sliceAngles([])).toEqual([]);
  });
});

describe('sparklineGeometry', () => {
  it('starts the Y axis at zero and spreads points evenly', () => {
    const { coords, points } = sparklineGeometry([0, 5, 10], 104, 54, 2);
    expect(coords.map((c) => c.x)).toEqual([2, 52, 102]);
    expect(coords.map((c) => c.y)).toEqual([52, 27, 2]);
    expect(points).toBe('2,52 52,27 102,2');
  });

  it('handles a single point, an empty series and all zeros', () => {
    expect(sparklineGeometry([4], 100, 50).coords).toHaveLength(1);
    expect(sparklineGeometry([], 100, 50)).toMatchObject({ points: '', area: '', coords: [] });
    expect(sparklineGeometry([0, 0], 100, 50).coords.every((c) => c.y === 48)).toBe(true);
  });
});

describe('calendar layout', () => {
  it('knows the weekday, Monday first', () => {
    expect(weekdayOf('2024-03-04')).toBe(0);
    expect(weekdayOf('2024-03-10')).toBe(6);
  });

  it('starts a new column every Monday and keeps the first partial week', () => {
    const cells = calendarCells('2024-03-06', '2024-03-12');
    expect(cells.map((c) => [c.date, c.col, c.row])).toEqual([
      ['2024-03-06', 0, 2],
      ['2024-03-07', 0, 3],
      ['2024-03-08', 0, 4],
      ['2024-03-09', 0, 5],
      ['2024-03-10', 0, 6],
      ['2024-03-11', 1, 0],
      ['2024-03-12', 1, 1],
    ]);
  });

  it('crosses a leap day and rejects bad ranges', () => {
    expect(calendarCells('2024-02-28', '2024-03-01').map((c) => c.date)).toEqual([
      '2024-02-28',
      '2024-02-29',
      '2024-03-01',
    ]);
    expect(calendarCells('2024-03-02', '2024-03-01')).toEqual([]);
    expect(calendarCells('nope', '2024-03-01')).toEqual([]);
  });
});

describe('parseCamelot', () => {
  it('reads valid keys case-insensitively', () => {
    expect(parseCamelot('8B')).toEqual({ number: 8, letter: 'B' });
    expect(parseCamelot(' 12a ')).toEqual({ number: 12, letter: 'A' });
  });

  it('rejects everything else', () => {
    for (const bad of ['0A', '13B', '8C', 'C major', '', '8']) expect(parseCamelot(bad)).toBeNull();
  });
});

describe('collapseSmall', () => {
  const data = [
    { label: 'A', value: 50 },
    { label: 'B', value: 5 },
    { label: 'C', value: 30 },
    { label: 'D', value: 10 },
    { label: 'E', value: 0 },
  ];

  it('leaves a short list alone and drops empty entries', () => {
    const { items, hasOther } = collapseSmall(data, 4, 'Other');
    expect(hasOther).toBe(false);
    expect(items.map((i) => i.label)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('keeps the largest entries in their original order and sums the rest at the end', () => {
    const { items, hasOther } = collapseSmall(data, 2, 'Other');
    expect(hasOther).toBe(true);
    expect(items).toEqual([
      { label: 'A', value: 50 },
      { label: 'C', value: 30 },
      { label: 'Other', value: 15 },
    ]);
  });

  it('keeps the name of a lone leftover entry', () => {
    const { items, hasOther } = collapseSmall(data, 3, 'Other');
    expect(hasOther).toBe(true);
    expect(items.map((i) => i.label)).toEqual(['A', 'C', 'D', 'B']);
  });

  it('merges an outside remainder into "other", even for a short list', () => {
    expect(collapseSmall(data, 4, 'Other', 7).items.at(-1)).toEqual({ label: 'Other', value: 7 });
    expect(collapseSmall(data, 3, 'Other', 7).items.at(-1)).toEqual({ label: 'Other', value: 12 });
  });
});
