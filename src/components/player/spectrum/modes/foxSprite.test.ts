// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FOX_COLS, FOX_GROUND, FOX_INK, FOX_ROWS, rasterizeFox, type FoxPose } from './foxSprite';

const draw = (pose: Partial<FoxPose>) => {
  const grid = new Uint8Array(FOX_COLS * FOX_ROWS);
  rasterizeFox({ stride: 0, air: 0, rise: 0, ...pose }, grid);
  return grid;
};
const STRIDES = Array.from({ length: 24 }, (_, i) => i / 24);
const LEAPS = [1, 0.5, 0, -0.5, -1];
const poses = [...STRIDES.map((stride) => draw({ stride })), ...STRIDES.flatMap((stride) => LEAPS.map((rise) => draw({ stride, air: 1, rise })))];

describe('rasterizeFox', () => {
  it('closes the outline around the coat in every pose, so nothing is cut off at the edge', () => {
    for (const grid of poses) {
      grid.forEach((ink, i) => {
        if (ink !== FOX_INK.light && ink !== FOX_INK.shade) return;
        for (const next of [i - 1, i + 1, i - FOX_COLS, i + FOX_COLS]) expect(grid[next]).toBeGreaterThan(0);
        const x = i % FOX_COLS;
        expect(x > 1 && x < FOX_COLS - 2).toBe(true);
      });
    }
  });

  it('never sinks below the ground while galloping', () => {
    for (const stride of STRIDES) {
      const lowest = draw({ stride }).findLastIndex((ink) => ink === FOX_INK.light || ink === FOX_INK.shade);
      expect(Math.floor(lowest / FOX_COLS)).toBeLessThanOrEqual(FOX_GROUND);
    }
  });

  it('changes only a little from one step to the next, including the wrap to a new gallop', () => {
    const drawn = STRIDES.map((stride) => draw({ stride }));
    drawn.forEach((grid, i) => {
      const next = drawn[(i + 1) % drawn.length];
      const size = grid.filter((ink) => ink > 0).length;
      const changed = grid.filter((ink, cell) => ink > 0 !== next[cell] > 0).length;
      expect(changed / size).toBeLessThan(0.3);
    });
  });
});
