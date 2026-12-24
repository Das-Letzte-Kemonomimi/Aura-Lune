// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { artistsOf, primaryArtistsByTrack } from './trackArtists';

const index = [
  { id: 1, name: 'Aiko', primary_track_ids: [7, 8], other_track_ids: [] },
  { id: 2, name: 'Miwa', primary_track_ids: [7], other_track_ids: [8] },
];

describe('artistsOf', () => {
  it('names every primary artist and leaves guests out', () => {
    const byTrack = primaryArtistsByTrack(index);
    expect(artistsOf({ id: 7, artist: 'aiko, miwa' }, byTrack)).toEqual(['Aiko', 'Miwa']);
    expect(artistsOf({ id: 8, artist: 'AIKO feat. Miwa' }, byTrack)).toEqual(['Aiko']);
  });

  it('falls back to the tag of a track without credits', () => {
    expect(artistsOf({ id: 9, artist: ' New ' }, primaryArtistsByTrack(index))).toEqual(['New']);
    expect(artistsOf({ id: 9, artist: ' ' }, primaryArtistsByTrack(null))).toEqual([]);
  });
});
