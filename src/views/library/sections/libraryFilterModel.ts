import type { AlbumRecord, LibraryTrackQuery, TrackRecord } from '../../../types/library';
import { parseCamelotKey } from '../../../utils/harmonicMixing';
import { splitTagValues } from '../../../utils/tagValues';
import { newRuleDraft, newSmartDraft, type SmartDraft, type SmartOp, type SmartRuleDraft } from './smartPlaylistModel';

export type TempoRange = 'slow' | 'medium' | 'fast';

/** Tempo choices in BPM; `max` is exclusive. */
export const TEMPO_RANGES: Record<TempoRange, { min: number | null; max: number | null }> = {
  slow: { min: null, max: 90 },
  medium: { min: 90, max: 120 },
  fast: { min: 120, max: null },
};

/** Lowest ratings the filter offers. */
export const RATING_FLOORS = [3, 4, 5] as const;

/** Camelot keys, minor (A) row first. */
export const CAMELOT_KEYS: readonly string[] = ['A', 'B'].flatMap((letter) =>
  Array.from({ length: 12 }, (_, i) => `${i + 1}${letter}`),
);

/** Track filters beyond the search, the format, the collection and the older facets. */
export interface TrackFilters {
  genre: string | null;
  /** First year of the decade. */
  decade: number | null;
  minRating: number | null;
  tempo: TempoRange | null;
  /** Camelot key, e.g. `8A`. */
  key: string | null;
}

export const NO_TRACK_FILTERS: TrackFilters = { genre: null, decade: null, minRating: null, tempo: null, key: null };

/** First year of the decade of `year`; `null` when the year is unknown. */
export const decadeOf = (year: number | null | undefined): number | null => (year && year > 0 ? Math.floor(year / 10) * 10 : null);

export const decadeLabel = (decade: number): string => `${decade}–${decade + 9}`;

/** The backend's names for these filters. */
export function trackFilterQuery(filters: TrackFilters): Partial<LibraryTrackQuery> {
  const tempo = filters.tempo ? TEMPO_RANGES[filters.tempo] : null;
  return {
    facet_genre: filters.genre,
    decade: filters.decade,
    min_rating: filters.minRating,
    min_bpm: tempo?.min ?? null,
    max_bpm: tempo?.max ?? null,
    key: filters.key,
  };
}

/** The same filters applied in memory; a track with a missing value never matches a filter on it. */
export function matchesTrackFilters(track: TrackRecord, filters: TrackFilters, albumYear?: number | null): boolean {
  if (filters.genre && !splitTagValues(track.genre).includes(filters.genre)) return false;
  if (filters.decade !== null && decadeOf(track.year || albumYear) !== filters.decade) return false;
  if (filters.minRating !== null && (track.rating ?? 0) < filters.minRating) return false;
  if (filters.tempo) {
    const { min, max } = TEMPO_RANGES[filters.tempo];
    const bpm = track.bpm ?? 0;
    if (bpm <= 0 || (min !== null && bpm < min) || (max !== null && bpm >= max)) return false;
  }
  return !filters.key || parseCamelotKey(track.initial_key)?.raw === filters.key;
}

/** Decades present in the library's albums, newest first. */
export function albumDecades(albums: readonly (Pick<AlbumRecord, 'year'> & { min_year?: number | null })[]): number[] {
  const decades = new Set<number>();
  for (const album of albums) {
    const decade = decadeOf(album.year || album.min_year);
    if (decade !== null) decades.add(decade);
  }
  return [...decades].sort((a, b) => b - a);
}

const rule = (field: SmartRuleDraft['field'], op: SmartOp, value: string | number, value2: string | number = ''): SmartRuleDraft => ({
  ...newRuleDraft(field),
  op,
  value: String(value),
  value2: String(value2),
});

/**
 * A smart playlist draft with the rules that match the current filters, or `null` when none of them
 * has a rule. Smart playlists know no artist, album, composer, decade or search text.
 */
export function smartDraftFromFilters(filters: TrackFilters, formats: readonly (string | null)[], collection: string): SmartDraft | null {
  const rules: SmartRuleDraft[] = [];
  const seenFormats = new Set<string>();
  for (const format of formats) {
    if (!format || format === 'all' || format === 'lossless') continue;
    const upper = format.toUpperCase();
    if (seenFormats.has(upper)) continue;
    seenFormats.add(upper);
    rules.push(rule('format', 'contains', upper));
  }
  if (filters.genre) rules.push(rule('genre', 'contains', filters.genre));
  if (filters.minRating !== null) rules.push(rule('rating', 'at_least', filters.minRating));
  if (filters.tempo) {
    const { min, max } = TEMPO_RANGES[filters.tempo];
    if (min !== null && max !== null) rules.push(rule('bpm', 'between', min, max));
    else if (min !== null) rules.push(rule('bpm', 'at_least', min));
    else if (max !== null) rules.push(rule('bpm', 'at_most', max));
  }
  if (filters.key) rules.push(rule('key', 'is', filters.key));
  if (collection === 'favorites') rules.push(rule('favorite', 'is', 'true'));
  if (collection === 'hires') rules.push(rule('bit_depth', 'at_least', 24));
  if (collection === 'top_rated') rules.push(rule('rating', 'at_least', 4));
  if (collection === 'high_bpm') rules.push(rule('bpm', 'at_least', 130));
  if (collection === 'top_played') rules.push(rule('play_count', 'at_least', 1));
  return rules.length > 0 ? { ...newSmartDraft(), rules } : null;
}
