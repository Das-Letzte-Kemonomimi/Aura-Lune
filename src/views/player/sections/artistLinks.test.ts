import { describe, it, expect } from 'vitest';
import { buildArtistSegments, primaryArtistName } from './artistLinks';
import type { TrackArtist } from '../../../types/library';

const efArtists: TrackArtist[] = [
  { id: 1, name: 'Yuuko', role: 'primary' },
  { id: 2, name: 'Kei', role: 'primary' },
  { id: 3, name: 'Miyako', role: 'primary' },
  { id: 4, name: 'Mizuki', role: 'primary' },
];

describe('buildArtistSegments', () => {
  it('links each credited artist while keeping separators plain', () => {
    expect(buildArtistSegments('Yuuko, Kei, Miyako & Mizuki', efArtists)).toEqual([
      { text: 'Yuuko', artistName: 'Yuuko' },
      { text: ', ', artistName: null },
      { text: 'Kei', artistName: 'Kei' },
      { text: ', ', artistName: null },
      { text: 'Miyako', artistName: 'Miyako' },
      { text: ' & ', artistName: null },
      { text: 'Mizuki', artistName: 'Mizuki' },
    ]);
  });

  it('prefers the longer artist name when one name is a prefix of another', () => {
    const artists: TrackArtist[] = [
      { id: 1, name: 'Kai', role: 'primary' },
      { id: 2, name: 'Kai Sato', role: 'primary' },
    ];
    expect(buildArtistSegments('Kai Sato feat. Kai', artists)).toEqual([
      { text: 'Kai Sato', artistName: 'Kai Sato' },
      { text: ' feat. ', artistName: null },
      { text: 'Kai', artistName: 'Kai' },
    ]);
  });

  it('does not match an artist name inside another word', () => {
    const artists: TrackArtist[] = [{ id: 1, name: 'A', role: 'primary' }];
    expect(buildArtistSegments('Alan feat. A', artists)).toEqual([
      { text: 'Alan feat. ', artistName: null },
      { text: 'A', artistName: 'A' },
    ]);
  });

  it('matches case-insensitively while preserving displayed casing and returning canonical artist name', () => {
    const artists: TrackArtist[] = [{ id: 1, name: 'In Extremo', role: 'primary' }];
    expect(buildArtistSegments('in extremo', artists)).toEqual([
      { text: 'in extremo', artistName: 'In Extremo' },
    ]);
  });

  it('returns an unlinked segment when credits are empty or do not appear in the displayed text', () => {
    expect(buildArtistSegments('Unknown Artist', [])).toEqual([{ text: 'Unknown Artist', artistName: null }]);
    expect(buildArtistSegments('Yuko', [{ id: 1, name: 'Yuuko', role: 'primary' }])).toEqual([
      { text: 'Yuko', artistName: null },
    ]);
  });

  it('returns an empty list for an empty display string', () => {
    expect(buildArtistSegments('', efArtists)).toEqual([]);
  });
});

describe('primaryArtistName', () => {
  it('picks the first primary artist or falls back to the first credited artist', () => {
    expect(
      primaryArtistName([
        { id: 1, name: 'Guest', role: 'featured' },
        { id: 2, name: 'Host', role: 'primary' },
      ]),
    ).toBe('Host');
    expect(primaryArtistName([{ id: 1, name: 'Voice', role: 'voice' }])).toBe('Voice');
    expect(primaryArtistName([])).toBeNull();
  });
});
