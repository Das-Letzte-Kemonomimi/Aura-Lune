// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  NO_PLAYLIST_ORIGINS,
  originsAtPlaylistEntry,
  withPlaylistEntryRestored,
  withPlaylistRenamed,
  withPlaylistReordered,
  withoutPlaylistEntries,
  buildPlaylistOrigins,
  buildShuffledPlaylistOrigins,
  mergePlaylistOrigins,
  parsePlaylistOrigins,
  playlistOriginOf,
  serializePlaylistOrigins,
  withoutPlaylist,
  withoutPlaylistEntry,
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
    expect(origins.get('q-a')).toEqual({ playlistId: 3, playlistName: 'Road trip', trackId: 10, playlistIndex: 0 });
    expect(origins.get('q-b')).toEqual({ playlistId: 3, playlistName: 'Road trip', trackId: 11, playlistIndex: 1 });
  });

  it('skips items that are not library tracks', () => {
    expect(buildPlaylistOrigins(roadTrip, items).has('q-c')).toBe(false);
  });
});

describe('persisted playlist origins', () => {
  it('round-trips origins for queue items across app launches', () => {
    const origins = buildPlaylistOrigins(roadTrip, items);
    const restored = parsePlaylistOrigins(serializePlaylistOrigins(origins));

    expect(playlistOriginOf(restored, 'q-b')).toEqual({
      playlistId: 3,
      playlistName: 'Road trip',
      trackId: 11,
      playlistIndex: 1,
    });
  });

  it('rejects malformed or incomplete persisted origins', () => {
    expect(parsePlaylistOrigins('{')).toBeUndefined();
    expect(parsePlaylistOrigins('[["q-a", {"playlistId":3}]]')).toBeUndefined();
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

describe('withoutPlaylistEntry', () => {
  const dupes = [
    { id: 'q-a', track_id: 10 },
    { id: 'q-b', track_id: 11 },
    { id: 'q-a2', track_id: 10 },
  ];

  it('forgets only the removed copy of a song that is in the playlist twice', () => {
    const origins = buildPlaylistOrigins(roadTrip, dupes);
    const next = withoutPlaylistEntry(origins, 3, 2);
    expect([...next.keys()]).toEqual(['q-a', 'q-b']);
  });

  it('moves the later entries of the same playlist down by one', () => {
    const origins = buildPlaylistOrigins(roadTrip, dupes);
    const next = withoutPlaylistEntry(origins, 3, 0);
    expect([...next.keys()]).toEqual(['q-b', 'q-a2']);
    expect(next.get('q-b')?.playlistIndex).toBe(0);
    expect(next.get('q-a2')?.playlistIndex).toBe(1);
  });

  it('leaves another playlist alone, even at the same index', () => {
    const merged = mergePlaylistOrigins(
      buildPlaylistOrigins(roadTrip, [{ id: 'q-a', track_id: 10 }]),
      buildPlaylistOrigins({ id: 4, name: 'Focus' }, [{ id: 'q-z', track_id: 10 }]),
      false,
    );
    const next = withoutPlaylistEntry(merged, 3, 0);
    expect([...next.keys()]).toEqual(['q-z']);
    expect(next.get('q-z')?.playlistIndex).toBe(0);
  });

  it('returns the same map when no entry of that playlist is at or after the index', () => {
    const origins = buildPlaylistOrigins(roadTrip, items);
    expect(withoutPlaylistEntry(origins, 3, 99)).toBe(origins);
    expect(withoutPlaylistEntry(origins, 8, 0)).toBe(origins);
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

describe('undoing the removal of a playlist entry', () => {
  const dupes = [
    { id: 'q-a', track_id: 10 },
    { id: 'q-b', track_id: 11 },
    { id: 'q-a2', track_id: 10 },
  ];

  it('finds the queue items made from one entry of a playlist', () => {
    const origins = buildPlaylistOrigins(roadTrip, dupes);
    expect([...originsAtPlaylistEntry(origins, 3, 1).keys()]).toEqual(['q-b']);
    expect(originsAtPlaylistEntry(origins, 3, 7).size).toBe(0);
    expect(originsAtPlaylistEntry(origins, 8, 1).size).toBe(0);
  });

  it('puts the removed entry back and moves the later entries up again', () => {
    const origins = buildPlaylistOrigins(roadTrip, dupes);
    const removed = originsAtPlaylistEntry(origins, 3, 0);
    const afterRemoval = withoutPlaylistEntry(origins, 3, 0);

    const restored = withPlaylistEntryRestored(afterRemoval, 3, 0, removed);

    expect(restored.get('q-a')?.playlistIndex).toBe(0);
    expect(restored.get('q-b')?.playlistIndex).toBe(1);
    expect(restored.get('q-a2')?.playlistIndex).toBe(2);
  });

  it('leaves another playlist alone', () => {
    const merged = mergePlaylistOrigins(
      buildPlaylistOrigins(roadTrip, [{ id: 'q-a', track_id: 10 }]),
      buildPlaylistOrigins({ id: 4, name: 'Focus' }, [{ id: 'q-z', track_id: 10 }]),
      false,
    );
    const restored = withPlaylistEntryRestored(merged, 3, 0, new Map());
    expect(restored.get('q-z')?.playlistIndex).toBe(0);
    expect(restored.get('q-a')?.playlistIndex).toBe(1);
  });

  it('returns the same map when there is nothing to move or put back', () => {
    const origins = buildPlaylistOrigins(roadTrip, items);
    expect(withPlaylistEntryRestored(origins, 8, 0, new Map())).toBe(origins);
  });
});

describe('rename, reorder, bulk remove, and shuffled origins', () => {
  const four = [
    { id: 'q-0', track_id: 10 },
    { id: 'q-1', track_id: 11 },
    { id: 'q-2', track_id: 12 },
    { id: 'q-3', track_id: 13 },
  ];

  it('renames only matching playlist origins', () => {
    const merged = mergePlaylistOrigins(
      buildPlaylistOrigins(roadTrip, [{ id: 'q-0', track_id: 10 }]),
      buildPlaylistOrigins({ id: 9, name: 'Other' }, [{ id: 'q-9', track_id: 99 }]),
      false,
    );
    const renamed = withPlaylistRenamed(merged, 3, 'Summer Drive');
    expect(renamed.get('q-0')?.playlistName).toBe('Summer Drive');
    expect(renamed.get('q-9')?.playlistName).toBe('Other');
  });

  it('remaps indices identically to move_playlist_tracks', () => {
    const origins = buildPlaylistOrigins(roadTrip, four);
    // Move [0, 2] to end (insertSlot = 4) -> new order [1, 3, 0, 2]
    const moved = withPlaylistReordered(origins, 3, [0, 2], 4, 4);
    expect(moved.get('q-1')?.playlistIndex).toBe(0);
    expect(moved.get('q-3')?.playlistIndex).toBe(1);
    expect(moved.get('q-0')?.playlistIndex).toBe(2);
    expect(moved.get('q-2')?.playlistIndex).toBe(3);
  });

  it('drops bulk removed indices and compacts survivors', () => {
    const origins = buildPlaylistOrigins(roadTrip, four);
    const after = withoutPlaylistEntries(origins, 3, [0, 2]);
    expect([...after.keys()]).toEqual(['q-1', 'q-3']);
    expect(after.get('q-1')?.playlistIndex).toBe(0);
    expect(after.get('q-3')?.playlistIndex).toBe(1);
  });

  it('preserves original playlistIndex for shuffled queue items', () => {
    const shuffled = buildShuffledPlaylistOrigins(roadTrip, [
      { id: 's-1', trackId: 12, originalIndex: 2 },
      { id: 's-2', trackId: 10, originalIndex: 0 },
    ]);
    expect(shuffled.get('s-1')?.playlistIndex).toBe(2);
    expect(shuffled.get('s-2')?.playlistIndex).toBe(0);
  });
});
