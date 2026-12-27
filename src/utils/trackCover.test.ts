import { describe, expect, it } from 'vitest';
import type { AlbumRecord } from '../types/library';
import { getMediaOrigin } from './mediaUrl';
import { trackCoverUrl } from './trackCover';

const track = { id: 7, modified_time: 100, file_size: 5 };
const album: AlbumRecord = { id: 1, title: 'Album', album_artist: 'A', year: null, cover_path: '/album.jpg' };

describe('trackCoverUrl', () => {
  it('uses the cover of a real album', () => {
    expect(trackCoverUrl(track, album)).toBe('/album.jpg');
    expect(trackCoverUrl(track, { ...album, cover_path: null })).toBeNull();
    expect(trackCoverUrl(track, undefined)).toBeNull();
  });

  it('uses the own cover of a song without an album, with an address that changes with the file', () => {
    const none = { ...album, title: 'Unknown Album', is_placeholder: true };
    const url = trackCoverUrl(track, none);
    expect(url).toBe(`${getMediaOrigin()}/cover/track/7?s=256&v=100-5`);
    expect(trackCoverUrl({ ...track, modified_time: 101 }, none)).not.toBe(url);
  });

  it('uses the own picture of a song only when those of its album differ', () => {
    const mixed = { ...album, mixed_covers: true };
    const own = `${getMediaOrigin()}/cover/track/7?s=256&v=100-5`;
    expect(trackCoverUrl({ ...track, cover_hash: 'a' }, mixed)).toBe(own);
    expect(trackCoverUrl(track, mixed)).toBe('/album.jpg');
    expect(trackCoverUrl({ ...track, cover_hash: 'a' }, album)).toBe('/album.jpg');
  });
});
