import { describe, expect, it } from 'vitest';
import { BRIGHT_WALLPAPER_MIN_DIM, effectiveDim, meanLuma } from './wallpaperBrightness';

describe('wallpaper brightness', () => {
  it('averages the luma of all pixels and ignores alpha', () => {
    expect(meanLuma([255, 255, 255, 0, 0, 0, 0, 255])).toBeCloseTo(0.5);
    expect(meanLuma([])).toBe(0);
  });

  it('raises the dim of a bright picture to the readable minimum, never lowers it', () => {
    expect(effectiveDim(0.2, true)).toBe(BRIGHT_WALLPAPER_MIN_DIM);
    expect(effectiveDim(0.8, true)).toBe(0.8);
    expect(effectiveDim(0.2, false)).toBe(0.2);
  });
});
