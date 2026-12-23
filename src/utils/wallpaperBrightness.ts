/** Mean luma (0–1) above which a wallpaper counts as bright. */
const BRIGHT_LUMA = 0.55;
/** Least dimming that keeps text readable over a bright wallpaper. */
export const BRIGHT_WALLPAPER_MIN_DIM = 0.62;
/** The picture is averaged from a thumbnail of this many pixels per side. */
const SAMPLE_SIZE = 24;

/** Mean luma (0–1, Rec. 709 weights) of RGBA pixels. */
export function meanLuma(rgba: ArrayLike<number>): number {
  const pixels = Math.floor(rgba.length / 4);
  if (pixels === 0) return 0;
  let sum = 0;
  for (let i = 0; i < pixels * 4; i += 4) {
    sum += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
  }
  return sum / (pixels * 255);
}

/**
 * Whether the picture behind `url` is bright. Unreadable pictures (a failed load, a canvas the
 * browser will not hand back) count as dark, so the listener's own dim setting stands.
 */
export async function isBrightPicture(url: string): Promise<boolean> {
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE_SIZE;
    canvas.height = SAMPLE_SIZE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    return meanLuma(ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data) > BRIGHT_LUMA;
  } catch {
    return false;
  }
}

/** The dimming actually used for a wallpaper: a bright one never goes below the readable minimum. */
export function effectiveDim(dim: number, isBright: boolean): number {
  return isBright ? Math.max(dim, BRIGHT_WALLPAPER_MIN_DIM) : dim;
}
