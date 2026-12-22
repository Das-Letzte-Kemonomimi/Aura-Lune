export const MEDIA_ORIGIN_UNIX = 'auralune-media://localhost';
export const MEDIA_ORIGIN_WINDOWS = 'https://auralune-media.localhost';

let mediaOriginOverride: string | null = null;

/** Overrides the active media protocol origin (populated from backend capabilities when available). */
export function setMediaOrigin(origin: string | null): void {
  mediaOriginOverride = origin ? origin.replace(/\/+$/, '') : null;
}

/** Returns the active custom media protocol origin for the current WebView host. */
export function getMediaOrigin(): string {
  if (mediaOriginOverride) return mediaOriginOverride;
  if (typeof window !== 'undefined' && window.location?.origin === 'https://tauri.localhost') {
    return MEDIA_ORIGIN_WINDOWS;
  }
  return MEDIA_ORIGIN_UNIX;
}

/** Whether a URL points to Aura-Lune's custom media protocol on Unix or Windows WebView2. */
export function isMediaProtocolUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return url.startsWith('auralune-media://') || url.startsWith(`${MEDIA_ORIGIN_WINDOWS}/`);
}

/** Builds a custom media protocol URL for a relative route such as `/audio/track/1`. */
export function buildMediaUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getMediaOrigin()}${normalized}`;
}

/**
 * Rewrites `s=` query parameter on `auralune-media` cover URLs so large views
 * (Player, BigScreen) request `768` px artwork while lists/tiles/dock keep `256` px.
 * External HTTPS URLs and data URIs pass through unchanged.
 */
export function coverUrlWithSize(
  url: string | null | undefined,
  size: 256 | 768,
): string | null {
  if (!url) return null;
  if (!isMediaProtocolUrl(url)) return url;
  return url.replace(/([?&]s=)(?:256|768)\b/, `$1${size}`);
}

const VIDEO_BACKGROUND_EXT_RE = /\.(mp4|webm)(?:$|[?#])/i;
const BACKGROUND_MEDIA_PATH_RE = /\.(png|jpe?g|webp|gif|mp4|webm)$/i;
const WINDOWS_DRIVE_URI_PATH_RE = /^\/([A-Za-z]:\/)/;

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
      const decoded = decodeURIComponent(new URL(trimmed).pathname);
      return decoded.replace(WINDOWS_DRIVE_URI_PATH_RE, '$1');
    } catch {
      // A broken % escape fails both ways: keep the text as typed rather than throw.
      try {
        return decodeURIComponent(withoutScheme).replace(WINDOWS_DRIVE_URI_PATH_RE, '$1');
      } catch {
        return withoutScheme.replace(WINDOWS_DRIVE_URI_PATH_RE, '$1');
      }
    }
  }
  return trimmed;
}
