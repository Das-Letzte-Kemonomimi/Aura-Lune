import { act, cleanup, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  return (status: PlaybackStatus) => act(async () => result.current(status, 7));
}

const sent = (command: string) => invokeMock.mock.calls.filter(([cmd]) => cmd === command);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
});
