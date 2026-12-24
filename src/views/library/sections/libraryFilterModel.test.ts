// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { albumDecades, NO_TRACK_FILTERS, smartDraftFromFilters, trackFilterQuery, type TrackFilters } from './libraryFilterModel';

const only = (patch: Partial<TrackFilters>): TrackFilters => ({ ...NO_TRACK_FILTERS, ...patch });

it('sends an open tempo range as one missing edge', () => {
  expect(trackFilterQuery(only({ tempo: 'fast' }))).toMatchObject({ min_bpm: 120, max_bpm: null });
  expect(trackFilterQuery(NO_TRACK_FILTERS)).toMatchObject({ min_bpm: null, max_bpm: null, decade: null });
});

it('lists every decade once, newest first', () => {
  expect(albumDecades([{ year: 1999 }, { year: 2004 }, { year: 1991 }, { year: null }, { year: 0 }])).toEqual([2000, 1990]);
});

describe('smartDraftFromFilters', () => {
  it('turns filters and the collection into rules', () => {
    const draft = smartDraftFromFilters(only({ genre: 'Jazz', minRating: 4, tempo: 'medium', key: '8A' }), ['flac', null], 'favorites');
    expect(draft?.rules.map(({ field, op, value, value2 }) => [field, op, value, value2])).toEqual([
      ['format', 'contains', 'FLAC', ''],
      ['genre', 'contains', 'Jazz', ''],
      ['rating', 'at_least', '4', ''],
      ['bpm', 'between', '90', '120'],
      ['key', 'is', '8A', ''],
      ['favorite', 'is', 'true', ''],
    ]);
  });

  it('has no draft when no filter can be a rule', () => {
    expect(smartDraftFromFilters(only({ decade: 1990 }), ['all', null], 'all')).toBeNull();
  });
});
