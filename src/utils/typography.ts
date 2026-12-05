/**
 * The user's text size. The base size is 16 px; every other text size moves by the same number of
 * pixels through `--font-delta` on <html> (see the `--text-*` tokens in `styles/theme.css`).
 * Spacing and icons do not follow it: that is what the UI scale setting is for.
 */

export const FONT_SIZE_KEY = 'auralune_font_size';
export const FONT_SIZE_DEFAULT = 16;
export const FONT_SIZE_MIN = 13;
export const FONT_SIZE_MAX = 20;

export function clampFontSize(px: number): number {
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(px)));
}

/** Parser for the saved value; `undefined` = not a number. */
export function parseFontSize(raw: string): number | undefined {
  const value = raw.trim() === '' ? Number.NaN : Number(raw);
  return Number.isFinite(value) ? clampFontSize(value) : undefined;
}

export function applyTypography(fontSize: number): void {
  document.documentElement.style.setProperty('--font-delta', `${fontSize - FONT_SIZE_DEFAULT}px`);
}

/** Applies the saved size before React mounts, so the first frame needs no resize. */
export function applyStoredTypography(): void {
  try {
    const saved = localStorage.getItem(FONT_SIZE_KEY);
    const parsed = saved === null ? undefined : parseFontSize(saved);
    if (parsed !== undefined) applyTypography(parsed);
  } catch {
    // localStorage unavailable: useThemeManager applies the default on mount.
  }
}

/**
 * Height of a fixed-height (virtualised) row that holds `textLines` lines of text. Rows grow with
 * larger text and keep their designed height with smaller text.
 */
export function growRowHeight(basePx: number, fontDelta: number, textLines: number): number {
  return basePx + Math.max(0, fontDelta) * textLines;
}
