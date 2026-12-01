import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePlaylistManager } from './usePlaylistManager';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import type { Playlist } from '../types/playlist';
import type { TrackRecord } from '../types/player';

describe('usePlaylistManager', () => {
  const loc = getTranslations('en');

  const defaultProps = {
    language: 'en' as const,
    loc,
    t: loc,
    showMessage: vi.fn(),
  };

  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue([]);
  });

  it('initializes with default state', () => {
    const { result } = renderHook(() => usePlaylistManager(defaultProps));

    expect(result.current.playlists).toEqual([]);
    expect(result.current.selectedPlaylist).toBeNull();
    expect(result.current.playlistTracks).toEqual([]);
    expect(result.current.newPlaylistName).toBe('');
    expect(result.current.showPlaylistModal).toBe(false);
  });

  it('updates new playlist name', () => {
    const { result } = renderHook(() => usePlaylistManager(defaultProps));

    act(() => {
      result.current.setNewPlaylistName('Favorites 2026');
    });

    expect(result.current.newPlaylistName).toBe('Favorites 2026');
  });

  it('saves custom radio station into state', () => {
    const { result } = renderHook(() => usePlaylistManager(defaultProps));

    act(() => {
      result.current.handleSaveCustomStation({
        name: 'Chillhop Cafe',
        url: 'https://stream.chillhop.com/live',
        genre: 'Lofi',
      });
    });

    expect(result.current.customRadioStations.length).toBeGreaterThan(0);
    expect(result.current.customRadioStations[0].name).toBe('Chillhop Cafe');
  });

  it('forwards stationId, defaultCoverUrl, and defaultDiscordCoverUrl when playing radio, and cleans up orphaned custom covers on delete', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    invokeMock.mockResolvedValue(null);
    const { result } = renderHook(() => usePlaylistManager(defaultProps));

    await act(async () => {
      await result.current.handlePlayRadioStation({
        id: 'gensokyo-radio',
        name: 'Gensokyo Radio',
        url: 'https://stream.gensokyoradio.net/1/',
        genre: 'Touhou',
        coverUrl: '/radio-covers/gensokyo-radio.jpg',
        discordCoverUrl: 'https://cdn.jsdelivr.net/gh/Das-Letzte-Kemonomimi/Aura-Lune@482b5b6/public/radio-covers/gensokyo-radio.jpg',
      });
    });

    expect(invokeMock).toHaveBeenCalledWith('load_radio_stream', {
      url: 'https://stream.gensokyoradio.net/1/',
      stationName: 'Gensokyo Radio',
      stationId: 'gensokyo-radio',
      defaultCoverUrl: '/radio-covers/gensokyo-radio.jpg',
      defaultDiscordCoverUrl: 'https://cdn.jsdelivr.net/gh/Das-Letzte-Kemonomimi/Aura-Lune@482b5b6/public/radio-covers/gensokyo-radio.jpg',
    });

    act(() => {
      result.current.handleSaveCustomStation({
        name: 'Custom A',
        url: 'https://example.org/a.mp3',
        genre: 'Anime',
        coverUrl: 'auralune-media://localhost/radio-cover/sharedhash.png',
      });
    });

    const addedStation = result.current.customRadioStations.find((s) => s.name === 'Custom A');
    expect(addedStation?.coverUrl).toBe('auralune-media://localhost/radio-cover/sharedhash.png');

    act(() => {
      if (addedStation) {
        result.current.handleDeleteCustomStation(addedStation.id);
      }
    });

    expect(invokeMock).toHaveBeenCalledWith('delete_radio_cover', {
      coverUrl: 'auralune-media://localhost/radio-cover/sharedhash.png',
    });
  });

  it('tracks isPlaylistTracksLoading and ignores stale responses on rapid playlist switch', async () => {
    let resolveFirst!: (tracks: TrackRecord[]) => void;
    let resolveSecond!: (tracks: TrackRecord[]) => void;

    invokeMock.mockImplementation((cmd: string, args?: { playlistId?: number }) => {
      if (cmd === 'list_playlists') return Promise.resolve([]);
      if (cmd === 'get_playlist_tracks' && args?.playlistId === 1) {
        return new Promise<TrackRecord[]>((res) => { resolveFirst = res; });
      }
      if (cmd === 'get_playlist_tracks' && args?.playlistId === 2) {
        return new Promise<TrackRecord[]>((res) => { resolveSecond = res; });
      }
      return Promise.resolve([]);
    });

    const { result } = renderHook(() => usePlaylistManager(defaultProps));
    const pl1: Playlist = { id: 1, name: 'First', track_count: 1, created_at: 1000 };
    const pl2: Playlist = { id: 2, name: 'Second', track_count: 1, created_at: 2000 };
    const track1 = { id: 10, title: 'Old Track' } as TrackRecord;
    const track2 = { id: 20, title: 'New Track' } as TrackRecord;

    act(() => {
      void result.current.handleOpenPlaylist(pl1);
    });
    expect(result.current.isPlaylistTracksLoading).toBe(true);
    expect(result.current.selectedPlaylist?.id).toBe(1);

    act(() => {
      void result.current.handleOpenPlaylist(pl2);
    });
    expect(result.current.isPlaylistTracksLoading).toBe(true);
    expect(result.current.selectedPlaylist?.id).toBe(2);

    await act(async () => {
      resolveFirst([track1]);
      await Promise.resolve();
    });
    expect(result.current.playlistTracks).toEqual([]);
    expect(result.current.isPlaylistTracksLoading).toBe(true);

    await act(async () => {
      resolveSecond([track2]);
      await Promise.resolve();
    });
    expect(result.current.playlistTracks).toEqual([track2]);
    expect(result.current.isPlaylistTracksLoading).toBe(false);
  });
});
