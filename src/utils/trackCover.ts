import type { AlbumRecord, TrackRecord } from '../types/library';
import { buildMediaUrl } from './mediaUrl';

/**
 * The cover to show for a library song: the one of its album, or its own when it has no album.
 * The version is the one of `track_cover_version` in the host: covers are cached for a year, so the
 * address has to change with the file. A song without artwork answers 404.
 */
export function trackCoverUrl(
  track: Pick<TrackRecord, 'id' | 'modified_time' | 'file_size'>,
  album: AlbumRecord | null | undefined,
): string | null {
  if (!album?.is_placeholder) return album?.cover_path || null;
  return buildMediaUrl(`/cover/track/${track.id}?s=256&v=${track.modified_time}-${track.file_size}`);
}
