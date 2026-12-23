// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { TrackRecord } from '../../../types/library';
import {
  albumYearSortValue,
  buildAlbumMinYearMap,
  buildAlbumStats,
  compareOptionalNumber,
  formatAlbumYears,
  MIXED_FORMAT,
  resolveAlbumYears,
} from './albumModel';

const track = (over: Partial<TrackRecord>): TrackRecord =>
  ({ id: 1, title: 't', artist: 'A', album_id: 1, format: 'flac', duration_ms: 1000, sample_rate: 44100, ...over }) as TrackRecord;

describe('buildAlbumStats', () => {
  it('sums tracks, duration, plays and heard tracks per album', () => {
    const stats = buildAlbumStats([
      track({ id: 1, play_count: 3 }),
      track({ id: 2, play_count: 0, duration_ms: 2000 }),
      track({ id: 3, album_id: 2, play_count: 1 }),
    ]);
    expect(stats.get(1)).toMatchObject({ trackCount: 2, durationMs: 3000, playCount: 3, heardCount: 1, format: 'FLAC', years: [] });
    expect(stats.get(2)).toMatchObject({ trackCount: 1, playCount: 1, heardCount: 1, years: [] });
  });

  it('collects unique positive release years sorted ascending per album', () => {
    const stats = buildAlbumStats([
      track({ id: 1, year: 2012 }),
      track({ id: 2, year: 2010 }),
      track({ id: 3, year: 2012 }),
      track({ id: 4, year: null }),
      track({ id: 5, year: 0 }),
    ]);
    expect(stats.get(1)?.years).toEqual([2010, 2012]);
  });

  it('reports mixed formats', () => {
    const stats = buildAlbumStats([track({ id: 1, format: 'flac' }), track({ id: 2, format: 'mp3' })]);
    expect(stats.get(1)?.format).toBe(MIXED_FORMAT);
  });

  it('flags hi-res when any track is hi-res', () => {
    const stats = buildAlbumStats([track({ id: 1 }), track({ id: 2, bit_depth: 24 })]);
    expect(stats.get(1)?.hiRes).toBe(true);
    expect(buildAlbumStats([track({ id: 3 })]).get(1)?.hiRes).toBe(false);
  });

  it('treats an unheard album and a missing play count as zero', () => {
    const stats = buildAlbumStats([track({ id: 1, play_count: undefined }), track({ id: 2 })]);
    expect(stats.get(1)).toMatchObject({ playCount: 0, heardCount: 0 });
  });

  it('ignores tracks without an album', () => {
    expect(buildAlbumStats([track({ album_id: null })]).size).toBe(0);
  });
});

describe('album year helpers', () => {
  it('prefers per-track years and falls back to album.year', () => {
    expect(resolveAlbumYears({ year: 2020 }, { years: [2010, 2012] })).toEqual([2010, 2012]);
    expect(resolveAlbumYears({ year: 2020 }, { years: [] })).toEqual([2020]);
    expect(resolveAlbumYears({ year: null }, { years: [] })).toEqual([]);
    expect(resolveAlbumYears({ year: 0 })).toEqual([]);
  });

  it('formats single, pair, and multi-year ranges cleanly', () => {
    expect(formatAlbumYears([])).toBe('');
    expect(formatAlbumYears([2024])).toBe('2024');
    expect(formatAlbumYears([2010, 2011])).toBe('2010–2011');
    expect(formatAlbumYears([2010, 2015])).toBe('2010, 2015');
    expect(formatAlbumYears([2010, 2011, 2012])).toBe('2010–2012');
    expect(formatAlbumYears([2008, 2010, 2014])).toBe('2008–2014');
  });

  it('sorts albums with missing years last in both ascending and descending order', () => {
    const minYears = buildAlbumMinYearMap([
      track({ id: 1, album_id: 1, year: 2012 }),
      track({ id: 2, album_id: 1, year: 2010 }),
      track({ id: 3, album_id: 2, year: 2015 }),
    ]);
    const y1 = albumYearSortValue({ id: 1, year: 2012 }, minYears);
    const y2 = albumYearSortValue({ id: 2, year: null }, minYears);
    const y3 = albumYearSortValue({ id: 3, year: 2005 }, minYears);
    const yMissing = albumYearSortValue({ id: 4, year: null }, minYears);

    expect([y1, y2, y3, yMissing].sort((a, b) => compareOptionalNumber(a, b, 'asc'))).toEqual([2005, 2010, 2015, null]);
    expect([y1, y2, y3, yMissing].sort((a, b) => compareOptionalNumber(a, b, 'desc'))).toEqual([2015, 2010, 2005, null]);
  });
});
