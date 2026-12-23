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
 * `size` evenly spaced `rgb()` strings along the colour `stops` (equally spaced), built once so the
 * drawers pick a ready string per row or cell instead of formatting colours every frame.
 */
export function buildColorLut(stops: readonly string[], size: number): string[] {
  const rgb = stops.map(parseHex);
  const lut: string[] = [];
  if (size <= 0 || rgb.length === 0) return lut;
  for (let i = 0; i < size; i++) {
    const t = size === 1 ? 0 : i / (size - 1);
    const pos = t * (rgb.length - 1);
    const k = Math.min(rgb.length - 2, Math.floor(pos));
    if (k < 0) {
      lut.push(`rgb(${rgb[0][0]}, ${rgb[0][1]}, ${rgb[0][2]})`);
      continue;
    }
    const f = pos - k;
    const [a, b] = [rgb[k], rgb[k + 1]];
    const r = Math.round(a[0] + (b[0] - a[0]) * f);
    const g = Math.round(a[1] + (b[1] - a[1]) * f);
    const bl = Math.round(a[2] + (b[2] - a[2]) * f);
    lut.push(`rgb(${r}, ${g}, ${bl})`);
  }
  return lut;
}

/**
 * Like `buildColorLut`, but packed as `size` × RGB bytes for pixel writes (`ImageData`), where colour
 * strings are no use. Entry `i` is at `lut[i * 3 .. i * 3 + 2]`.
 */
export function buildRgbLut(stops: readonly string[], size: number): Uint8Array {
  const rgb = stops.map(parseHex);
  const lut = new Uint8Array(Math.max(0, size) * 3);
  if (size <= 0 || rgb.length === 0) return lut;
  for (let i = 0; i < size; i++) {
    const pos = (size === 1 ? 0 : i / (size - 1)) * (rgb.length - 1);
    const k = Math.max(0, Math.min(rgb.length - 2, Math.floor(pos)));
    const f = rgb.length === 1 ? 0 : pos - k;
    const a = rgb[k];
    const b = rgb[Math.min(rgb.length - 1, k + 1)];
    for (let ch = 0; ch < 3; ch++) lut[i * 3 + ch] = Math.round(a[ch] + (b[ch] - a[ch]) * f);
  }
  return lut;
}

/** Adds evenly spaced `stops` to a gradient. */
export function addStops(gradient: CanvasGradient, stops: readonly string[]): CanvasGradient {
  const last = Math.max(1, stops.length - 1);
  stops.forEach((color, i) => gradient.addColorStop(i / last, color));
  return gradient;
}
