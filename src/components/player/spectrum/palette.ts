/** Canvas colours of the visualizers (canvas paints need literal colours; theme tokens are for classNames). */

export const NEON = {
  cyan: '#06b6d4',
  purple: '#a855f7',
  pink: '#ff4d94',
  rose: '#f43f5e',
  amber: '#fbbf24',
  cream: '#fff7d6',
} as const;

/** Winamp classic analyzer, bottom → top. */
export const CLASSIC_ANALYZER_STOPS = ['#1ec31e', '#9be61e', '#e6e61e', '#e6961e', '#e61e1e'] as const;

/** Fire analyzer, base → tip of every bar. */
export const FIRE_STOPS = ['#3b0764', '#a855f7', '#ff4d94', '#fbbf24', '#fff7d6'] as const;

/** Spectrogram heat, silence → loudest. */
export const HEAT_STOPS = ['#05030a', '#2e0a4f', '#7a1fa2', '#ff4d94', '#fbbf24', '#fff7d6'] as const;

/** Inferno: brightness rises in even steps, so equal level differences look equal. Quiet → loud. */
export const INFERNO_STOPS = [
  '#000004', '#1b0c41', '#4a0c6b', '#781c6d', '#a52c60', '#cf4446', '#ed6925', '#fb9b06', '#f7d13d', '#fcffa4',
] as const;

function parseHex(hex: string): [number, number, number] {
  const v = Number.parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/**
 * `size` evenly spaced colours along the equally spaced `stops` (at least 2), packed as
 * RGB bytes for pixel writes (`ImageData`). Entry `i` is at `lut[i * 3 .. i * 3 + 2]`.
 */
export function buildRgbLut(stops: readonly string[], size: number): Uint8Array {
  const rgb = stops.map(parseHex);
  const lut = new Uint8Array(size * 3);
  for (let i = 0; i < size; i++) {
    const pos = (i / Math.max(1, size - 1)) * (rgb.length - 1);
    const k = Math.min(rgb.length - 2, Math.floor(pos));
    for (let ch = 0; ch < 3; ch++) lut[i * 3 + ch] = Math.round(rgb[k][ch] + (rgb[k + 1][ch] - rgb[k][ch]) * (pos - k));
  }
  return lut;
}

/** Like `buildRgbLut`, but as `rgb()` strings, so drawers need not format a colour per row or cell. */
export function buildColorLut(stops: readonly string[], size: number): string[] {
  const lut = buildRgbLut(stops, size);
  return Array.from({ length: size }, (_, i) => `rgb(${lut.subarray(i * 3, i * 3 + 3).join(', ')})`);
}
