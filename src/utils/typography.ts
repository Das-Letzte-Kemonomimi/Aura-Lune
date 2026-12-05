/**
 * The user's text size and UI font.
 *
 * The base size is 16 px; every other text size moves by the same number of
 * pixels through `--font-delta` on <html> (see the `--text-*` tokens in `styles/theme.css`).
 * Spacing and icons do not follow it: that is what the UI scale setting is for.
 *
 * A picked font replaces the UI text font (`--font-sans`) only; monospace readouts stay.
 */

export const FONT_SIZE_KEY = 'auralune_font_size';
export const FONT_SIZE_DEFAULT = 16;
export const FONT_SIZE_MIN = 13;
export const FONT_SIZE_MAX = 20;

/** Installed family used for UI text; empty = the bundled default. */
export const UI_FONT_KEY = 'auralune_ui_font';
/** Mirrors `--font-sans` in `styles/theme.css`; it takes over when the picked font is gone. */
const DEFAULT_FONT_STACK =
  "'Outfit Variable', 'Outfit', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

export function applyUiFont(family: string): void {
  const style = document.documentElement.style;
  if (!family) {
    style.removeProperty('--font-sans');
    return;
  }
  const escaped = family.replace(/["\\]/g, '\\$&');
  style.setProperty('--font-sans', `"${escaped}", ${DEFAULT_FONT_STACK}`);
}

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

/** Applies the saved size and font before React mounts, so the first frame needs no restyle. */
export function applyStoredTypography(): void {
  try {
    const saved = localStorage.getItem(FONT_SIZE_KEY);
    const parsed = saved === null ? undefined : parseFontSize(saved);
    if (parsed !== undefined) applyTypography(parsed);
    applyUiFont(localStorage.getItem(UI_FONT_KEY) ?? '');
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
