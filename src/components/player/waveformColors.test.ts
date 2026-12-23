import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_WAVE_COLORS, parseRgb, resolveWaveColors } from './waveformColors';

describe('parseRgb', () => {
  it.each([
    ['#f43f5e', [244, 63, 94]],
    ['#0f8', [0, 255, 136]],
    ['rgb(1, 2, 3)', [1, 2, 3]],
    ['rgba(10, 20, 30, 0.5)', [10, 20, 30]],
  ])('reads %s', (text, expected) => {
    expect(parseRgb(text)).toEqual(expected);
  });

  it('returns null for a colour it cannot read', () => {
    expect(parseRgb('')).toBeNull();
    expect(parseRgb('color-mix(in srgb, red, blue)')).toBeNull();
  });
});

describe('resolveWaveColors', () => {
  const root = document.documentElement.style;
  afterEach(() => {
    for (const name of ['--accent-pink', '--accent-purple', '--accent-cyan']) root.removeProperty(name);
  });

  it('takes bass, mids and treble from the theme accents', () => {
    root.setProperty('--accent-pink', '#010203');
    root.setProperty('--accent-purple', '#040506');
    root.setProperty('--accent-cyan', '#070809');
    const colors = resolveWaveColors('var(--accent-pink)', '#ffffff', undefined);
    expect(colors.bands).toEqual({ low: [1, 2, 3], mid: [4, 5, 6], high: [7, 8, 9] });
    expect(colors.start).toBe('#010203');
    expect(colors.end).toBe('#ffffff');
  });

  it('falls back to the default colours without a theme', () => {
    expect(resolveWaveColors('var(--accent-pink)', undefined, undefined)).toEqual(DEFAULT_WAVE_COLORS);
  });
});
