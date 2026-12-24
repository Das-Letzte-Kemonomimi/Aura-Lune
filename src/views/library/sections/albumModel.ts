import type { AlbumRecord, TrackRecord } from '../../../types/library';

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

/** Distinct release years of an album's tracks, ascending; the album's own year when no track has one. */
export function albumYears(album: Pick<AlbumRecord, 'year'>, tracks: readonly Pick<TrackRecord, 'year'>[]): number[] {
  const years = [...new Set(tracks.map((track) => track.year).filter(isValidYear))].sort((a, b) => a - b);
  if (years.length > 0) return years;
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

/** An album's sortable release year, the earliest of its tracks first (`null` when unknown). */
export function albumYearSortValue(album: Pick<AlbumRecord, 'year'> & { min_year?: number | null }): number | null {
  if (isValidYear(album.min_year)) return album.min_year;
  return isValidYear(album.year) ? album.year : null;
}

/** Compares optional numbers so missing (`null`) values always sort last in either direction. */
export function compareOptionalNumber(a: number | null, b: number | null, order: 'asc' | 'desc'): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return order === 'asc' ? a - b : b - a;
}
