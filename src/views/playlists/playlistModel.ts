import type { AlbumRecord, TrackRecord } from '../../types/library';
import type { Playlist } from '../../types/playlist';
import { artistsOf, type ArtistsByTrack } from '../../utils/trackArtists';
import { showsOwnCover, trackCoverUrl } from '../../utils/trackCover';
import { isHiRes, trackComparator, type LibrarySortField } from '../library/sections/trackModel';

export type PlaylistSortField = 'updated' | 'name' | 'tracks' | 'duration' | 'created';
export type SortDirection = 'asc' | 'desc';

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

const byName = (a: Playlist, b: Playlist): number => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

const PLAYLIST_ORDER: Record<PlaylistSortField, (a: Playlist, b: Playlist) => number> = {
  name: byName,
  tracks: (a, b) => b.track_count - a.track_count,
  duration: (a, b) => b.total_duration_ms - a.total_duration_ms,
  created: (a, b) => b.created_at - a.created_at,
  updated: (a, b) => (b.updated_at || b.created_at) - (a.updated_at || a.created_at),
};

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
        if (pl.description.toLowerCase().includes(q)) return true;
        return pl.preview_artists.some((artist) => artist.toLowerCase().includes(q));
      })
    : [...playlists];

  return filtered.sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || PLAYLIST_ORDER[sortField](a, b) || byName(a, b),
  );
}

/**
 * Computes rich stats for the open playlist detail hero (artists, albums, formats, BPM, duplicates).
 */
export function computePlaylistDetailStats(tracks: readonly TrackRecord[], artistsByTrack?: ArtistsByTrack): PlaylistDetailStats {
  const artists = new Set(tracks.flatMap((t) => artistsOf(t, artistsByTrack).map((artist) => artist.toLowerCase())));
  const albums = new Set(tracks.flatMap((t) => t.album_id ?? []));
  const bpms = tracks.flatMap((t) => (t.bpm && t.bpm > 0 ? [Math.round(t.bpm)] : [])).sort((a, b) => a - b);

  return {
    trackCount: tracks.length,
    totalDurationMs: tracks.reduce((total, t) => total + t.duration_ms, 0),
    uniqueArtistCount: artists.size,
    uniqueAlbumCount: albums.size,
    hasHiRes: tracks.some(isHiRes),
    uniqueFormats: [...new Set(tracks.map((t) => t.format.toUpperCase()).filter(Boolean))],
    bpmRange: bpms.length >= 2 ? [bpms[0], bpms[bpms.length - 1]] : null,
    duplicateCount: tracks.length - new Set(tracks.map((t) => t.id)).size,
  };
}

/**
 * Preserves first occurrence of each track ID in playlist order.
 */
export function deduplicateTrackIds(tracks: readonly TrackRecord[]): number[] {
  return [...new Set(tracks.map((t) => t.id))];
}

/**
 * Derives the deduplicated cover URLs for a mosaic and matching album IDs from live playlist tracks:
 * up to 4 of albums, and some more of songs without an album, which may turn out to have no artwork
 * (falling back to the playlist summary arrays when tracks are not loaded yet).
 */
export function deriveLivePlaylistCovers(
  playlist: Playlist,
  tracks: readonly TrackRecord[] | null,
  albumsById: ReadonlyMap<number, AlbumRecord>,
): { coverUrls: string[]; coverAlbumIds: number[] } {
  if (!tracks) {
    return { coverUrls: playlist.cover_urls, coverAlbumIds: playlist.cover_album_ids };
  }

  const coverUrls: string[] = [];
  const coverAlbumIds: number[] = [];
  // Addresses of album covers, and the pictures of songs that show their own.
  const seen = new Set<string>();
  // The same numbers as `list_playlists` in the storage crate.
  const left = { album: 4, own: 12 };

  for (const track of tracks) {
    if (track.album_id === null) continue;
    const album = albumsById.get(track.album_id);
    const showsOwn = showsOwnCover(track, album);
    const kind = showsOwn ? 'own' : 'album';
    if (left[kind] === 0) continue;
    const cover = trackCoverUrl(track, album)?.trim();
    if (!cover) continue;
    const picture = (showsOwn && track.cover_hash) || cover;
    if (seen.has(picture)) continue;
    left[kind] -= 1;
    seen.add(picture);
    coverUrls.push(cover);
    coverAlbumIds.push(track.album_id);
  }

  return { coverUrls, coverAlbumIds };
}

/**
 * Filters and sorts playlist entries while preserving each entry's true 0-based database `entryIndex`.
 * `default` is the playlist's own order.
 */
export function filterAndSortPlaylistEntries(
  tracks: readonly TrackRecord[],
  albumsById: ReadonlyMap<number, AlbumRecord>,
  query: string,
  sortField: LibrarySortField,
  sortDir: SortDirection,
): PlaylistTrackEntry[] {
  const q = query.trim().toLowerCase();
  const entries = tracks
    .map((track, entryIndex): PlaylistTrackEntry => ({ track, entryIndex }))
    .filter(({ track }) => {
      const albumTitle = track.album_id === null ? undefined : albumsById.get(track.album_id)?.title;
      return [track.title, track.artist, albumTitle, track.format].some((text) => text?.toLowerCase().includes(q));
    });

  if (sortField === 'default') return entries;

  const compare = trackComparator(sortField, sortDir, albumsById);
  return entries.sort((a, b) => compare(a.track, b.track) || a.entryIndex - b.entryIndex);
}
