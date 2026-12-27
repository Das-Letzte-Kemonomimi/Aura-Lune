// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AlbumRecord, TrackRecord } from '../../types/library';
import type { Playlist } from '../../types/playlist';
import {
  computeCollectionSummary,
  computePlaylistDetailStats,
  deduplicateTrackIds,
  deriveLivePlaylistCovers,
  filterAndSortPlaylistEntries,
  filterAndSortPlaylists,
} from './playlistModel';

function makePlaylist(overrides: Partial<Playlist> & { id: number; name: string }): Playlist {
  return {
    created_at: 1000,
    updated_at: 1000,
    track_count: 0,
    description: '',
    pinned: false,
    total_duration_ms: 0,
    cover_urls: [],
    cover_album_ids: [],
    custom_cover_url: null,
    preview_artists: [],
    has_hi_res: false,
    ...overrides,
  };
}

function makeTrack(overrides: Partial<TrackRecord> & { id: number; title: string }): TrackRecord {
  return {
    path: `/m/${overrides.id}.flac`,
    artist: 'Artist',
    album_artist: null,
    album_id: null,
    disc_no: null,
    track_no: null,
    duration_ms: 180_000,
    format: 'FLAC',
    sample_rate: 44100,
    channels: 2,
    bit_depth: 16,
    file_size: 1000,
    modified_time: 1000,
    added_at: 1000,
    ...overrides,
  };
}

describe('playlistModel', () => {
  it('computes collection summary totals across playlists', () => {
    const summary = computeCollectionSummary([
      makePlaylist({ id: 1, name: 'A', track_count: 4, total_duration_ms: 600_000 }),
      makePlaylist({ id: 2, name: 'B', track_count: 6, total_duration_ms: 900_000 }),
    ]);
    expect(summary).toEqual({ playlistCount: 2, totalTracks: 10, totalDurationMs: 1_500_000 });
  });

  it('filters by name/description/artists and sorts pinned playlists first', () => {
    const pls = [
      makePlaylist({ id: 1, name: 'Chill Beats', updated_at: 300, preview_artists: ['Nujabes'], pinned: false }),
      makePlaylist({ id: 2, name: 'Anime OP', updated_at: 100, description: 'High energy', pinned: true }),
      makePlaylist({ id: 3, name: 'Midnight', updated_at: 500, preview_artists: ['ReoNa'], pinned: false }),
    ];

    const sorted = filterAndSortPlaylists(pls, '', 'updated');
    expect(sorted.map((p) => p.id)).toEqual([2, 3, 1]);

    expect(filterAndSortPlaylists(pls, 'energy', 'name').map((p) => p.id)).toEqual([2]);
    expect(filterAndSortPlaylists(pls, 'nujabes', 'name').map((p) => p.id)).toEqual([1]);
  });

  it('computes detail stats including artists, albums, BPM range, and duplicate count', () => {
    const stats = computePlaylistDetailStats([
      makeTrack({ id: 1, title: 'One', artist: 'Band A', album_id: 10, bpm: 120, bit_depth: 24, format: 'flac' }),
      makeTrack({ id: 2, title: 'Two', artist: 'band a', album_id: 11, bpm: 145, format: 'opus' }),
      makeTrack({ id: 1, title: 'One', artist: 'Band A', album_id: 10, bpm: 120, format: 'flac' }),
    ]);

    expect(stats.trackCount).toBe(3);
    expect(stats.uniqueArtistCount).toBe(1);
    expect(stats.uniqueAlbumCount).toBe(2);
    expect(stats.hasHiRes).toBe(true);
    expect(stats.uniqueFormats).toEqual(['FLAC', 'OPUS']);
    expect(stats.bpmRange).toEqual([120, 145]);
    expect(stats.duplicateCount).toBe(1);
  });

  it('counts canonical artists when their credits are known', () => {
    const tracks = [
      makeTrack({ id: 1, title: 'One', artist: 'Aiko, Miwa' }),
      makeTrack({ id: 2, title: 'Two', artist: 'aiko feat. Guest' }),
      makeTrack({ id: 3, title: 'Three', artist: 'Miwa' }),
    ];
    const credits = new Map([[1, ['Aiko', 'Miwa']], [2, ['Aiko']], [3, ['Miwa']]]);
    expect(computePlaylistDetailStats(tracks, credits).uniqueArtistCount).toBe(2);
  });

  it('deduplicates track IDs keeping first occurrence order', () => {
    const ids = deduplicateTrackIds([
      makeTrack({ id: 3, title: 'C' }),
      makeTrack({ id: 1, title: 'A' }),
      makeTrack({ id: 3, title: 'C' }),
      makeTrack({ id: 2, title: 'B' }),
    ]);
    expect(ids).toEqual([3, 1, 2]);
  });

  it('derives up to 4 live deduplicated covers from tracks and albumsById', () => {
    const albums = new Map<number, AlbumRecord>([
      [1, { id: 1, title: 'A1', album_artist: 'X', year: null, cover_path: '/1.jpg' }],
      [2, { id: 2, title: 'A2', album_artist: 'X', year: null, cover_path: '/2.jpg' }],
      [3, { id: 3, title: 'A3', album_artist: 'X', year: null, cover_path: '/3.jpg' }],
      [4, { id: 4, title: 'A4', album_artist: 'X', year: null, cover_path: '/4.jpg' }],
      [5, { id: 5, title: 'A5', album_artist: 'X', year: null, cover_path: '/5.jpg' }],
    ]);
    const tracks = [1, 1, 2, 3, 4, 5].map((albId, idx) =>
      makeTrack({ id: idx + 1, title: `T${idx}`, album_id: albId }),
    );
    const derived = deriveLivePlaylistCovers(makePlaylist({ id: 1, name: 'Mix' }), tracks, albums);
    expect(derived.coverUrls).toEqual(['/1.jpg', '/2.jpg', '/3.jpg', '/4.jpg']);
    expect(derived.coverAlbumIds).toEqual([1, 2, 3, 4]);
  });

  it('preserves original entryIndex when filtering and sorting playlist tracks', () => {
    const albums = new Map<number, AlbumRecord>([
      [10, { id: 10, title: 'Zeta', album_artist: 'A', year: null, cover_path: null }],
    ]);
    const tracks = [
      makeTrack({ id: 1, title: 'Beta', artist: 'B', album_id: 10, duration_ms: 200 }),
      makeTrack({ id: 2, title: 'Alpha', artist: 'A', duration_ms: 100 }),
      makeTrack({ id: 3, title: 'Gamma', artist: 'C', duration_ms: 300 }),
    ];

    const filtered = filterAndSortPlaylistEntries(tracks, albums, 'zeta', 'default', 'asc');
    expect(filtered.map((e) => e.entryIndex)).toEqual([0]);

    const sortedByTitle = filterAndSortPlaylistEntries(tracks, albums, '', 'title', 'asc');
    expect(sortedByTitle.map((e) => ({ id: e.track.id, entryIndex: e.entryIndex }))).toEqual([
      { id: 2, entryIndex: 1 },
      { id: 1, entryIndex: 0 },
      { id: 3, entryIndex: 2 },
    ]);
  });

  it('takes one cover per song from songs without an album', () => {
    const albums = new Map<number, AlbumRecord>([
      [1, { id: 1, title: 'Unknown Album', album_artist: 'X', year: null, cover_path: null, is_placeholder: true }],
      [2, { id: 2, title: 'A2', album_artist: 'X', year: null, cover_path: '/2.jpg' }],
    ]);
    const songs = [[1, 1], [2, 2], [3, 1], [1, 1], [4, 1]].map(([id, album_id]) => makeTrack({ id, title: 'T', album_id }));
    const derived = deriveLivePlaylistCovers(makePlaylist({ id: 1, name: 'Mix' }), songs, albums);
    expect(derived.coverAlbumIds).toEqual([1, 2, 1, 1]);
    expect(derived.coverUrls.map((url) => url.match(/track\/\d+/)?.[0] ?? url)).toEqual(['track/1', '/2.jpg', 'track/3', 'track/4']);
  });

  it('takes the own cover of songs whose picture differs in their album', () => {
    const albums = new Map<number, AlbumRecord>([
      [1, { id: 1, title: 'Mixed', album_artist: 'X', year: null, cover_path: '/1.jpg', mixed_covers: true }],
    ]);
    // The third song has the picture of the first, which counts once.
    const songs = ['a', null, 'a', 'b'].map((cover_hash, i) => makeTrack({ id: i + 1, title: 'T', album_id: 1, cover_hash }));
    const { coverUrls } = deriveLivePlaylistCovers(makePlaylist({ id: 1, name: 'Mix' }), songs, albums);
    expect(coverUrls.map((url) => url.match(/track\/\d+/)?.[0] ?? url)).toEqual(['track/1', '/1.jpg', 'track/4']);
  });

  it('keeps album covers in reserve behind many songs without an album', () => {
    const albums = new Map<number, AlbumRecord>([
      [1, { id: 1, title: 'Unknown Album', album_artist: 'X', year: null, cover_path: null, is_placeholder: true }],
      [2, { id: 2, title: 'A2', album_artist: 'X', year: null, cover_path: '/2.jpg' }],
    ]);
    const songs = Array.from({ length: 21 }, (_, i) => makeTrack({ id: i + 1, title: 'T', album_id: i < 20 ? 1 : 2 }));
    const { coverUrls } = deriveLivePlaylistCovers(makePlaylist({ id: 1, name: 'Mix' }), songs, albums);
    expect(coverUrls.length).toBeLessThan(20);
    expect(coverUrls.at(-1)).toBe('/2.jpg');
  });
});
