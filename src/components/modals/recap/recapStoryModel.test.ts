// @vitest-environment node
import { describe, it, expect } from 'vitest';
import en from '../../../locales/en.json';
import {
  albumEquivalent,
  artistCovers,
  buildSlides,
  clampIndex,
  hasListening,
  headlineSize,
  rangeTitle,
  slideDurationMs,
  soundtrackFor,
  soundtrackStartSec,
  storyCovers,
  tapZone,
  topDecade,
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
      'top_track',
      'more_tracks',
      'genre',
      'rhythm',
      'summary',
    ]);
  });

  it('shows the rest of a list only when there is more than its #1', () => {
    const recap = listenedRecap((r) => {
      r.tops.artists = [topItem('A'), topItem('B')];
      r.tops.tracks = [topItem('T', { id: 1 })];
    });
    expect(buildSlides(recap)).toEqual(['intro', 'minutes', 'top_artist', 'more_artists', 'top_track', 'summary']);
  });

  it('has a genre slide for a known genre or a known decade', () => {
    const genre = listenedRecap((r) => (r.tops.genres = [topItem('Synthwave')]));
    const decade = listenedRecap((r) => (r.sound.decades = [{ decade: 1990, plays: 1 }]));
    expect(buildSlides(genre)).toContain('genre');
    expect(buildSlides(decade)).toContain('genre');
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

describe('artistCovers', () => {
  it("shows only the top artist's own covers, each once", () => {
    const recap = listenedRecap((r) => {
      r.tops.artists = [topItem('Moon', { cover_path: 'c://moon' }), topItem('Sun', { cover_path: 'c://sun' })];
      r.tops.albums = [
        topItem('Day', { subtitle: 'Sun', cover_path: 'c://day' }),
        topItem('Night', { subtitle: 'Moon', cover_path: 'c://night' }),
        topItem('Dusk', { subtitle: 'Moon' }),
      ];
      r.tops.tracks = [
        topItem('T1', { subtitle: 'Moon', cover_path: 'c://night' }),
        topItem('T2', { subtitle: 'Moon', cover_path: 'c://single' }),
      ];
    });
    expect(artistCovers(recap)).toEqual(['c://moon', 'c://night', 'c://single']);
    expect(storyCovers(recap)).toEqual(['c://day', 'c://night', 'c://single', 'c://moon', 'c://sun']);
  });

  it('has none without a top artist', () => {
    expect(artistCovers(emptyRecap())).toEqual([]);
  });
});

describe('topDecade', () => {
  it('is the most played decade, the older one on a tie', () => {
    const decades = (list: [number, number][]) =>
      topDecade(listenedRecap((r) => (r.sound.decades = list.map(([decade, plays]) => ({ decade, plays })))));
    expect(decades([[1980, 2], [2010, 9]])).toBe(2010);
    expect(decades([[2010, 4], [1980, 4]])).toBe(1980);
    expect(decades([])).toBeNull();
  });
});

describe('headlineSize', () => {
  it('shrinks for long names and for long words', () => {
    expect(headlineSize('Kitsune')).toBe('huge');
    expect(headlineSize('Godspeed You! Black Emperor')).toBe('large');
    expect(headlineSize('Einstürzende')).toBe('large');
    expect(headlineSize('Rindfleischetikettierung')).toBe('medium');
    expect(headlineSize('A very long title that goes on and on for a while')).toBe('medium');
  });
});

describe('slideDurationMs', () => {
  it('waits on the intro and the end and gives lists the longest time', () => {
    expect(slideDurationMs('intro')).toBeNull();
    expect(slideDurationMs('summary')).toBeNull();
    expect(slideDurationMs('more_artists')).toBeGreaterThan(slideDurationMs('minutes') ?? 0);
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
    expect(soundtrackFor('rhythm', recap)).toBe(2);
  });

  it("plays the top artist's own track on the artist slides", () => {
    const recap = listenedRecap((r) => {
      r.tops.artists = [topItem('Moon')];
      r.tops.tracks = [topItem('A', { id: 1, subtitle: 'Sun' }), topItem('B', { id: 2, subtitle: 'Moon' })];
    });
    expect(soundtrackFor('top_artist', recap)).toBe(2);
    expect(soundtrackFor('more_artists', recap)).toBe(2);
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
