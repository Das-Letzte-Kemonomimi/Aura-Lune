import { act, cleanup, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import type { AlbumRecord, TrackRecord } from '../types/library';
import { DEFAULT_PLAYBACK_STATUS } from '../types/player';
import type { PlaybackStatus } from '../types/playback';
import { useScrobbleTracker } from './useScrobbleTracker';

const track = { id: 7, title: 'Ref:rain', artist: 'Aimer', album_id: 5, duration_ms: 200_000 } as TrackRecord;
const albums = [{ id: 5, title: 'Daydream' } as AlbumRecord];
const halfway: PlaybackStatus = {
  ...DEFAULT_PLAYBACK_STATUS,
  state: 'Playing',
  duration_ms: 200_000,
  position_ms: 120_000,
};

function renderTracker() {
  const showMessage = vi.fn();
  const { result } = renderHook(() => {
    const [scrobbledTrackId, setScrobbledTrackId] = useState<number | null>(null);
    const [lastfmScrobbledTrackId, setLastfmScrobbledTrackId] = useState<number | null>(null);
    return useScrobbleTracker({
      albums,
      listenbrainzEnabled: true,
      listenbrainzToken: 'test-token',
      scrobbledTrackId,
      setScrobbledTrackId,
      lastfmEnabled: true,
      lastfmSessionKey: 'test-session',
      lastfmScrobbledTrackId,
      setLastfmScrobbledTrackId,
      showMessage,
      loc: getTranslations('en'),
    });
  });
  return (status: PlaybackStatus, trackId = 7) => act(async () => result.current(status, trackId));
}

const sent = (command: string) => invokeMock.mock.calls.filter(([cmd]) => cmd === command);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('useScrobbleTracker', () => {
  it('sends a finished listen once to each service', async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_library_track' ? track : undefined));
    const report = renderTracker();

    await report({ ...halfway, position_ms: 60_000 });
    expect(invokeMock).not.toHaveBeenCalled();
    await report(halfway);
    await report({ ...halfway, position_ms: 121_000 });

    expect(sent('submit_listenbrainz_listen')).toHaveLength(1);
    expect(sent('submit_listenbrainz_listen')[0][1]).toMatchObject({ title: 'Ref:rain', artist: 'Aimer', album: 'Daydream' });
    expect(sent('lastfm_scrobble')).toHaveLength(1);
    expect(sent('lastfm_scrobble')[0][1]).toMatchObject({ request: { track: 'Ref:rain', album: 'Daydream', duration_sec: 200 } });
  });

  it('tries again with the next status when the track could not be looked up', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let failing = true;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd !== 'get_library_track') return undefined;
      if (failing) throw new Error('database is locked');
      return track;
    });
    const report = renderTracker();

    await report(halfway);
    expect(sent('submit_listenbrainz_listen')).toHaveLength(0);
    failing = false;
    await report({ ...halfway, position_ms: 121_000 });

    expect(sent('submit_listenbrainz_listen')).toHaveLength(1);
    expect(sent('lastfm_scrobble')).toHaveLength(1);
  });

  it('sends a listen again later when the service did not take it', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let offline = true;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_library_track') return track;
      if (cmd === 'lastfm_scrobble' && offline) throw new Error('no connection');
      return undefined;
    });
    const report = renderTracker();

    await report(halfway);
    expect(sent('lastfm_scrobble')).toHaveLength(1);
    offline = false;
    // Another track plays by now: the listen is sent all the same, with its own time.
    await report({ ...halfway, position_ms: 1_000 }, 8);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });

    expect(sent('lastfm_scrobble')).toHaveLength(2);
    expect(sent('lastfm_scrobble')[1][1]).toEqual(sent('lastfm_scrobble')[0][1]);
    expect(sent('submit_listenbrainz_listen')).toHaveLength(1);
  });

  it('gives up on a listen that a service keeps refusing', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_library_track') return track;
      if (cmd === 'submit_listenbrainz_listen') throw new Error('invalid token');
      return undefined;
    });
    const report = renderTracker();

    await report(halfway);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_600_000);
    });

    expect(sent('submit_listenbrainz_listen')).toHaveLength(4);
  });
});

describe('useScrobbleTracker at a change of track', () => {
  const A = 1;
  const B = 2;
  const at = (position_ms: number, more: Partial<PlaybackStatus> = {}): PlaybackStatus => ({
    ...DEFAULT_PLAYBACK_STATUS,
    state: 'Playing',
    duration_ms: 180_000,
    position_ms,
    ...more,
  });
  /** The tracks reported to each service, in order. */
  const listens = () => {
    const lookedUp = sent('get_library_track').map(([, args]) => (args as { trackId: number }).trackId);
    expect(sent('submit_listenbrainz_listen')).toHaveLength(lookedUp.length);
    expect(sent('lastfm_scrobble')).toHaveLength(lookedUp.length);
    return lookedUp;
  };

  beforeEach(() => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_library_track' ? track : undefined));
  });

  // The statuses of an automatic change with a slow load, and those of a fade-out before a pick.
  it.each([
    ['loads', true],
    ['waits for the fade-out of the one before', false],
  ])('sends nothing for a track that %s until its own half', async (_, isLoading) => {
    const report = renderTracker();
    await report(at(179_800), A);
    await report(at(179_850), A);
    expect(listens()).toEqual([A]);

    for (let tick = 0; tick < 6; tick++) await report(at(179_900 + tick, { is_loading: isLoading }), B);
    await report(at(0, { state: 'Stopped', is_loading: true }), B);
    await report(at(50), B);
    await report(at(89_000), B);
    expect(listens()).toEqual([A]);

    await report(at(90_000), B);
    await report(at(91_000), B);
    await report(at(179_000), B);
    expect(listens()).toEqual([A, B]);
  });

  it('counts a track that goes on from a bookmark past its half', async () => {
    const report = renderTracker();
    await report(at(100_000), A);
    await report(at(100_020), B);
    await report(at(3_000_000, { duration_ms: 5_000_000 }), B);
    expect(listens()).toEqual([A, B]);
  });

  it('counts a track of the same length that goes on from a later place', async () => {
    const report = renderTracker();
    await report(at(100_000), A);
    await report(at(120_000), B);
    await report(at(125_000), B);
    expect(listens()).toEqual([A]);
    await report(at(131_000), B);
    expect(listens()).toEqual([A, B]);
  });

  it('counts the old track after a pick that could not be loaded', async () => {
    const report = renderTracker();
    await report(at(80_000), A);
    await report(at(80_050), B);
    await report(at(91_000), A);
    expect(listens()).toEqual([A]);
  });
});
