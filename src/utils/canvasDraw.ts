/** Canvas drawing helpers shared by the visualisations. */

/** Returns the active CSS `zoom` factor on `<html>` (1 when unset or invalid). */
export function getDocumentZoom(): number {
  const zoom = Number.parseFloat(document.documentElement.style.zoom);
  return zoom > 0 ? zoom : 1;
}

/**
 * Converts viewport pointer coordinates (`clientX`, `clientY`) into `el`'s CSS layout space (`0 .. clientWidth/Height`).
 * Handles both browsers where `getBoundingClientRect()` is scaled by CSS `zoom` (Chromium/modern WebKit)
 * and browsers where `getBoundingClientRect()` stays unscaled while `clientX/Y` are in viewport space.
 */
export function clientPointToLocal(
  el: Element,
  clientX: number,
  clientY: number,
): { x: number; y: number; width: number; height: number } {
  const rect = el.getBoundingClientRect();
  const { clientWidth, clientHeight } = el;
  const size = { width: clientWidth || rect.width, height: clientHeight || rect.height };
  const zoom = getDocumentZoom();
  if (zoom === 1 || clientWidth === 0) return { x: clientX - rect.left, y: clientY - rect.top, ...size };

  const scaleX = rect.width / clientWidth;
  const scaleY = clientHeight > 0 ? rect.height / clientHeight : scaleX;
  const isRectZoomed = Math.abs(scaleX - zoom) < Math.abs(scaleX - 1);
  if (!isRectZoomed) return { x: clientX / zoom - rect.left, y: clientY / zoom - rect.top, ...size };
  return { x: (clientX - rect.left) / (scaleX || 1), y: (clientY - rect.top) / (scaleY || 1), ...size };
}

/** Clamps devicePixelRatio to a sensible range (memory and fill cost grow with its square). */
export function clampDpr(dpr: number, max = 2): number {
  if (!Number.isFinite(dpr) || dpr < 1) return 1;
  return Math.min(max, dpr);
}

/**
 * Canvas buffer size. It is rounded (not truncated): `canvas.width` is an integer, so with
 * a fractional DPR (1.25, 1.5) the comparison `canvas.width !== css * dpr` was always true and the buffer
 * was reallocated and cleared on every frame.
 */
export function computeBackingSize(cssWidth: number, cssHeight: number, dpr: number): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round(cssWidth * dpr)),
    height: Math.max(1, Math.round(cssHeight * dpr)),
  };
}

/** Gradient cache (e.g. by rounded bar length). Clear it when the size/DPR/theme changes. */
export class GradientCache {
  private readonly map = new Map<string, CanvasGradient>();
  private readonly maxEntries: number;

  constructor(maxEntries = 256) {
    this.maxEntries = maxEntries;
  }

  get(key: string, create: () => CanvasGradient): CanvasGradient {
    const hit = this.map.get(key);
    if (hit) return hit;
    // Unbounded growth (e.g. many different heights): start over once the limit is exceeded.
    if (this.map.size >= this.maxEntries) this.map.clear();
    const gradient = create();
    this.map.set(key, gradient);
    return gradient;
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

/**
 * Adds a rounded rectangle to the current path. Uses `ctx.roundRect`, and when it is missing
 * (older WebKitGTK) a manual path made of arcs, instead of throwing in the drawing loop.
 */
export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | number[] = 0,
): void {
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radii);
    return;
  }
  // Missing radii repeat as in CSS: top right, bottom right and bottom left fall back to their opposites.
  const limit = Math.max(0, Math.min(Math.abs(w), Math.abs(h)) / 2);
  const [r0 = 0, r1 = r0, r2 = r0, r3 = r1] = typeof radii === 'number' ? [radii] : radii;
  const [tl, tr, br, bl] = [r0, r1, r2, r3].map((radius) => Math.min(Math.max(0, radius), limit));
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}
