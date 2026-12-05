import { afterEach, describe, expect, it } from 'vitest';
import { FONT_SIZE_KEY, UI_FONT_KEY, applyStoredTypography, applyTypography, applyUiFont, growRowHeight, parseFontSize } from './typography';

const delta = () => document.documentElement.style.getPropertyValue('--font-delta');

afterEach(() => {
  localStorage.clear();
  document.documentElement.style.removeProperty('--font-delta');
});

describe('typography', () => {
  it('clamps the saved size to the supported range', () => {
    expect(parseFontSize('18')).toBe(18);
    expect(parseFontSize('4')).toBe(13);
    expect(parseFontSize('99')).toBe(20);
    expect(parseFontSize('large')).toBeUndefined();
    expect(parseFontSize('')).toBeUndefined();
  });

  it('writes the difference from 16 px to the document', () => {
    applyTypography(18);
    expect(delta()).toBe('2px');
    applyTypography(13);
    expect(delta()).toBe('-3px');
  });

  it('applies the stored size before mount', () => {
    localStorage.setItem(FONT_SIZE_KEY, '20');
    applyStoredTypography();
    expect(delta()).toBe('4px');
  });

  it('grows fixed rows with larger text only', () => {
    expect(growRowHeight(84, 4, 3)).toBe(96);
    expect(growRowHeight(84, -3, 3)).toBe(84);
  });
});

describe('applyUiFont', () => {
  const family = () => document.documentElement.style.getPropertyValue('--font-sans');

  afterEach(() => document.documentElement.style.removeProperty('--font-sans'));

  it('puts the quoted family before the default stack', () => {
    applyUiFont('My "Odd" Font');
    expect(family().startsWith('"My \\"Odd\\" Font", \'Outfit Variable\'')).toBe(true);
  });

  it('removes the override for the default', () => {
    applyUiFont('Noto Sans');
    applyUiFont('');
    expect(family()).toBe('');
  });

  it('applies the stored family before mount', () => {
    localStorage.setItem(UI_FONT_KEY, 'Noto Sans');
    applyStoredTypography();
    expect(family()).toContain('"Noto Sans"');
  });
});
