// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { TrackRecord } from '../../../types/library';
import { albumDecades, matchesTrackFilters, NO_TRACK_FILTERS, smartDraftFromFilters, trackFilterQuery, type TrackFilters } from './libraryFilterModel';

const track = (values: Partial<TrackRecord>) => ({ id: 1, title: 'Song', artist: 'Singer', ...values }) as TrackRecord;
const only = (patch: Partial<TrackFilters>): TrackFilters => ({ ...NO_TRACK_FILTERS, ...patch });

describe('matchesTrackFilters', () => {
  it('takes each range up to, but not including, its upper edge', () => {
    expect(matchesTrackFilters(track({ bpm: 89.9 }), only({ tempo: 'slow' }))).toBe(true);
    expect(matchesTrackFilters(track({ bpm: 90 }), only({ tempo: 'slow' }))).toBe(false);
    expect(matchesTrackFilters(track({ bpm: 90 }), only({ tempo: 'medium' }))).toBe(true);
    expect(matchesTrackFilters(track({ bpm: 120 }), only({ tempo: 'fast' }))).toBe(true);
  });

  it('never matches a track without the filtered value', () => {
    expect(matchesTrackFilters(track({}), only({ tempo: 'slow' }))).toBe(false);
    expect(matchesTrackFilters(track({}), only({ key: '8A' }))).toBe(false);
    expect(matchesTrackFilters(track({}), only({ decade: 1990 }))).toBe(false);
    expect(matchesTrackFilters(track({}), only({ minRating: 3 }))).toBe(false);
  });

  it('reads one of several genres, any key notation and the album year', () => {
    expect(matchesTrackFilters(track({ genre: 'Jazz; Rock' }), only({ genre: 'Rock' }))).toBe(true);
    expect(matchesTrackFilters(track({ initial_key: 'Am' }), only({ key: '8A' }))).toBe(true);
    expect(matchesTrackFilters(track({}), only({ decade: 1990 }), 1997)).toBe(true);
  });
});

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
