import type { AlbumRecord, TrackRecord } from '../../../types/library';
import { parseCamelotKey } from '../../../utils/harmonicMixing';

/** Hi-res audio: 24-bit or more, or a sample rate of 88.2 kHz and up. */
export const isHiRes = (t: Pick<TrackRecord, 'bit_depth' | 'sample_rate'>): boolean =>
  Boolean(t.bit_depth && t.bit_depth >= 24) || t.sample_rate >= 88200;

/** Every explicit sort of the track table, in toolbar order. */
const TRACK_SORT_FIELDS = [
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

const DESC_FIRST: ReadonlySet<LibrarySortField> = new Set([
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

/** Values to compare in order, or `null` when the track has nothing to sort by. */
type SortKey = readonly (string | number)[] | null;

const text = (s: string | null | undefined): SortKey => (s?.trim() ? [s] : null);
const positive = (n: number | null | undefined): SortKey => (n && n > 0 ? [n] : null);
const known = (n: number | null): SortKey => (n === null ? null : [n]);

/** What each field compares. Tracks carry no year or album title of their own, so their album comes along. */
const SORT_KEYS: Record<TrackSortField, (t: TrackRecord, album: AlbumRecord | undefined) => SortKey> = {
  title: (t) => [t.title],
  artist: (t) => [t.artist],
  album: (_, album) => text(album?.title),
  album_artist: (t, album) => text(t.album_artist) ?? text(album?.album_artist),
  genre: (t) => text(t.genre),
  composer: (t) => text(t.composer),
  year: (t, album) => positive(t.year) ?? positive(album?.year),
  track_no: (t) => (t.track_no === null ? null : [t.disc_no ?? 0, t.track_no]),
  duration: (t) => [t.duration_ms],
  format: (t) => [t.format],
  quality: (t) => [t.bit_depth ?? 0, t.sample_rate, t.format],
  bitrate: (t) => known(trackBitrateKbps(t)),
  bpm: (t) => positive(t.bpm),
  key: (t) => known(camelotSortValue(t.initial_key)),
  plays: (t) => [t.play_count ?? 0],
  play_time: (t) => [t.total_play_time_ms ?? 0],
  last_played: (t) => positive(t.last_played_at),
  rating: (t) => positive(t.rating),
  added: (t) => [t.added_at ?? 0],
  date: (t) => [t.modified_time],
  file_size: (t) => [t.file_size],
};

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Compares two keys; a missing one sorts last whatever the direction. */
function compareKeys(a: SortKey, b: SortKey, sign: number): number {
  if (!a || !b) return Number(!a) - Number(!b);
  for (const [i, x] of a.entries()) {
    const y = b[i];
    const diff = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y));
    if (diff !== 0) return sign * diff;
  }
  return 0;
}

/**
 * Builds a comparator for an explicit track sort.
 *
 * Missing values (no genre, BPM, key, year, last play, rating, …) always sort last, in either direction.
 * Ties fall back to album order (album artist → album → disc → track → title), so sorting by genre or
 * year still lists each album in track order.
 */
export function trackComparator(
  field: TrackSortField,
  order: 'asc' | 'desc',
  albumsById: ReadonlyMap<number, AlbumRecord>,
): (a: TrackRecord, b: TrackRecord) => number {
  const sign = order === 'asc' ? 1 : -1;
  // Each track's keys are made once per sort: parsing a musical key runs a regex.
  const cache = new Map<TrackRecord, { primary: SortKey; albumOrder: SortKey[] }>();
  const keysOf = (t: TrackRecord) => {
    const cached = cache.get(t);
    if (cached) return cached;
    const album = t.album_id === null ? undefined : albumsById.get(t.album_id);
    const keys = {
      primary: SORT_KEYS[field](t, album),
      albumOrder: [SORT_KEYS.album_artist(t, album), SORT_KEYS.album(t, album), [t.disc_no ?? 0, t.track_no ?? 0, t.title]],
    };
    cache.set(t, keys);
    return keys;
  };

  return (a, b) => {
    const [x, y] = [keysOf(a), keysOf(b)];
    const diff = compareKeys(x.primary, y.primary, sign);
    if (diff !== 0) return diff;
    for (const [i, key] of x.albumOrder.entries()) {
      const tie = compareKeys(key, y.albumOrder[i], 1);
      if (tie !== 0) return tie;
    }
    return 0;
  };
}

/** Sample rate in kHz without a needless decimal: "44.1 kHz", "48 kHz". */
export function formatSampleRate(hz: number): string {
  if (!(hz > 0)) return '';
  return `${Number((hz / 1000).toFixed(1))} kHz`;
}

/** Sample rate and bit depth of a quality cell: "96 kHz / 24-bit". */
export function formatQualityDetail(hz: number, bitDepth: number | null | undefined): string {
  return `${formatSampleRate(hz)}${bitDepth ? ` / ${bitDepth}-bit` : ''}`;
}

/** Disc and track number: "03", or "2-03" for a later disc; empty without a track number. */
export function formatTrackNumber(t: Pick<TrackRecord, 'disc_no' | 'track_no'>): string {
  if (!t.track_no) return '';
  const track = String(t.track_no).padStart(2, '0');
  return t.disc_no && t.disc_no > 1 ? `${t.disc_no}-${track}` : track;
}

/** Signed ReplayGain value: "+1.2 dB", "-6.0 dB"; empty when the track has none. */
export function formatReplayGain(gain: number | null | undefined): string {
  if (typeof gain !== 'number' || !Number.isFinite(gain)) return '';
  return `${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB`;
}

/** Short local date (e.g. "Nov 14, 2023") of a unix-seconds timestamp; empty when unknown. */
export function formatAddedDate(seconds: number | null | undefined, locale?: string): string {
  if (!seconds) return '';
  return new Date(seconds * 1000).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
}
