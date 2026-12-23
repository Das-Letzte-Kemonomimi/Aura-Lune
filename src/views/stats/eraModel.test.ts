// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildEraBuckets, parseEraGranularity } from './eraModel';

describe('eraModel', () => {
  const sound = {
    decades: [
      { decade: 1990, plays: 3 },
      { decade: 2020, plays: 5 },
    ],
    release_years: [
      { year: 1992, plays: 1 },
      { year: 1997, plays: 2 },
      { year: 2020, plays: 2 },
      { year: 2021, plays: 3 },
    ],
  };

  it('groups release years into 10-year, 5-year, and 1-year buckets', () => {
    expect(buildEraBuckets(sound, '10y', '{0}s')).toEqual([
      { startYear: 1990, label: '1990s', plays: 3 },
      { startYear: 2020, label: '2020s', plays: 5 },
    ]);

    expect(buildEraBuckets(sound, '5y', '{0}s')).toEqual([
      { startYear: 1990, label: '1990–94', plays: 1 },
      { startYear: 1995, label: '1995–99', plays: 2 },
      { startYear: 2020, label: '2020–24', plays: 5 },
    ]);

    expect(buildEraBuckets(sound, '1y', '{0}s')).toEqual([
      { startYear: 1992, label: '1992', plays: 1 },
      { startYear: 1997, label: '1997', plays: 2 },
      { startYear: 2020, label: '2020', plays: 2 },
      { startYear: 2021, label: '2021', plays: 3 },
    ]);
  });

  it('falls back to decades when release_years is empty', () => {
    expect(buildEraBuckets({ decades: [{ decade: 1990, plays: 4 }], release_years: [] }, '10y', '{0}s')).toEqual([
      { startYear: 1990, label: '1990s', plays: 4 },
    ]);
  });

  it('parses persisted granularity with 10y fallback', () => {
    expect(parseEraGranularity('5y')).toBe('5y');
    expect(parseEraGranularity('1y')).toBe('1y');
    expect(parseEraGranularity('bogus')).toBe('10y');
    expect(parseEraGranularity(null)).toBe('10y');
  });
});
