import type { AlbumRecord } from '../../types/library';
import { coverUrlWithSize } from '../../utils/mediaUrl';
import { isOwnCoverUrl } from '../../utils/trackCover';

export interface ResolveMosaicCoversInput {
  coverUrls?: readonly string[];
  coverAlbumIds?: readonly number[];
  customCoverUrl?: string | null;
  albumsById?: ReadonlyMap<number, AlbumRecord>;
  highRes?: boolean;
  /** Addresses that could not be loaded. The next covers take their place. */
  failed?: ReadonlySet<string>;
}

/**
 * Resolves up to 4 deduplicated cover URLs for a playlist square mosaic, preferring live album
 * artwork when `albumsById` is available and applying `highRes` only for single-image layouts.
 */
export function resolveMosaicCovers({
  coverUrls = [],
  coverAlbumIds = [],
  customCoverUrl,
  albumsById,
  highRes = false,
  failed,
}: ResolveMosaicCoversInput): string[] {
  if (customCoverUrl && customCoverUrl.trim().length > 0 && !failed?.has(customCoverUrl)) {
    const resolved = highRes ? coverUrlWithSize(customCoverUrl, 768) ?? customCoverUrl : customCoverUrl;
    return [resolved];
  }

  const resolved: string[] = [];
  const seen = new Set<string>();
  const count = Math.max(coverUrls.length, coverAlbumIds.length);

  for (let i = 0; i < count && resolved.length < 4; i++) {
    const albumId = coverAlbumIds[i];
    const album = albumId !== undefined ? albumsById?.get(albumId) : undefined;
    const liveCover = album?.is_placeholder || isOwnCoverUrl(coverUrls[i]) ? undefined : album?.cover_path;
    const candidate = (liveCover && liveCover.trim()) || coverUrls[i]?.trim();
    if (!candidate || seen.has(candidate) || failed?.has(candidate)) continue;
    seen.add(candidate);
    resolved.push(candidate);
  }

  if (resolved.length === 1 && highRes) {
    const upgraded = coverUrlWithSize(resolved[0], 768);
    if (upgraded) resolved[0] = upgraded;
  }

  return resolved;
}
