// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useArtistsIndex } from './useArtistsIndex';
import type { AlbumRecord, ArtistSummary } from '../types/library';

const summary = (name: string, overrides: Partial<ArtistSummary> = {}): ArtistSummary => ({
  name, track_count: 1, guest_count: 0, album_count: 1, play_count: 0, duration_ms: 1000, cover_album_id: null, ...overrides,
});

const albums: AlbumRecord[] = [{ id: 10, title: 'Album A', album_artist: 'Beta', year: 2020, cover_path: 'cover-10.jpg' }];
const artists = [summary(''), summary('beta', { cover_album_id: 10 }), summary('Édith'), summary('Alpha 10'), summary('Alpha 9')];

const list = (search: string, enabled = true) =>
  renderHook(() => useArtistsIndex({ artists, albums, search, unknownArtist: 'Unknown', enabled })).result.current;

describe('useArtistsIndex', () => {
  afterEach(cleanup);

  it('sorts the artists by name and names the one without a tag', () => {
    const items = list('');
    expect(items.map((a) => a.name)).toEqual(['Alpha 9', 'Alpha 10', 'beta', 'Édith', 'Unknown']);
    expect(items[4].key).toBe('');
    expect(items[2].sampleCover).toBe('cover-10.jpg');
  });

  it('finds artists without regard to case and accents', () => {
    expect(list('EDITH').map((a) => a.name)).toEqual(['Édith']);
  });

  it('lists nothing while the Artists view is closed', () => {
    expect(list('', false)).toEqual([]);
  });
});
