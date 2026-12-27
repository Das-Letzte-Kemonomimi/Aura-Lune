import { describe, it, expect } from 'vitest';
import { buildQueueTrackLookup, resolveQueueTrackMetaFromLookup } from './queueTrackMeta';
import type { AlbumRecord, TrackRecord } from '../../types/player';
import type { QueueItem } from '../../types/queue';

const album: AlbumRecord = { id: 3, title: 'Kimi no Na wa', album_artist: 'RADWIMPS', year: 2016, cover_path: '/c.jpg' };
const track = { id: 7, path: '/m/zen.flac', title: 'Zenzenzense', artist: 'RADWIMPS', album_artist: 'RADWIMPS',
  album_id: 3, duration_ms: 1, format: 'FLAC', sample_rate: 96000, channels: 2, bit_depth: 24,
  file_size: 1, modified_time: 1, disc_no: null, track_no: null } as TrackRecord;
const item = (over: Partial<QueueItem>): QueueItem =>
  ({ id: 'q', track_id: null, uri: '/x/song.mp3', title: 'S', artist: 'A', album: null, duration_ms: 1, ...over }) as QueueItem;

describe('resolveQueueTrackMetaFromLookup', () => {
  it('matches by track id and takes album cover and quality from the library', () => {
    const meta = resolveQueueTrackMetaFromLookup(item({ track_id: 7 }), buildQueueTrackLookup([track], [album]));
    expect(meta).toMatchObject({ track, album, cover: '/c.jpg', format: 'FLAC', sampleRate: 96000, bitDepth: 24 });
  });

  it('matches by path when the item has no track id', () => {
    expect(resolveQueueTrackMetaFromLookup(item({ uri: '/m/zen.flac' }), buildQueueTrackLookup([track], [album])).track).toBe(track);
  });

  it('falls back to album title and artist (case/whitespace-insensitive) and the file extension', () => {
    const meta = resolveQueueTrackMetaFromLookup(item({ album: '  kimi NO na WA ', artist: 'radwimps' }), buildQueueTrackLookup([], [album]));
    expect(meta.album).toBe(album);
    expect(meta.format).toBe('MP3');
    expect(meta.track).toBeUndefined();
  });

  it('does not show an album of another artist with the same title', () => {
    const lookup = buildQueueTrackLookup([], [album]);
    const uri = 'auralune-provider://youtube/track/abc123';
    expect(resolveQueueTrackMetaFromLookup(item({ album: album.title, artist: 'Cover Band' }), lookup).album).toBeNull();
    expect(resolveQueueTrackMetaFromLookup(item({ uri, album: album.title, artist: 'Cover Band' }), lookup).album).toBeNull();
  });

  it('uses AUDIO when nothing is known', () => {
    const meta = resolveQueueTrackMetaFromLookup(item({ uri: '' }), buildQueueTrackLookup([], []));
    expect(meta).toMatchObject({ album: null, cover: null, format: 'AUDIO' });
  });

  it('derives provider fallback cover and YT - STREAM label for un-enriched YouTube items', () => {
    const meta = resolveQueueTrackMetaFromLookup(
      item({ uri: 'auralune-provider://youtube/track/dQw4w9WgXcQ' }),
      buildQueueTrackLookup([], []),
    );
    expect(meta.cover).toBe('auralune-media://localhost/provider-cover/youtube/dQw4w9WgXcQ');
    expect(meta.format).toBe('YT - STREAM');
  });

  it('applies enriched provider metadata (quality label, sample rate, cover, album)', () => {
    const uri = 'auralune-provider://youtube/track/abc123';
    const meta = resolveQueueTrackMetaFromLookup(
      item({ uri }),
      buildQueueTrackLookup([], []),
      {
        [uri]: {
          uri,
          provider_id: 'youtube',
          title: 'Track',
          artist: 'Artist',
          album: 'Live EP',
          duration_ms: 190000,
          cover_url: 'auralune-media://localhost/provider-cover/youtube/abc123',
          codec: 'OPUS',
          bitrate_kbps: 160,
          sample_rate_hz: 48000,
          quality_label: 'YT - OPUS 160kbps 48kHz',
          is_cached: true,
        },
      },
    );
    expect(meta.format).toBe('YT - OPUS 160kbps 48kHz');
    expect(meta.sampleRate).toBe(48000);
    expect(meta.albumTitle).toBe('Live EP');
    expect(meta.cover).toBe('auralune-media://localhost/provider-cover/youtube/abc123');
  });

  it('shows the own cover of each song without an album', () => {
    const none: AlbumRecord = { ...album, title: 'Unknown Album', cover_path: null, is_placeholder: true };
    const lookup = buildQueueTrackLookup([track, { ...track, id: 8, path: '/m/other.flac' }], [none]);
    const covers = [7, 8].map((id) => resolveQueueTrackMetaFromLookup(item({ track_id: id }), lookup).cover);
    expect(covers).toEqual([7, 8].map((id) => `auralune-media://localhost/cover/track/${id}?s=256&v=1-1`));
  });
});
