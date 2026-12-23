// @vitest-environment node
import { describe, it, expect } from 'vitest';
import en from '../../../locales/en.json';
import {
  albumEquivalent,
  buildSlides,
  clampIndex,
  hasListening,
  rangeTitle,
  slideCover,
  slideDurationMs,
  slideThemes,
  soundtrackFor,
  soundtrackStartSec,
  tapZone,
} from './recapStoryModel';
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
      'top_tracks',
      'top_track',
      'sound',
      'rhythm',
      'audio',
      'habits',
      'summary',
    ]);
  });

  it('skips the audio slide when hi-res and DSP values are all zero', () => {
    const recap = richRecap();
    recap.audiophile.hires_share = 0;
    recap.audiophile.dsp = { tempo_ms: 0, pitch_ms: 0, eq_ms: 0, stems_ms: 0, tracked_ms: 1 };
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

  it('counts down only when there is more than one entry, and reveals the top genre', () => {
    const recap = listenedRecap((r) => {
      r.tops.artists = [topItem('A'), topItem('B')];
      r.tops.tracks = [topItem('T', { id: 1 })];
      r.tops.genres = [topItem('Synthwave')];
    });
    expect(buildSlides(recap)).toEqual(['intro', 'minutes', 'top_artists', 'top_artist', 'top_track', 'genre', 'summary']);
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
  it('goes back from the left third and forward from anywhere else', () => {
    expect(tapZone(10, 300)).toBe('prev');
    expect(tapZone(150, 300)).toBe('next');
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

describe('slideDurationMs', () => {
  it('waits on the intro and the end and gives countdowns the longest time', () => {
    expect(slideDurationMs('intro')).toBeNull();
    expect(slideDurationMs('summary')).toBeNull();
    expect(slideDurationMs('top_artists')).toBeGreaterThan(slideDurationMs('minutes') ?? 0);
    expect(slideDurationMs('top_track')).toBeGreaterThan(slideDurationMs('sound') ?? 0);
  });
});

describe('slideThemes', () => {
  it('never gives two neighbouring slides the same colours', () => {
    const stories = [
      buildSlides(richRecap()),
      ['intro', 'minutes', 'summary'] as const,
      // `top_track` and `summary` share a preferred scheme with `intro`: they must still differ from their neighbours.
      ['intro', 'top_track', 'summary'] as const,
      ['minutes', 'sound'] as const,
    ];
    for (const slides of stories) {
      const themes = slideThemes([...slides]);
      expect(themes).toHaveLength(slides.length);
      themes.slice(1).forEach((theme, i) => expect(theme).not.toBe(themes[i]));
    }
  });
});

describe('soundtrackFor', () => {
  it('plays nothing without a playable top track', () => {
    expect(soundtrackFor('minutes', emptyRecap())).toBeNull();
    expect(soundtrackFor('minutes', listenedRecap((r) => (r.tops.tracks = [topItem('No id')])))).toBeNull();
  });

  it('plays the #1 track on the track slides and falls back to the last entry of a short list', () => {
    const recap = richRecap();
    expect(soundtrackFor('top_track', recap)).toBe(1);
    expect(soundtrackFor('summary', recap)).toBe(1);
    expect(soundtrackFor('minutes', recap)).toBe(2);
    expect(soundtrackFor('habits', recap)).toBe(2);
  });

  it("plays the top artist's own track on the artist slides", () => {
    const recap = listenedRecap((r) => {
      r.tops.artists = [topItem('Moon')];
      r.tops.tracks = [topItem('A', { id: 1, subtitle: 'Sun' }), topItem('B', { id: 2, subtitle: 'Moon' })];
    });
    expect(soundtrackFor('top_artist', recap)).toBe(2);
    expect(soundtrackFor('top_artists', recap)).toBe(2);
  });
});

describe('soundtrackStartSec', () => {
  it('starts about a third in, never in the last 20 seconds', () => {
    expect(soundtrackStartSec(200)).toBe(60);
    expect(soundtrackStartSec(25)).toBe(5);
    expect(soundtrackStartSec(10)).toBe(0);
    expect(soundtrackStartSec(Number.NaN)).toBe(0);
    expect(soundtrackStartSec(Infinity)).toBe(0);
  });
});
