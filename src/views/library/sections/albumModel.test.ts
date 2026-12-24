// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  albumYearSortValue,
  albumYears,
  compareOptionalNumber,
  formatAlbumYears,
} from './albumModel';

describe('album year helpers', () => {
  it('collects the distinct years of the tracks and falls back to the album year', () => {
    expect(albumYears({ year: 2020 }, [{ year: 2012 }, { year: 2010 }, { year: 2012 }, { year: null }, { year: 0 }])).toEqual([2010, 2012]);
    expect(albumYears({ year: 2020 }, [{ year: null }])).toEqual([2020]);
    expect(albumYears({ year: 0 }, [])).toEqual([]);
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
    const y1 = albumYearSortValue({ year: 2012, min_year: 2010 });
    const y2 = albumYearSortValue({ year: null, min_year: 2015 });
    const y3 = albumYearSortValue({ year: 2005 });
    const yMissing = albumYearSortValue({ year: null, min_year: null });

    expect([y1, y2, y3, yMissing].sort((a, b) => compareOptionalNumber(a, b, 'asc'))).toEqual([2005, 2010, 2015, null]);
    expect([y1, y2, y3, yMissing].sort((a, b) => compareOptionalNumber(a, b, 'desc'))).toEqual([2015, 2010, 2005, null]);
  });
});
