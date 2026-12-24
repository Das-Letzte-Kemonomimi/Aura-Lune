// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AlbumRecord } from '../types/library';
import { buildAlbumLookup, findAlbum } from './albumLookup';

const album = (id: number, title: string, album_artist: string): AlbumRecord => ({ id, title, album_artist, year: null, cover_path: null });

describe('findAlbum', () => {
  const lookup = buildAlbumLookup([album(1, 'Greatest Hits', 'Queen'), album(2, 'Greatest Hits', 'ABBA'), album(3, 'Żółć', 'Beyoncé')]);

  it('tells albums with the same title apart by their artist', () => {
    expect(findAlbum(lookup, 'Greatest Hits', 'ABBA')?.id).toBe(2);
    expect(findAlbum(lookup, 'Greatest Hits', 'Someone Else')).toBeNull();
  });

  it('ignores case, accents and outer spaces', () => {
    expect(findAlbum(lookup, ' zolc ', 'BEYONCE')?.id).toBe(3);
  });

  it('finds nothing without a title or an artist', () => {
    expect(findAlbum(lookup, '', 'Queen')).toBeNull();
    expect(findAlbum(lookup, 'Greatest Hits', null)).toBeNull();
  });
});
