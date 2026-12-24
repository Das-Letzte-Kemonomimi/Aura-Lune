/** How the music moves a scene, both 0 to 1. Every scene must look finished at 0. */
export interface AmbiencePulse {
  energy: number;
  /** Jumps up on a beat and fades out. */
  beat: number;
}

/** What a scene draws on. Everything but `ctx` and `rng` can change between two frames. */
export interface AmbienceStage {
  ctx: CanvasRenderingContext2D;
  /** Size in logical units; one unit is 2 CSS pixels. */
  width: number;
  height: number;
  /** Canvas pixels per unit, the scale to bake sprites at. */
  resolution: number;
  /** Particles relative to the count at 1080p; scenes read it through `countFor`. */
  density: number;
  /** Random numbers from 0 to 1. Scenes never call `Math.random`, so tests can repeat a scene. */
  rng: () => number;
  pulse: AmbiencePulse;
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
