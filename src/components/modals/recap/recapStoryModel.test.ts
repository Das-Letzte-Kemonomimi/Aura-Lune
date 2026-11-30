// @vitest-environment node
import { describe, it, expect } from 'vitest';
import en from '../../../locales/en.json';
import { albumEquivalent, buildSlides, clampIndex, hasListening, rangeTitle, slideCover, tapZone } from './recapStoryModel';
import { emptyRecap, listenedRecap, richRecap, topItem } from '../../../test/recapFixture';

describe('buildSlides', () => {
  it('has no story without listening', () => {
    expect(hasListening(emptyRecap())).toBe(false);
    expect(buildSlides(emptyRecap())).toEqual([]);
  });

  it('keeps only the intro, minutes and summary for a bare recap', () => {
    expect(buildSlides(listenedRecap())).toEqual(['intro', 'minutes', 'summary']);
  });

  it('plays every slide in story order for a rich recap', () => {
    expect(buildSlides(richRecap())).toEqual([
      'intro',
      'minutes',
      'top_artist',
      'top_track',
      'rhythm',
      'sound',
      'audio',
      'habits',
      'summary',
    ]);
  });

  it('skips the audio slide when hi-res and DSP values are all zero', () => {
    const recap = richRecap();
    recap.audiophile.hires_share = 0;
    recap.audiophile.dsp = { tempo_ms: 0, pitch_ms: 0, eq_ms: 0, stems_ms: 0 };
    expect(buildSlides(recap)).not.toContain('audio');
    recap.audiophile.dsp.stems_ms = 1;
    expect(buildSlides(recap)).toContain('audio');
  });

  it('skips the data slides whose data is missing', () => {
    const recap = listenedRecap((r) => {
      r.tops.artists = [topItem('A')];
      r.sound.keys = [{ key: '8B', plays: 1 }];
      r.totals.new_tracks = 2;
    });
    expect(buildSlides(recap)).toEqual(['intro', 'minutes', 'top_artist', 'sound', 'habits', 'summary']);
  });
});

describe('rangeTitle', () => {
  const title = (selection: Parameters<typeof rangeTitle>[0]) => rangeTitle(selection, en, 'en');

  it('names rolling ranges by their length', () => {
    expect(title({ preset: 'last_30_days', year: 2024, month: 3 })).toBe('Last 30 days');
    expect(title({ preset: 'last_7_days', year: 2024, month: 3 })).toBe('Last 7 days');
    expect(title({ preset: 'all_time', year: 2024, month: 3 })).toBe('All Time');
  });

  it('names calendar ranges by month and year', () => {
    expect(title({ preset: 'month', year: 2026, month: 11 })).toBe('Your November 2026');
    expect(title({ preset: 'year', year: 2026, month: 1 })).toBe('Your 2026');
  });
});

describe('albumEquivalent', () => {
  it('counts whole albums of ten average tracks', () => {
    expect(albumEquivalent(7 * 3_600_000, 210_000)).toBe(12);
    expect(albumEquivalent(2_000_000, 200_000)).toBe(1);
    expect(albumEquivalent(1_999_999, 200_000)).toBe(0);
  });

  it('assumes a typical track length when none is known', () => {
    expect(albumEquivalent(2_100_000, 0)).toBe(1);
  });
});

describe('tapZone and clampIndex', () => {
  it('maps the outer thirds to navigation and the middle to nothing', () => {
    expect(tapZone(10, 300)).toBe('prev');
    expect(tapZone(150, 300)).toBe('none');
    expect(tapZone(290, 300)).toBe('next');
    expect(tapZone(5, 0)).toBe('none');
  });

  it('keeps the index inside the slides', () => {
    expect(clampIndex(-3, 5)).toBe(0);
    expect(clampIndex(9, 5)).toBe(4);
    expect(clampIndex(2, 5)).toBe(2);
    expect(clampIndex(1, 0)).toBe(0);
  });
});

describe('slideCover', () => {
  it('uses the subject of the slide and falls back to any cover', () => {
    const recap = listenedRecap((r) => {
      r.tops.artists = [topItem('A', { cover_path: 'cover://artist' })];
      r.tops.tracks = [topItem('T', { cover_path: null }), topItem('T2', { cover_path: 'cover://track' })];
    });
    expect(slideCover('top_artist', recap)).toBe('cover://artist');
    expect(slideCover('top_track', recap)).toBe('cover://track');
    expect(slideCover('minutes', recap)).toBe('cover://track');
    expect(slideCover('minutes', emptyRecap())).toBeNull();
  });
});
