import { describe, expect, it } from 'vitest';
import {
  FORGOTTEN_MIN_AGE_SECONDS,
  FORGOTTEN_MIN_PLAYS,
  camelotSortValue,
  defaultSortOrder,
  forgottenGemScore,
  formatAddedDate,
  formatReplayGain,
  formatSampleRate,
  formatTrackNumber,
  isForgottenGem,
  isHiRes,
  trackBitrateKbps,
  trackComparator,
  type SortAlbumInfo,
  type TrackSortField,
} from './trackModel';
import type { TrackRecord } from '../../../types/library';

describe('isHiRes', () => {
  it('accepts 24-bit files at CD sample rate', () => {
    expect(isHiRes({ bit_depth: 24, sample_rate: 44100 })).toBe(true);
  });

  it('accepts 88.2 kHz and up without a bit depth', () => {
    expect(isHiRes({ bit_depth: null, sample_rate: 88200 })).toBe(true);
  });

  it('rejects 16-bit 48 kHz and lossy files without a bit depth', () => {
    expect(isHiRes({ bit_depth: 16, sample_rate: 48000 })).toBe(false);
    expect(isHiRes({ bit_depth: null, sample_rate: 44100 })).toBe(false);
  });
});

describe('trackComparator', () => {
  const base = { artist: 'A', album_artist: null, album_id: null, disc_no: null, track_no: null, duration_ms: 1, format: 'FLAC', sample_rate: 44100, channels: 2, bit_depth: 16, file_size: 1, modified_time: 1, path: '' };
  const mk = (id: number, extra: Partial<TrackRecord>): TrackRecord => ({ ...base, id, title: `T${id}`, ...extra });
  const albums = new Map<number, SortAlbumInfo>([
    [1, { title: 'Blue', albumArtist: 'Band', year: 2001 }],
    [2, { title: 'Amber', albumArtist: 'Band', year: 1995 }],
    [3, { title: 'Zen', albumArtist: 'Artist', year: 0 }],
  ]);
  const albumOf = (id: number) => albums.get(id);
  const noAlbums = () => undefined;
  const ids = (list: TrackRecord[], field: TrackSortField, order: 'asc' | 'desc', lookup = albumOf) =>
    [...list].sort(trackComparator(field, order, lookup)).map((t) => t.id);

  it('sorts by year via the album, with unknown years last in both directions', () => {
    const list = [mk(1, { album_id: 1 }), mk(2, { album_id: 2 }), mk(3, {}), mk(4, { album_id: 3 })];
    expect(ids(list, 'year', 'asc')).toEqual([2, 1, 4, 3]);
    expect(ids(list, 'year', 'desc')).toEqual([1, 2, 4, 3]);
  });

  it('sorts by date added and treats a missing value as oldest', () => {
    const list = [mk(1, { added_at: 300 }), mk(2, {}), mk(3, { added_at: 100 })];
    expect(ids(list, 'added', 'desc', noAlbums)).toEqual([1, 3, 2]);
  });

  it('keeps album track order inside a tie (album artist → album → disc → track)', () => {
    const list = [
      mk(1, { album_id: 1, disc_no: 2, track_no: 1, genre: 'Rock' }),
      mk(2, { album_id: 1, disc_no: 1, track_no: 2, genre: 'Rock' }),
      mk(3, { album_id: 2, track_no: 1, genre: 'Rock' }),
      mk(4, { album_id: 3, track_no: 1, genre: 'Rock' }),
      mk(5, { album_id: 1, disc_no: 1, track_no: 1, genre: 'Rock' }),
    ];
    // Artist < Band; Amber < Blue; disc 1 before disc 2.
    expect(ids(list, 'genre', 'asc')).toEqual([4, 3, 5, 2, 1]);
    expect(ids(list, 'genre', 'desc')).toEqual([4, 3, 5, 2, 1]);
  });

  it.each<[TrackSortField, Partial<TrackRecord>, Partial<TrackRecord>, Partial<TrackRecord>]>([
    ['genre', { genre: 'Ambient' }, { genre: 'Jazz' }, { genre: '  ' }],
    ['composer', { composer: 'Bach' }, { composer: 'Zimmer' }, { composer: null }],
    ['bpm', { bpm: 90 }, { bpm: 128 }, { bpm: 0 }],
    ['key', { initial_key: '1A' }, { initial_key: '8B' }, { initial_key: 'nonsense' }],
    ['rating', { rating: 2 }, { rating: 5 }, { rating: 0 }],
    ['last_played', { last_played_at: 100 }, { last_played_at: 200 }, { last_played_at: null }],
    ['bitrate', { file_size: 1_000_000, duration_ms: 10_000 }, { file_size: 4_000_000, duration_ms: 10_000 }, { file_size: 0 }],
    ['album', { album_id: 2 }, { album_id: 1 }, {}],
    ['album_artist', { album_id: 3 }, { album_artist: 'Band' }, {}],
    ['track_no', { track_no: 1 }, { track_no: 2 }, { track_no: null }],
  ])('sorts by %s and keeps a missing value last in both directions', (field, low, high, missing) => {
    const list = [mk(1, missing), mk(2, high), mk(3, low)];
    expect(ids(list, field, 'asc')).toEqual([3, 2, 1]);
    expect(ids(list, field, 'desc')).toEqual([2, 3, 1]);
  });

  it.each<[TrackSortField, Partial<TrackRecord>, Partial<TrackRecord>]>([
    ['play_time', { total_play_time_ms: 1000 }, { total_play_time_ms: 9000 }],
    ['file_size', { file_size: 10 }, { file_size: 20 }],
    ['plays', { play_count: 1 }, { play_count: 3 }],
    ['date', { modified_time: 5 }, { modified_time: 9 }],
    ['duration', { duration_ms: 1000 }, { duration_ms: 2000 }],
    ['format', { format: 'FLAC' }, { format: 'MP3' }],
    ['title', { title: 'a' }, { title: 'b' }],
    ['artist', { artist: 'a' }, { artist: 'b' }],
  ])('sorts by %s in both directions', (field, low, high) => {
    const list = [mk(1, high), mk(2, low)];
    expect(ids(list, field, 'asc')).toEqual([2, 1]);
    expect(ids(list, field, 'desc')).toEqual([1, 2]);
  });

  it('sorts by track number within the disc', () => {
    const list = [mk(1, { disc_no: 2, track_no: 1 }), mk(2, { disc_no: 1, track_no: 9 }), mk(3, { disc_no: 1, track_no: 2 })];
    expect(ids(list, 'track_no', 'asc')).toEqual([3, 2, 1]);
  });

  it('sorts by quality: bit depth, then sample rate, then format', () => {
    const list = [
      mk(1, { bit_depth: 24, sample_rate: 44100 }),
      mk(2, { bit_depth: 16, sample_rate: 48000 }),
      mk(3, { bit_depth: 24, sample_rate: 96000 }),
      mk(4, { bit_depth: null, sample_rate: 44100, format: 'MP3' }),
      mk(5, { bit_depth: 16, sample_rate: 48000, format: 'ALAC' }),
    ];
    expect(ids(list, 'quality', 'desc')).toEqual([3, 1, 2, 5, 4]);
  });

  it('sorts keys by Camelot number, then letter, whatever the notation', () => {
    const list = [mk(1, { initial_key: '2A' }), mk(2, { initial_key: 'C' }), mk(3, { initial_key: '1B' }), mk(4, { initial_key: 'Am' })];
    // Am = 8A, C = 8B.
    expect(ids(list, 'key', 'asc')).toEqual([3, 1, 4, 2]);
  });
});

describe('trackBitrateKbps', () => {
  it('estimates the average bitrate from size and duration', () => {
    expect(trackBitrateKbps({ file_size: 40_000_000, duration_ms: 320_000 })).toBe(1000);
  });

  it('is null when size or duration is unknown', () => {
    expect(trackBitrateKbps({ file_size: 0, duration_ms: 1000 })).toBeNull();
    expect(trackBitrateKbps({ file_size: 1000, duration_ms: 0 })).toBeNull();
  });
});

describe('camelotSortValue', () => {
  it('orders 1A < 1B < 2A and is null for an unknown key', () => {
    expect(camelotSortValue('1A')).toBeLessThan(camelotSortValue('1B') ?? 0);
    expect(camelotSortValue('1B')).toBeLessThan(camelotSortValue('2A') ?? 0);
    expect(camelotSortValue(null)).toBeNull();
    expect(camelotSortValue('??')).toBeNull();
  });
});

describe('defaultSortOrder', () => {
  it('starts "most / newest / biggest" sorts descending and the rest ascending', () => {
    for (const field of ['plays', 'added', 'rating', 'last_played', 'play_time', 'file_size', 'bitrate', 'quality', 'date'] as const) {
      expect(defaultSortOrder(field)).toBe('desc');
    }
    for (const field of ['default', 'title', 'artist', 'album', 'genre', 'year', 'bpm', 'key', 'track_no', 'duration'] as const) {
      expect(defaultSortOrder(field)).toBe('asc');
    }
  });
});

describe('formatAddedDate', () => {
  it('formats unix seconds as a date with the year', () => {
    expect(formatAddedDate(1_700_000_000, 'en-US')).toContain('2023');
  });

  it('is empty when the date is unknown', () => {
    expect(formatAddedDate(null)).toBe('');
    expect(formatAddedDate(0)).toBe('');
  });
});

describe('Forgotten Gems', () => {
  const now = 1_750_000_000;

  it('requires at least 3 plays and 30 days since last play (or unknown timestamp)', () => {
    expect(isForgottenGem({ play_count: 0, last_played_at: null }, now)).toBe(false);
    expect(isForgottenGem({ play_count: FORGOTTEN_MIN_PLAYS - 1, last_played_at: now - FORGOTTEN_MIN_AGE_SECONDS - 10 }, now)).toBe(false);
    expect(isForgottenGem({ play_count: FORGOTTEN_MIN_PLAYS, last_played_at: now - FORGOTTEN_MIN_AGE_SECONDS + 60 }, now)).toBe(false);
    expect(isForgottenGem({ play_count: FORGOTTEN_MIN_PLAYS, last_played_at: now - FORGOTTEN_MIN_AGE_SECONDS }, now)).toBe(true);
    expect(isForgottenGem({ play_count: FORGOTTEN_MIN_PLAYS, last_played_at: null }, now)).toBe(true);
  });

  it('scores higher-engagement and older tracks above recent low-play tracks', () => {
    const recentLow = forgottenGemScore({ play_count: 3, last_played_at: now - 31 * 86400, is_favorite: false, rating: 0 }, now);
    const oldFavorite = forgottenGemScore({ play_count: 20, last_played_at: now - 120 * 86400, is_favorite: true, rating: 5 }, now);
    expect(oldFavorite).toBeGreaterThan(recentLow);
  });
});

describe('cell formatters', () => {
  it('formats the sample rate without a needless decimal', () => {
    expect(formatSampleRate(44100)).toBe('44.1 kHz');
    expect(formatSampleRate(48000)).toBe('48 kHz');
    expect(formatSampleRate(0)).toBe('');
  });

  it('prefixes the disc only from disc 2 on', () => {
    expect(formatTrackNumber({ disc_no: null, track_no: 3 })).toBe('03');
    expect(formatTrackNumber({ disc_no: 1, track_no: 12 })).toBe('12');
    expect(formatTrackNumber({ disc_no: 2, track_no: 3 })).toBe('2-03');
    expect(formatTrackNumber({ disc_no: 2, track_no: null })).toBe('');
  });

  it('signs the ReplayGain value', () => {
    expect(formatReplayGain(1.234)).toBe('+1.2 dB');
    expect(formatReplayGain(-6)).toBe('-6.0 dB');
    expect(formatReplayGain(0)).toBe('+0.0 dB');
    expect(formatReplayGain(null)).toBe('');
  });
});
