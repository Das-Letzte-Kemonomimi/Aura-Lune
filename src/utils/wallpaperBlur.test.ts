import { describe, expect, it } from 'vitest';
import { wallpaperBlur } from './wallpaperBlur';

describe('wallpaperBlur', () => {
  it('paints a strong blur on a smaller picture, with the same radius once enlarged', () => {
    const { shrink, radius } = wallpaperBlur(8, 1, true);
    expect(shrink).toBe(2);
    expect(shrink * radius).toBe(8);
    expect(wallpaperBlur(30, 1, true).shrink).toBe(4);
  });

  it('keeps a weak blur at full size, where a smaller picture would look coarse', () => {
    expect(wallpaperBlur(3, 1, true)).toEqual({ shrink: 1, radius: 3 });
  });

  it('keeps the WebKitGTK look on a HiDPI screen: the same number of screen pixels', () => {
    const { shrink, radius } = wallpaperBlur(8, 2, true);
    expect(shrink * radius * 2).toBe(8);
  });

  it('leaves the radius in CSS pixels for other engines', () => {
    const { shrink, radius } = wallpaperBlur(8, 2, false);
    expect(shrink * radius).toBe(8);
  });

  it('takes 0 and negative values as no blur', () => {
    expect(wallpaperBlur(0, 2, true)).toEqual({ shrink: 1, radius: 0 });
    expect(wallpaperBlur(-3, 1, true)).toEqual({ shrink: 1, radius: 0 });
  });
});
