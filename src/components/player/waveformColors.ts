/** Colours of the waveform, taken from the theme (a canvas needs literal colours, not CSS variables). */

export type Rgb = readonly [number, number, number];

/** What bass, mids and treble look like. */
export interface BandPalette {
  low: Rgb;
  mid: Rgb;
  high: Rgb;
}

export interface WaveColors {
  start: string;
  end: string;
  unplayed: string;
  /** The A-B loop. */
  loop: string;
  /** Bookmarks. */
  marks: string;
  bands: BandPalette;
}

export const DEFAULT_WAVE_COLORS: WaveColors = {
  start: '#f43f5e',
  end: '#a855f7',
  unplayed: 'rgba(255, 255, 255, 0.36)',
  loop: '#06b6d4',
  marks: '#f59e0b',
  bands: { low: [244, 63, 94], mid: [168, 85, 247], high: [6, 182, 212] },
};

/** Reads `#rgb`, `#rrggbb` and `rgb()` / `rgba()` (opacity ignored); null for anything else. */
export function parseRgb(color: string): Rgb | null {
  const text = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    const value = Number.parseInt(full, 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  }
  const parts = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(text);
  return parts ? [Number(parts[1]), Number(parts[2]), Number(parts[3])] : null;
}

export function rgba([r, g, b]: Rgb, alpha: number): string {
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * The value of a `var(--x)` colour, or the colour itself. `fallback` for one that cannot be read:
 * a canvas gradient throws on an invalid colour.
 */
function resolveCssColor(color: string | undefined, fallback: string, root: CSSStyleDeclaration): string {
  if (!color) return fallback;
  const name = /^var\((--[\w-]+)\)$/.exec(color.trim())?.[1];
  const value = name ? root.getPropertyValue(name).trim() : color.trim();
  return parseRgb(value) ? value : fallback;
}

/** Resolves the wave's colours against the active theme. */
export function resolveWaveColors(start: string | undefined, end: string | undefined, unplayed: string | undefined): WaveColors {
  const root = getComputedStyle(document.documentElement);
  const fallback = DEFAULT_WAVE_COLORS;
  const band = (token: string, key: keyof BandPalette) =>
    parseRgb(root.getPropertyValue(token)) ?? fallback.bands[key];
  return {
    start: resolveCssColor(start, fallback.start, root),
    end: resolveCssColor(end, fallback.end, root),
    unplayed: resolveCssColor(unplayed, fallback.unplayed, root),
    loop: resolveCssColor('var(--accent-cyan)', fallback.loop, root),
    marks: resolveCssColor('var(--accent-amber)', fallback.marks, root),
    bands: {
      low: band('--accent-pink', 'low'),
      mid: band('--accent-purple', 'mid'),
      high: band('--accent-cyan', 'high'),
    },
  };
}
