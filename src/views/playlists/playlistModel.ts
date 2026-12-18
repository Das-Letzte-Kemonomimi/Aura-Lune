import type { AlbumRecord, TrackRecord } from '../../types/library';
import type { Playlist } from '../../types/playlist';
import { isHiRes } from '../library/sections/trackModel';

export type PlaylistSortField = 'updated' | 'name' | 'tracks' | 'duration' | 'created';
export type PlaylistLayoutMode = 'showcase' | 'compact' | 'list';
export type PlaylistTrackSortField = 'custom' | 'title' | 'artist' | 'album' | 'duration' | 'added' | 'bpm';
export type SortDirection = 'asc' | 'desc';

export interface CollectionSummary {
  playlistCount: number;
  totalTracks: number;
  totalDurationMs: number;
}

export interface PlaylistDetailStats {
  trackCount: number;
  totalDurationMs: number;
  uniqueArtistCount: number;
  uniqueAlbumCount: number;
  hasHiRes: boolean;
  uniqueFormats: string[];
  bpmRange: [number, number] | null;
  duplicateCount: number;
}

export interface PlaylistTrackEntry {
  track: TrackRecord;
  entryIndex: number;
}

/**
 * Computes global overview metrics across all user playlists.
 */
export function computeCollectionSummary(playlists: readonly Playlist[]): CollectionSummary {
  let totalTracks = 0;
  let totalDurationMs = 0;
  for (const pl of playlists) {
    totalTracks += pl.track_count || 0;
    totalDurationMs += pl.total_duration_ms || 0;
  }
  return {
    playlistCount: playlists.length,
    totalTracks,
    totalDurationMs,
  };
}

/**
 * Filters playlists by name, description, or featured preview artists and sorts with pinned
 * playlists always prioritized first.
 */
export function filterAndSortPlaylists(
  playlists: readonly Playlist[],
  query: string,
  sortField: PlaylistSortField,
): Playlist[] {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? playlists.filter((pl) => {
        if (pl.name.toLowerCase().includes(q)) return true;
        if ((pl.description ?? '').toLowerCase().includes(q)) return true;
        return (pl.preview_artists ?? []).some((artist) => artist.toLowerCase().includes(q));
      })
    : [...playlists];

  filtered.sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;

    let cmp = 0;
    switch (sortField) {
      case 'name':
        cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        break;
      case 'tracks':
        cmp = (b.track_count || 0) - (a.track_count || 0);
        break;
      case 'duration':
        cmp = (b.total_duration_ms || 0) - (a.total_duration_ms || 0);
        break;
      case 'created':
        cmp = (b.created_at || 0) - (a.created_at || 0);
        break;
      case 'updated':
      default:
        cmp = (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0);
        break;
    }
    if (cmp !== 0) return cmp;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return filtered;
}

/**
 * Computes rich stats for the open playlist detail hero (artists, albums, formats, BPM, duplicates).
 */
export function computePlaylistDetailStats(tracks: readonly TrackRecord[]): PlaylistDetailStats {
  let totalDurationMs = 0;
  let hasHiRes = false;
  let minBpm = Number.POSITIVE_INFINITY;
  let maxBpm = Number.NEGATIVE_INFINITY;
  let bpmCount = 0;

  const artists = new Set<string>();
  const albums = new Set<number>();
  const formats = new Set<string>();
  const trackIds = new Set<number>();
  let duplicateCount = 0;

  for (const t of tracks) {
    totalDurationMs += t.duration_ms || 0;
    if (isHiRes(t)) hasHiRes = true;
    const trimmedArtist = t.artist.trim();
    if (trimmedArtist) artists.add(trimmedArtist.toLowerCase());
    if (t.album_id !== null && t.album_id !== undefined) albums.add(t.album_id);
    if (t.format) formats.add(t.format.toUpperCase());
    if (t.bpm && t.bpm > 0 && Number.isFinite(t.bpm)) {
      const rounded = Math.round(t.bpm);
      minBpm = Math.min(minBpm, rounded);
      maxBpm = Math.max(maxBpm, rounded);
      bpmCount += 1;
    }
    if (trackIds.has(t.id)) {
      duplicateCount += 1;
    } else {
      trackIds.add(t.id);
    }
  }

  return {
    trackCount: tracks.length,
    totalDurationMs,
    uniqueArtistCount: artists.size,
    uniqueAlbumCount: albums.size,
    hasHiRes,
    uniqueFormats: Array.from(formats),
    bpmRange: bpmCount >= 2 ? [minBpm, maxBpm] : null,
    duplicateCount,
  };
}

/**
 * Preserves first occurrence of each track ID in playlist order.
 */
export function deduplicateTrackIds(tracks: readonly TrackRecord[]): number[] {
  const seen = new Set<number>();
  const result: number[] = [];
  for (const t of tracks) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    result.push(t.id);
  }
  return result;
}

/**
 * Derives up to 4 deduplicated album cover URLs and matching album IDs from live playlist tracks
 * (falling back to the playlist summary arrays when tracks are not loaded yet).
 */
export function deriveLivePlaylistCovers(
  playlist: Playlist,
  tracks: readonly TrackRecord[] | null,
  albumsById: ReadonlyMap<number, AlbumRecord>,
): { coverUrls: string[]; coverAlbumIds: number[] } {
  if (!tracks) {
    return {
      coverUrls: [...(playlist.cover_urls ?? [])],
      coverAlbumIds: [...(playlist.cover_album_ids ?? [])],
    };
  }

  const coverUrls: string[] = [];
  const coverAlbumIds: number[] = [];
  const seenAlbums = new Set<number>();
  const seenUrls = new Set<string>();

  for (const track of tracks) {
    if (coverUrls.length >= 4) break;
    if (track.album_id == null || seenAlbums.has(track.album_id)) continue;
    const cover = albumsById.get(track.album_id)?.cover_path?.trim();
    if (!cover || seenUrls.has(cover)) continue;
    seenAlbums.add(track.album_id);
    seenUrls.add(cover);
    coverUrls.push(cover);
    coverAlbumIds.push(track.album_id);
  }

  return { coverUrls, coverAlbumIds };
}

/**
 * Filters and sorts playlist entries while preserving each entry's true 0-based database `entryIndex`.
 */
export function filterAndSortPlaylistEntries(
  tracks: readonly TrackRecord[],
  albumsById: ReadonlyMap<number, AlbumRecord>,
  query: string,
  sortField: PlaylistTrackSortField,
  sortDir: SortDirection,
): PlaylistTrackEntry[] {
  const q = query.trim().toLowerCase();
  const entries: PlaylistTrackEntry[] = [];

  tracks.forEach((track, entryIndex) => {
    if (q) {
      const albumTitle = (track.album_id != null ? albumsById.get(track.album_id)?.title : '') ?? '';
      const matches =
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        albumTitle.toLowerCase().includes(q) ||
        track.format.toLowerCase().includes(q);
      if (!matches) return;
    }
    entries.push({ track, entryIndex });
  });

  if (sortField === 'custom') return entries;

  const dir = sortDir === 'asc' ? 1 : -1;
  entries.sort((a, b) => {
    let cmp = 0;
    switch (sortField) {
      case 'title':
        cmp = a.track.title.localeCompare(b.track.title, undefined, { sensitivity: 'base' });
        break;
      case 'artist':
        cmp = a.track.artist.localeCompare(b.track.artist, undefined, { sensitivity: 'base' });
        break;
      case 'album': {
        const albA = (a.track.album_id != null ? albumsById.get(a.track.album_id)?.title : '') ?? '';
        const albB = (b.track.album_id != null ? albumsById.get(b.track.album_id)?.title : '') ?? '';
        cmp = albA.localeCompare(albB, undefined, { sensitivity: 'base' });
        break;
      }
      case 'duration':
        cmp = (a.track.duration_ms || 0) - (b.track.duration_ms || 0);
        break;
      case 'added':
        cmp = (a.track.added_at || 0) - (b.track.added_at || 0);
        break;
      case 'bpm':
        cmp = (a.track.bpm || 0) - (b.track.bpm || 0);
        break;
    }
    if (cmp !== 0) return cmp * dir;
    return a.entryIndex - b.entryIndex;
  });

  return entries;
}
