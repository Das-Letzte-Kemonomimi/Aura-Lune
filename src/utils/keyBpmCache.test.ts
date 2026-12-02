import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  keyBpmCacheKey,
  keyNameFromIndex,
  readCachedKeyBpm,
  writeCachedKeyBpm,
} from './keyBpmCache';

describe('keyBpmCache', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('builds consistent cache keys and formats note indices', () => {
    expect(keyBpmCacheKey(42)).toBe('auralune_track_key_bpm_42');
    expect(keyBpmCacheKey('/music/song.flac')).toBe('auralune_track_key_bpm_/music/song.flac');
    expect(keyNameFromIndex(0, false)).toBe('C Maj');
    expect(keyNameFromIndex(9, true)).toBe('Am');
    expect(keyNameFromIndex(99, true)).toBe('Cm');
  });

  it('writes and reads cached entries with id preferred over uri', () => {
    writeCachedKeyBpm('/music/song.flac', {
      baseKeyIndex: 2,
      isMinor: false,
      baseBpm: 120,
      source: 'acoustic',
    });
    writeCachedKeyBpm(7, {
      baseKeyIndex: 9,
      isMinor: true,
      baseBpm: 138,
      source: 'manual',
    });

    expect(readCachedKeyBpm({ id: 7, uri: '/music/song.flac' })).toEqual({
      key: 'Am',
      bpm: 138,
      baseKeyIndex: 9,
      isMinor: true,
      source: 'manual',
    });

    expect(readCachedKeyBpm({ id: null, uri: '/music/song.flac' })).toEqual({
      key: 'D Maj',
      bpm: 120,
      baseKeyIndex: 2,
      isMinor: false,
      source: 'acoustic',
    });

    expect(readCachedKeyBpm({ id: 999, uri: '/music/song.flac' })).toEqual({
      key: 'D Maj',
      bpm: 120,
      baseKeyIndex: 2,
      isMinor: false,
      source: 'acoustic',
    });
  });

  it('returns null for misses, invalid JSON, or empty objects', () => {
    expect(readCachedKeyBpm({ id: 1, uri: '/missing.flac' })).toBeNull();

    localStorage.setItem(keyBpmCacheKey(1), '{broken');
    expect(readCachedKeyBpm({ id: 1 })).toBeNull();

    localStorage.setItem(keyBpmCacheKey(2), '{}');
    expect(readCachedKeyBpm({ id: 2 })).toBeNull();
  });

  it('ignores localStorage errors gracefully on read and write', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });

    expect(() =>
      writeCachedKeyBpm(1, { baseKeyIndex: 0, isMinor: false, baseBpm: 128, source: 'manual' })
    ).not.toThrow();
    expect(readCachedKeyBpm({ id: 1, uri: '/a.mp3' })).toBeNull();
  });
});
