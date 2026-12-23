import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import type { Playlist } from '../types/playlist';
import { usePlaylistPlayback } from './usePlaylistPlayback';

const loc = getTranslations('en');
const playlist = { id: 4, name: 'Evening' } as Playlist;
const tracks = [
  { id: 1, path: '/music/a.flac' },
  { id: 2, path: '/music/b.flac' },
];

function setup() {
  const options = {
    playTracks: vi.fn(),
    shuffleTracks: vi.fn(),
    addUrisToQueue: vi.fn().mockResolvedValue(undefined),
    showMessage: vi.fn(),
    loc,
  };
  return { options, actions: renderHook(() => usePlaylistPlayback(options)).result.current };
}

describe('usePlaylistPlayback', () => {
  it('plays, shuffles and queues the songs of the playlist', async () => {
    invokeMock.mockResolvedValue(tracks);
    const { options, actions } = setup();

    await actions.playPlaylist(playlist);
    expect(invokeMock).toHaveBeenCalledWith('get_playlist_tracks', { playlistId: 4 });
    expect(options.playTracks).toHaveBeenCalledWith(tracks[0], tracks, playlist, 0);

    await actions.shufflePlaylist(playlist);
    expect(options.shuffleTracks).toHaveBeenCalledWith(tracks, playlist);

    await actions.addPlaylistToQueue(playlist);
    expect(options.addUrisToQueue).toHaveBeenCalledWith(['/music/a.flac', '/music/b.flac']);
  });

  it('says so when the playlist is empty', async () => {
    invokeMock.mockResolvedValue([]);
    const { options, actions } = setup();
    await actions.playPlaylist(playlist);
    expect(options.playTracks).not.toHaveBeenCalled();
    expect(options.showMessage).toHaveBeenCalledWith(loc.playlists.empty, true);
  });

  it('reports a failed load', async () => {
    invokeMock.mockRejectedValue('database is locked');
    const { options, actions } = setup();
    await actions.shufflePlaylist(playlist);
    expect(options.showMessage).toHaveBeenCalledWith(expect.stringContaining('database is locked'), true);
  });
});
