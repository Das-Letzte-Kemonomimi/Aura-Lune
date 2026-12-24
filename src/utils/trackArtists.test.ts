// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { artistsOf } from './trackArtists';

describe('artistsOf', () => {
  const byTrack = new Map([[7, ['Aiko', 'Miwa']]]);

  it('names the credited artists instead of the tag', () => {
    expect(artistsOf({ id: 7, artist: 'aiko, miwa feat. Ado' }, byTrack)).toEqual(['Aiko', 'Miwa']);
  });

  it('falls back to the tag of a track without credits', () => {
    expect(artistsOf({ id: 9, artist: ' New ' }, byTrack)).toEqual(['New']);
    expect(artistsOf({ id: 9, artist: ' ' })).toEqual([]);
  });
});
