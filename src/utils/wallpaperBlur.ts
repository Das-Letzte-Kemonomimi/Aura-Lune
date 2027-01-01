/** Below this many screen pixels of blur per picture pixel, the enlarged picture would look coarse. */
const SOFT_PX = 4;
const MAX_SHRINK = 4;

export interface WallpaperBlur {
  /** The picture is painted this many times smaller and enlarged by the compositor. */
  shrink: number;
  /** `blur()` radius for the smaller picture, in CSS px. */
  radius: number;
}

/**
 * How to paint a wallpaper blurred by `blur` px. A blurred picture has no fine detail, so it is
 * blurred at a fraction of its size, which costs a fraction of the time.
 *
 * `compositorIgnoresDensity`: WebKitGTK applied this blur in its compositor, in screen pixels
 * instead of CSS pixels. A painted blur follows the pixel ratio, so it is divided out here and the
 * wallpaper keeps the look the user chose.
 */
export function wallpaperBlur(blur: number, pixelRatio: number, compositorIgnoresDensity: boolean): WallpaperBlur {
  const radius = Math.max(0, blur) / (compositorIgnoresDensity ? pixelRatio : 1);
  const shrink = Math.min(MAX_SHRINK, Math.max(1, Math.floor((radius * pixelRatio) / SOFT_PX)));
  return { shrink, radius: radius / shrink };
}
