/** Small drawing helpers shared by the spectrum, ambience, waveform and meter canvases. */

export const TAU = Math.PI * 2;

export type Rgb = readonly [red: number, green: number, blue: number];

export const rgba = ([red, green, blue]: Rgb, alpha: number | string) => `rgba(${red}, ${green}, ${blue}, ${alpha})`;

/** Adds `[offset, colour]` stops to a gradient. */
export function withStops(
  gradient: CanvasGradient,
  stops: ReadonlyArray<readonly [offset: number, color: string]>,
): CanvasGradient {
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

/** Adds evenly spaced `colors` to a gradient. */
export function withColors(gradient: CanvasGradient, colors: readonly string[]): CanvasGradient {
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
  return gradient;
}

/**
 * An offscreen canvas of `width` × `height` device pixels. A plain `<canvas>`, not `OffscreenCanvas`,
 * for WebKitGTK.
 */
export function createLayer(width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This WebView has no 2D canvas');
  return ctx;
}

/** Draws `image` centred on `x`, `y`. */
export function stamp(
  ctx: CanvasRenderingContext2D,
  image: HTMLCanvasElement,
  x: number,
  y: number,
  halfWidth: number,
  halfHeight = halfWidth,
): void {
  ctx.drawImage(image, x - halfWidth, y - halfHeight, halfWidth * 2, halfHeight * 2);
}
