/**
 * Rewrites `s=` query parameter on `auralune-media://` cover URLs so large views
 * (Player, BigScreen) request `768` px artwork while lists/tiles/dock keep `256` px.
 * External HTTPS URLs and data URIs pass through unchanged.
 */
export function coverUrlWithSize(
  url: string | null | undefined,
  size: 256 | 768,
): string | null {
  if (!url) return null;
  if (!url.startsWith('auralune-media://')) return url;
  return url.replace(/([?&]s=)(?:256|768)\b/, `$1${size}`);
}

const VIDEO_BACKGROUND_EXT_RE = /\.(mp4|webm)(?:$|[?#])/i;
const BACKGROUND_MEDIA_PATH_RE = /\.(png|jpe?g|webp|gif|mp4|webm)$/i;

/** Whether a background URL or data URI refers to an animated video rather than a still image. */
export function isVideoBackgroundRef(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return VIDEO_BACKGROUND_EXT_RE.test(trimmed) || trimmed.toLowerCase().startsWith('data:video/');
}

/** Whether a filesystem path has a supported custom background extension. */
export function isBackgroundMediaPath(filePath: string): boolean {
  return BACKGROUND_MEDIA_PATH_RE.test(filePath.trim());
}

/** Normalizes pasted local path strings (strips matching outer quotes and decodes `file://` URIs). */
export function normalizeLocalFilePathInput(raw: string): string {
  let trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (trimmed.startsWith('file://')) {
    const withoutScheme = trimmed.replace(/^file:\/\//, '');
    try {
      return decodeURIComponent(new URL(trimmed).pathname);
    } catch {
      // A broken % escape fails both ways: keep the text as typed rather than throw.
      try {
        return decodeURIComponent(withoutScheme);
      } catch {
        return withoutScheme;
      }
    }
  }
  return trimmed;
}
