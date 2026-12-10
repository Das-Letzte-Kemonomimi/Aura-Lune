import type { TrackRecord } from '../../../types/library';
import { parseCamelotKey } from '../../../utils/harmonicMixing';

/** Hi-res audio: 24-bit or more, or a sample rate of 88.2 kHz and up. */
export const isHiRes = (t: Pick<TrackRecord, 'bit_depth' | 'sample_rate'>): boolean =>
  Boolean(t.bit_depth && t.bit_depth >= 24) || t.sample_rate >= 88200;

export const FORGOTTEN_MIN_PLAYS = 3;
export const FORGOTTEN_MIN_AGE_SECONDS = 30 * 24 * 60 * 60;

/**
 * Forgotten Gem: played enough times to prove it's a keeper (`>= 3` plays),
 * but not heard recently (at least 30 days since `last_played_at`, or timestamp unknown).
 */
export function isForgottenGem(
  t: Pick<TrackRecord, 'play_count' | 'last_played_at'>,
  nowSeconds: number,
): boolean {
  if ((t.play_count || 0) < FORGOTTEN_MIN_PLAYS) return false;
  return !(t.last_played_at && nowSeconds - t.last_played_at < FORGOTTEN_MIN_AGE_SECONDS);

}

/**
 * Ranks forgotten gems highest when they have strong engagement (plays, favorite, 4–5★ rating)
 * and haven't been played for a long time.
 */
export function forgottenGemScore(
  t: Pick<TrackRecord, 'play_count' | 'last_played_at' | 'is_favorite' | 'rating'>,
  nowSeconds: number,
): number {
  const daysSincePlayed = t.last_played_at ? Math.max(0, (nowSeconds - t.last_played_at) / 86400) : 365;
  const gemWeight =
    (t.play_count || 0) +
    (t.is_favorite ? 5 : 0) +
    (t.rating && t.rating >= 4 ? t.rating : 0);
  return gemWeight * Math.log2(1 + daysSincePlayed);
}

/** Every explicit sort of the track table, in toolbar order. */
export const TRACK_SORT_FIELDS = [
  'title',
  'artist',
  'album',
  'album_artist',
  'genre',
  'composer',
  'year',
  'track_no',
  'duration',
  'format',
  'quality',
  'bitrate',
  'bpm',
  'key',
  'plays',
  'play_time',
  'last_played',
  'rating',
  'added',
  'date',
  'file_size',
] as const;
export type TrackSortField = (typeof TRACK_SORT_FIELDS)[number];

/** A track sort, or `'default'`: the library's own order (or a smart collection's ranking). */
export type LibrarySortField = 'default' | TrackSortField;
export const LIBRARY_SORT_FIELDS: readonly LibrarySortField[] = ['default', ...TRACK_SORT_FIELDS];

const DESC_FIRST: ReadonlySet<LibrarySortField> = new Set<LibrarySortField>([
  'plays',
  'added',
  'rating',
  'last_played',
  'play_time',
  'file_size',
  'bitrate',
  'quality',
  'date',
]);

/** Direction a newly chosen sort starts in: "most/newest/biggest first" fields start descending. */
export const defaultSortOrder = (field: LibrarySortField): 'asc' | 'desc' => (DESC_FIRST.has(field) ? 'desc' : 'asc');

/** Album text a sort needs; `year` 0 means unknown. */
export interface SortAlbumInfo {
  title: string;
  albumArtist: string;
  year: number;
}

/**
 * Approximate average bitrate in kbps from file size and duration (`bytes * 8 / ms` = kbit/s).
 * Includes tags and cover art, so it reads a little high for small files. `null` when unknown.
 */
export function trackBitrateKbps(t: Pick<TrackRecord, 'file_size' | 'duration_ms'>): number | null {
  if (!(t.file_size > 0) || !(t.duration_ms > 0)) return null;
  return Math.round((t.file_size * 8) / t.duration_ms);
}

/** Camelot position as one sortable number (1A = 2, 1B = 3 … 12B = 25); `null` when the key is unknown. */
export function camelotSortValue(rawKey: string | null | undefined): number | null {
  const key = parseCamelotKey(rawKey);
  return key ? key.number * 2 + (key.letter === 'B' ? 1 : 0) : null;
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Compares two optional values; a missing one (`null`) sorts last whatever the direction. */
function compareOptional<T>(a: T | null, b: T | null, sign: number, compare: (x: T, y: T) => number): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return sign * compare(a, b);
}

const byNumber = (x: number, y: number): number => x - y;
const byText = (x: string, y: string): number => collator.compare(x, y);
const textOrNull = (s: string | null | undefined): string | null => (s && s.trim() ? s : null);
const positiveOrNull = (n: number | null | undefined): number | null => (n && n > 0 ? n : null);

/**
 * Builds a comparator for an explicit track sort. `albumOf` looks up the album text of an `album_id`
 * (tracks carry no year or album title of their own).
 *
 * Missing values (no genre, BPM, key, year, last play, rating, …) always sort last, in either direction.
 * Ties fall back to album order (album artist → album → disc → track → title), so sorting by genre or
 * year still lists each album in track order.
 */
export function trackComparator(
  field: TrackSortField,
  order: 'asc' | 'desc',
  albumOf: (albumId: number) => SortAlbumInfo | undefined,
): (a: TrackRecord, b: TrackRecord) => number {
  const sign = order === 'asc' ? 1 : -1;
  const album = (t: TrackRecord): SortAlbumInfo | undefined => (t.album_id == null ? undefined : albumOf(t.album_id));
  const albumArtistOf = (t: TrackRecord): string | null => textOrNull(t.album_artist) ?? textOrNull(album(t)?.albumArtist);
  const albumTitleOf = (t: TrackRecord): string | null => textOrNull(album(t)?.title);
  // Key parsing runs a regex; cache it per track for the length of one sort.
  const keyCache = new Map<number, number | null>();
  const keyOf = (t: TrackRecord): number | null => {
    let v = keyCache.get(t.id);
    if (v === undefined) {
      v = camelotSortValue(t.initial_key);
      keyCache.set(t.id, v);
    }
    return v;
  };

  const albumOrder = (a: TrackRecord, b: TrackRecord): number =>
    compareOptional(albumArtistOf(a), albumArtistOf(b), 1, byText) ||
    compareOptional(albumTitleOf(a), albumTitleOf(b), 1, byText) ||
    (a.disc_no ?? 0) - (b.disc_no ?? 0) ||
    (a.track_no ?? 0) - (b.track_no ?? 0) ||
    collator.compare(a.title || '', b.title || '');

  const primary = (a: TrackRecord, b: TrackRecord): number => {
    switch (field) {
      case 'title':
        return sign * collator.compare(a.title || '', b.title || '');
      case 'artist':
        return sign * collator.compare(a.artist || '', b.artist || '');
      case 'album':
        return compareOptional(albumTitleOf(a), albumTitleOf(b), sign, byText);
      case 'album_artist':
        return compareOptional(albumArtistOf(a), albumArtistOf(b), sign, byText);
      case 'genre':
        return compareOptional(textOrNull(a.genre), textOrNull(b.genre), sign, byText);
      case 'composer':
        return compareOptional(textOrNull(a.composer), textOrNull(b.composer), sign, byText);
      case 'year':
        return compareOptional(positiveOrNull(a.year) ?? positiveOrNull(album(a)?.year), positiveOrNull(b.year) ?? positiveOrNull(album(b)?.year), sign, byNumber);
      case 'track_no':
        return (
          compareOptional(a.track_no ?? null, b.track_no ?? null, sign, () => 0) ||
          sign * ((a.disc_no ?? 0) - (b.disc_no ?? 0) || (a.track_no ?? 0) - (b.track_no ?? 0))
        );
      case 'duration':
        return sign * (a.duration_ms - b.duration_ms);
      case 'format':
        return sign * collator.compare(a.format || '', b.format || '');
      case 'quality':
        return (
          sign *
          ((a.bit_depth ?? 0) - (b.bit_depth ?? 0) ||
            a.sample_rate - b.sample_rate ||
            collator.compare(a.format || '', b.format || ''))
        );
      case 'bitrate':
        return compareOptional(trackBitrateKbps(a), trackBitrateKbps(b), sign, byNumber);
      case 'bpm':
        return compareOptional(positiveOrNull(a.bpm), positiveOrNull(b.bpm), sign, byNumber);
      case 'key':
        return compareOptional(keyOf(a), keyOf(b), sign, byNumber);
      case 'plays':
        return sign * ((a.play_count || 0) - (b.play_count || 0));
      case 'play_time':
        return sign * ((a.total_play_time_ms || 0) - (b.total_play_time_ms || 0));
      case 'last_played':
        return compareOptional(positiveOrNull(a.last_played_at), positiveOrNull(b.last_played_at), sign, byNumber);
      case 'rating':
        return compareOptional(positiveOrNull(a.rating), positiveOrNull(b.rating), sign, byNumber);
      case 'added':
        return sign * ((a.added_at || 0) - (b.added_at || 0));
      case 'date':
        return sign * ((a.modified_time || 0) - (b.modified_time || 0));
      case 'file_size':
        return sign * ((a.file_size || 0) - (b.file_size || 0));
    }
  };

  return (a, b) => primary(a, b) || albumOrder(a, b);
}

/** Sample rate in kHz without a needless decimal: "44.1 kHz", "48 kHz". */
export function formatSampleRate(hz: number): string {
  if (!(hz > 0)) return '';
  return `${Number((hz / 1000).toFixed(1))} kHz`;
}

/** Disc and track number: "03", or "2-03" for a later disc; empty without a track number. */
export function formatTrackNumber(t: Pick<TrackRecord, 'disc_no' | 'track_no'>): string {
  if (!t.track_no) return '';
  const track = String(t.track_no).padStart(2, '0');
  return t.disc_no && t.disc_no > 1 ? `${t.disc_no}-${track}` : track;
}

/** Signed ReplayGain value: "+1.2 dB", "-6.0 dB"; empty when the track has none. */
export function formatReplayGain(gain: number | null | undefined): string {
  if (gain === null || gain === undefined || !Number.isFinite(gain)) return '';
  return `${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB`;
}

/** Short local date (e.g. "Nov 14, 2023") of a unix-seconds timestamp; empty when unknown. */
export function formatAddedDate(seconds: number | null | undefined, locale?: string): string {
  if (!seconds) return '';
  return new Date(seconds * 1000).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
}
