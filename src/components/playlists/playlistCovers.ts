import type { AlbumRecord } from '../../types/library';
import { coverUrlWithSize } from '../../utils/mediaUrl';
import { isOwnCoverUrl } from '../../utils/trackCover';

interface ResolveMosaicCoversInput {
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
  const inSize = (url: string) => (highRes ? (coverUrlWithSize(url, 768) ?? url) : url);
  if (customCoverUrl?.trim() && !failed?.has(customCoverUrl)) return [inSize(customCoverUrl)];

  const coverAt = (index: number): string | undefined => {
    const url = coverUrls.at(index);
    const albumId = coverAlbumIds.at(index);
    const album = albumId === undefined ? undefined : albumsById?.get(albumId);
    const usesAlbumCover = !album?.is_placeholder && !isOwnCoverUrl(url);
    return (usesAlbumCover && album?.cover_path?.trim()) || url?.trim();
  };
  const covers = new Set<string>();
  for (let i = 0; i < Math.max(coverUrls.length, coverAlbumIds.length) && covers.size < 4; i++) {
    const cover = coverAt(i);
    if (cover && !failed?.has(cover)) covers.add(cover);
  }
  return covers.size === 1 ? [...covers].map(inSize) : [...covers];
}
