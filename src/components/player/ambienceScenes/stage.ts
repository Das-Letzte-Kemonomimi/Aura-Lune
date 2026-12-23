/** What a scene draws on. The size changes with the window. */
export interface AmbienceStage {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
}

/** Advances a scene and draws one frame; `k` = elapsed time in 60 Hz frames. */
export type AmbienceScene = (k: number) => void;

/**
 * Radial glow sprite (colour → transparent), rendered once and blitted with `drawImage` instead of
 * a per-particle `shadowBlur` (a Gaussian blur per draw call).
 */
function createGlowSprite(color: string, size = 64): HTMLCanvasElement | null {
  const sprite = document.createElement('canvas');
  sprite.width = size;
  sprite.height = size;
  const ctx = sprite.getContext('2d');
  if (!ctx) return null;
  const r = size / 2;
  const grad = ctx.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, color);
  grad.addColorStop(0.35, color);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return sprite;
}

/** Draws soft glows from one sprite per colour. */
export function glowPainter(ctx: CanvasRenderingContext2D) {
  const sprites = new Map<string, HTMLCanvasElement | null>();
  return (color: string, x: number, y: number, radius: number) => {
    if (!sprites.has(color)) sprites.set(color, createGlowSprite(color));
    const sprite = sprites.get(color);
    if (sprite) ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
  };
}
