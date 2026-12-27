import type { AlbumRecord, TrackRecord } from '../types/library';
import { buildMediaUrl } from './mediaUrl';

/**
 * Whether a library song shows its own cover and not that of its album: it has no album, or the
 * pictures in its album differ. The host has the same rule in `own_cover_sql`.
 */
export function showsOwnCover(
  track: Pick<TrackRecord, 'cover_hash'> | null | undefined,
  album: AlbumRecord | null | undefined,
): boolean {
  return Boolean(album?.is_placeholder || (album?.mixed_covers && track?.cover_hash));
}

/** Whether an address leads to the own cover of a song. */
export function isOwnCoverUrl(url: string | null | undefined): boolean {
  return Boolean(url?.includes('/cover/track/'));
}

/**
 * The cover to show for a library song: the one of its album, or its own (`showsOwnCover`).
 * The version is the one of `track_cover_version` in the host: covers are cached for a year, so the
 * address has to change with the file. A song without artwork answers 404.
 */
export function trackCoverUrl(
  track: Pick<TrackRecord, 'id' | 'modified_time' | 'file_size' | 'cover_hash'>,
  album: AlbumRecord | null | undefined,
): string | null {
  if (!showsOwnCover(track, album)) return album?.cover_path || null;
  return buildMediaUrl(`/cover/track/${track.id}?s=256&v=${track.modified_time}-${track.file_size}`);
}
