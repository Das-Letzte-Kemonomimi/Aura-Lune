import { describe, expect, it } from 'vitest';
import {
  NO_PLAYLIST_ORIGINS,
  buildPlaylistOrigins,
  mergePlaylistOrigins,
  playlistOriginOf,
  withoutPlaylist,
  withoutPlaylistTrack,
} from './playlistOrigins';

const roadTrip = { id: 3, name: 'Road trip' };
const items = [
  { id: 'q-a', track_id: 10 },
  { id: 'q-b', track_id: 11 },
  { id: 'q-c', track_id: null },
];

describe('buildPlaylistOrigins', () => {
  it('maps each queue item with a library track to its playlist', () => {
    const origins = buildPlaylistOrigins(roadTrip, items);
    expect(origins.get('q-a')).toEqual({ playlistId: 3, playlistName: 'Road trip', trackId: 10 });
    expect(origins.get('q-b')).toEqual({ playlistId: 3, playlistName: 'Road trip', trackId: 11 });
  });

  it('skips items that are not library tracks', () => {
    expect(buildPlaylistOrigins(roadTrip, items).has('q-c')).toBe(false);
  });
});

describe('mergePlaylistOrigins', () => {
  const a = buildPlaylistOrigins(roadTrip, [{ id: 'q-a', track_id: 10 }]);
  const b = buildPlaylistOrigins({ id: 4, name: 'Focus' }, [{ id: 'q-z', track_id: 20 }]);

  it('replaces everything when the queue was replaced', () => {
    expect(mergePlaylistOrigins(a, b, true)).toBe(b);
  });

  it('forgets everything when the queue was replaced by something else', () => {
    expect([...mergePlaylistOrigins(a, new Map(), true).keys()]).toEqual([]);
  });

  it('keeps what is already remembered when the queue was appended to', () => {
    expect([...mergePlaylistOrigins(a, b, false).keys()]).toEqual(['q-a', 'q-z']);
  });

  it('returns the same map when there is nothing to change', () => {
    expect(mergePlaylistOrigins(a, new Map(), false)).toBe(a);
    expect(mergePlaylistOrigins(NO_PLAYLIST_ORIGINS, new Map(), true)).toBe(NO_PLAYLIST_ORIGINS);
  });
});

describe('playlistOriginOf', () => {
  const origins = buildPlaylistOrigins(roadTrip, items);

  it('finds the playlist of a queued item', () => {
    expect(playlistOriginOf(origins, 'q-b')?.playlistName).toBe('Road trip');
  });

  it('is null for an item from elsewhere, no item or no origins', () => {
    expect(playlistOriginOf(origins, 'other')).toBeNull();
    expect(playlistOriginOf(origins, null)).toBeNull();
    expect(playlistOriginOf(origins, undefined)).toBeNull();
    expect(playlistOriginOf(undefined, 'q-a')).toBeNull();
  });
});

describe('withoutPlaylistTrack', () => {
  it('forgets every queue item made from that track of that playlist', () => {
    const origins = buildPlaylistOrigins(roadTrip, [
      { id: 'q-a', track_id: 10 },
      { id: 'q-a2', track_id: 10 },
      { id: 'q-b', track_id: 11 },
    ]);
    expect([...withoutPlaylistTrack(origins, 3, 10).keys()]).toEqual(['q-b']);
  });

  it('keeps the same track in another playlist', () => {
    const merged = mergePlaylistOrigins(
      buildPlaylistOrigins(roadTrip, [{ id: 'q-a', track_id: 10 }]),
      buildPlaylistOrigins({ id: 4, name: 'Focus' }, [{ id: 'q-z', track_id: 10 }]),
      false,
    );
    expect([...withoutPlaylistTrack(merged, 3, 10).keys()]).toEqual(['q-z']);
  });

  it('returns the same map when nothing matched', () => {
    const origins = buildPlaylistOrigins(roadTrip, items);
    expect(withoutPlaylistTrack(origins, 3, 999)).toBe(origins);
  });
});

describe('withoutPlaylist', () => {
  it('forgets every queue item of the playlist', () => {
    const merged = mergePlaylistOrigins(
      buildPlaylistOrigins(roadTrip, items),
      buildPlaylistOrigins({ id: 4, name: 'Focus' }, [{ id: 'q-z', track_id: 20 }]),
      false,
    );
    expect([...withoutPlaylist(merged, 3).keys()]).toEqual(['q-z']);
  });

  it('returns the same map when nothing matched', () => {
    const origins = buildPlaylistOrigins(roadTrip, items);
    expect(withoutPlaylist(origins, 99)).toBe(origins);
  });
});
