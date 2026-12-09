import type { AlbumRecord, TrackRecord } from '../../../types/library';
import { isHiRes } from './trackModel';

/** Marker for an album whose tracks are in more than one file format. */
export const MIXED_FORMAT = 'MIXED';

export interface AlbumStats {
  trackCount: number;
  durationMs: number;
  /** Upper-case format shared by every track, or `MIXED_FORMAT`. */
  format: string;
  hiRes: boolean;
  /** Sum of the play counts of all tracks. */
  playCount: number;
  /** Tracks played at least once. */
  heardCount: number;
  /** Distinct positive release years across the album's tracks, sorted ascending. */
  years: number[];
}

const isValidYear = (year: number | null | undefined): year is number =>
  typeof year === 'number' && Number.isInteger(year) && year > 0;

/** Per-album totals in a single pass over the tracks. Tracks without an album are skipped. */
export function buildAlbumStats(tracks: readonly TrackRecord[]): Map<number, AlbumStats> {
  const stats = new Map<number, AlbumStats>();
  const yearSets = new Map<number, Set<number>>();
  for (const track of tracks) {
    if (track.album_id == null) continue;
    const format = track.format.toUpperCase();
    const plays = track.play_count ?? 0;
    if (isValidYear(track.year)) {
      let set = yearSets.get(track.album_id);
      if (!set) {
        set = new Set<number>();
        yearSets.set(track.album_id, set);
      }
      set.add(track.year);
    }
    const entry = stats.get(track.album_id);
    if (!entry) {
      stats.set(track.album_id, {
        trackCount: 1,
        durationMs: track.duration_ms || 0,
        format,
        hiRes: isHiRes(track),
        playCount: plays,
        heardCount: plays > 0 ? 1 : 0,
        years: [],
      });
      continue;
    }
    entry.trackCount += 1;
    entry.durationMs += track.duration_ms || 0;
    if (entry.format !== format) entry.format = MIXED_FORMAT;
    entry.hiRes ||= isHiRes(track);
    entry.playCount += plays;
    if (plays > 0) entry.heardCount += 1;
  }
  for (const [albumId, set] of yearSets) {
    const entry = stats.get(albumId);
    if (entry) {
      entry.years = Array.from(set).sort((a, b) => a - b);
    }
  }
  return stats;
}

/**
 * Resolves the sorted list of release years for an album, preferring per-track years and falling
 * back to `album.year` when track-level years are absent.
 */
export function resolveAlbumYears(
  album: Pick<AlbumRecord, 'year'>,
  stats?: Pick<AlbumStats, 'years'>,
): number[] {
  if (stats && stats.years.length > 0) return stats.years;
  return isValidYear(album.year) ? [album.year] : [];
}

/**
 * Formats an ascending list of album release years concisely for compact cards:
 * single year (`2024`), two non-adjacent years (`2010, 2015`), or a range (`2010–2012`).
 */
export function formatAlbumYears(years: readonly number[]): string {
  if (years.length === 0) return '';
  if (years.length === 1) return String(years[0]);
  const first = years[0];
  const last = years[years.length - 1];
  if (years.length === 2 && last - first > 1) return `${first}, ${last}`;
  return `${first}–${last}`;
}

/** Earliest positive release year per album from track tags, for sorting albums by year. */
export function buildAlbumMinYearMap(tracks: readonly TrackRecord[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const t of tracks) {
    if (t.album_id == null || !isValidYear(t.year)) continue;
    const prev = map.get(t.album_id);
    if (prev === undefined || t.year < prev) {
      map.set(t.album_id, t.year);
    }
  }
  return map;
}

/** Resolves an album's sortable release year (`null` when unknown). */
export function albumYearSortValue(
  album: Pick<AlbumRecord, 'id' | 'year'>,
  minYearByAlbum: ReadonlyMap<number, number>,
): number | null {
  const trackYear = minYearByAlbum.get(album.id);
  if (isValidYear(trackYear)) return trackYear;
  return isValidYear(album.year) ? album.year : null;
}

/** Compares optional numbers so missing (`null`) values always sort last in either direction. */
export function compareOptionalNumber(a: number | null, b: number | null, order: 'asc' | 'desc'): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return order === 'asc' ? a - b : b - a;
}
