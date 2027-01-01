import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePlaylistManager } from './usePlaylistManager';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import type { Playlist } from '../types/playlist';
import type { TrackRecord } from '../types/player';
import { buildPlaylistOrigins, playlistOriginOf } from '../utils/playlistOrigins';

const makePlaylist = (playlist: Partial<Playlist> & { id: number; name: string }): Playlist => ({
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
  ...playlist,
});

describe('usePlaylistManager', () => {
  const loc = getTranslations('en');

  const defaultProps = {
    loc,
    showMessage: vi.fn(),
    closeAddToPlaylist: vi.fn(),
    libraryVersion: 0,
  };

  beforeEach(() => {
    localStorage.clear();
    invokeMock.mockReset();
    invokeMock.mockResolvedValue([]);
  });

  it('forwards stationId, defaultCoverUrl, and defaultDiscordCoverUrl when playing radio, and cleans up orphaned custom covers on delete', async () => {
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
    const pl1 = makePlaylist({ id: 1, name: 'First', track_count: 1, created_at: 1000 });
    const pl2 = makePlaylist({ id: 2, name: 'Second', track_count: 1, created_at: 2000 });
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

  it('shows new songs of the open playlist after a restore and closes it when it is gone', async () => {
    const playlist = { id: 1, name: 'Mix' } as Playlist;
    let playlists = [playlist];
    let tracks: TrackRecord[] = [];
    invokeMock.mockImplementation((cmd: string) =>
      Promise.resolve(cmd === 'list_playlists' ? playlists : cmd === 'get_playlist_tracks' ? tracks : null),
    );
    const { result } = renderHook(() => usePlaylistManager(defaultProps));
    await act(() => result.current.handleOpenPlaylist(playlist));

    tracks = [{ id: 5 } as TrackRecord];
    await act(() => result.current.reloadPlaylists());
    expect(result.current.playlistTracks).toEqual(tracks);

    playlists = [];
    await act(() => result.current.reloadPlaylists());
    expect(result.current.selectedPlaylist).toBeNull();
    expect(result.current.playlistTracks).toEqual([]);
  });

  it('reads the playlists and the open one again when the library was loaded again', async () => {
    const playlist = { id: 1, name: 'Mix' } as Playlist;
    let tracks = [{ id: 5 } as TrackRecord];
    invokeMock.mockImplementation((cmd: string) =>
      Promise.resolve(cmd === 'list_playlists' ? [playlist] : cmd === 'get_playlist_tracks' ? tracks : null),
    );
    const { result, rerender } = renderHook((libraryVersion: number) => usePlaylistManager({ ...defaultProps, libraryVersion }), { initialProps: 1 });
    await act(() => result.current.handleOpenPlaylist(playlist));

    tracks = [{ id: 5, cover_hash: 'a' } as TrackRecord];
    await act(async () => rerender(2));
    expect(result.current.playlistTracks).toEqual(tracks);
  });

  it('keeps a new order when songs that were read before it arrive late', async () => {
    const playlist = { id: 1, name: 'Mix' } as Playlist;
    const [one, two] = [{ id: 1 } as TrackRecord, { id: 2 } as TrackRecord];
    let stored = [one, two];
    let late: (() => void) | null = null;
    let isSlow = false;
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'list_playlists') return Promise.resolve([playlist]);
      if (cmd === 'move_playlist_tracks') stored = [two, one];
      if (cmd !== 'get_playlist_tracks') return Promise.resolve(null);
      const read = stored;
      if (!isSlow) return Promise.resolve(read);
      isSlow = false;
      return new Promise((resolve) => { late = () => resolve(read); });
    });
    const { result, rerender } = renderHook((libraryVersion: number) => usePlaylistManager({ ...defaultProps, libraryVersion }), { initialProps: 0 });
    await act(() => result.current.handleOpenPlaylist(playlist));
    isSlow = true;
    await act(async () => rerender(1));
    await act(() => result.current.handleMovePlaylistTracks(1, [0], 2));
    await act(async () => late?.());
    expect(late).not.toBeNull();
    expect(result.current.playlistTracks).toEqual([two, one]);
  });

  it('keeps the open playlist when the list cannot be read', async () => {
    const playlist = { id: 1, name: 'Mix' } as Playlist;
    let isBroken = false;
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'list_playlists' ? (isBroken ? Promise.reject(new Error('busy')) : Promise.resolve([playlist])) : Promise.resolve([]),
    );
    const { result, rerender } = renderHook((libraryVersion: number) => usePlaylistManager({ ...defaultProps, libraryVersion }), { initialProps: 0 });
    await act(() => result.current.handleOpenPlaylist(playlist));
    isBroken = true;
    await act(async () => rerender(1));
    expect(result.current.selectedPlaylist?.id).toBe(1);
  });

  it('finishes loading a playlist that is read again while it opens', async () => {
    const playlist = { id: 1, name: 'Mix' } as Playlist;
    const tracks = [{ id: 5 } as TrackRecord];
    const answers: ((list: TrackRecord[]) => void)[] = [];
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'get_playlist_tracks' ? new Promise((resolve) => answers.push(resolve)) : Promise.resolve([playlist]),
    );
    const { result, rerender } = renderHook((libraryVersion: number) => usePlaylistManager({ ...defaultProps, libraryVersion }), { initialProps: 0 });
    await act(async () => void result.current.handleOpenPlaylist(playlist));
    await act(async () => rerender(1));
    expect(answers).toHaveLength(2);
    await act(async () => answers.forEach((answer) => answer(tracks)));
    expect(result.current.playlistTracks).toEqual(tracks);
    expect(result.current.isPlaylistTracksLoading).toBe(false);
  });

  it('finishes loading a playlist that gets a song while it opens', async () => {
    const playlist = { id: 1, name: 'Mix' } as Playlist;
    const answers: ((list: TrackRecord[]) => void)[] = [];
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'get_playlist_tracks' ? new Promise((resolve) => answers.push(resolve)) : Promise.resolve([playlist]),
    );
    const { result } = renderHook(() => usePlaylistManager(defaultProps));
    await act(async () => void result.current.handleOpenPlaylist(playlist));
    await act(async () => void result.current.handleAddTrackToPlaylist(1, 5));
    expect(answers).toHaveLength(2);
    await act(async () => answers.forEach((answer) => answer([{ id: 5 } as TrackRecord])));
    expect(result.current.playlistTracks).toHaveLength(1);
    expect(result.current.isPlaylistTracksLoading).toBe(false);
  });

  it('says whether songs were added, also when they cannot be shown afterwards', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const playlist = { id: 1, name: 'Mix' } as Playlist;
    let failing = '';
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === failing) throw new Error('database is locked');
      return cmd === 'list_playlists' ? [playlist] : [];
    });
    const { result } = renderHook(() => usePlaylistManager(defaultProps));
    await act(async () => result.current.handleOpenPlaylist(playlist));
    const add = async () => {
      let added: boolean | undefined;
      await act(async () => {
        added = await result.current.handleAddTracksToPlaylist(1, [5, 6]);
      });
      return added;
    };

    failing = 'add_tracks_to_playlist';
    expect(await add()).toBe(false);
    failing = 'get_playlist_tracks';
    expect(await add()).toBe(true);
    warn.mockRestore();
  });

  it('does not reload a playlist that is already open', async () => {
    invokeMock.mockImplementation((cmd: string) => Promise.resolve(cmd === 'list_playlists' ? [] : []));
    const { result } = renderHook(() => usePlaylistManager(defaultProps));
    const pl = makePlaylist({ id: 1, name: 'First', track_count: 0, created_at: 1000 });
    const trackLoads = () => invokeMock.mock.calls.filter(([cmd]) => cmd === 'get_playlist_tracks').length;

    await act(async () => {
      await result.current.handleOpenPlaylist(pl);
    });
    await act(async () => {
      await result.current.handleOpenPlaylist(pl);
    });
    expect(trackLoads()).toBe(1);
  });

  it('updates details, toggles pin, duplicates, and handles bulk remove + reorder with Undo', async () => {
    const pl = makePlaylist({ id: 7, name: 'Night Mix', created_at: 1000, track_count: 3, pinned: false });
    const trA = { id: 10, title: 'A' } as TrackRecord;
    const trB = { id: 11, title: 'B' } as TrackRecord;
    const trC = { id: 12, title: 'C' } as TrackRecord;
    let currentTracks = [trA, trB, trC];

    invokeMock.mockImplementation((cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'list_playlists') return Promise.resolve([pl]);
      if (cmd === 'get_playlist_tracks') return Promise.resolve(currentTracks);
      if (cmd === 'duplicate_playlist') return Promise.resolve(88);
      if (cmd === 'remove_tracks_from_playlist') {
        currentTracks = [trB];
        return Promise.resolve([
          [0, 10],
          [2, 12],
        ]);
      }
      if (cmd === 'move_playlist_tracks') currentTracks = [trB, trA, trC];
      if (cmd === 'replace_playlist_tracks') {
        const ids = (args?.trackIds as number[]) ?? [];
        currentTracks = ids.map((id) => ({ id, title: String(id) } as TrackRecord));
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    const { result } = renderHook(() => usePlaylistManager(defaultProps));
    await act(async () => {
      await result.current.handleOpenPlaylist(pl);
    });

    const origins = buildPlaylistOrigins(
      { id: 7, name: 'Night Mix' },
      [
        { id: 'q0', track_id: 10 },
        { id: 'q1', track_id: 11 },
        { id: 'q2', track_id: 12 },
      ],
    );
    act(() => result.current.recordQueueOrigins(origins, true));

    // Rename & pin
    await act(async () => {
      await result.current.handleUpdatePlaylistDetails(7, {
        name: 'Midnight Mix',
        description: 'Synth',
        pinned: true,
      });
    });
    expect(invokeMock).toHaveBeenCalledWith('update_playlist_details', {
      playlistId: 7,
      name: 'Midnight Mix',
      description: 'Synth',
      pinned: true,
    });
    expect(playlistOriginOf(result.current.queueOrigins, 'q0')?.playlistName).toBe('Midnight Mix');

    // Reorder: move [0] after slot 2 (new order: trB, trA, trC)
    await act(async () => {
      await result.current.handleMovePlaylistTracks(7, [0], 2);
    });
    expect(result.current.playlistTracks.map((t) => t.id)).toEqual([11, 10, 12]);
    expect(playlistOriginOf(result.current.queueOrigins, 'q1')?.playlistIndex).toBe(0);
    expect(playlistOriginOf(result.current.queueOrigins, 'q0')?.playlistIndex).toBe(1);

    // Bulk remove & Undo
    await act(async () => {
      await result.current.handleRemoveTracksFromPlaylist(7, [0, 2]);
    });
    const undoAction = defaultProps.showMessage.mock.calls.at(-1)?.[2];
    expect(undoAction?.label).toBe(defaultProps.loc.queue.undo);
    await act(async () => {
      undoAction?.onClick();
    });
    expect(invokeMock).toHaveBeenCalledWith('replace_playlist_tracks', {
      playlistId: 7,
      trackIds: [11, 10, 12],
    });
  });

  it('plays on as before when a station is refused', async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === 'load_radio_stream') throw new Error('invalid address');
      return [];
    });
    const { result } = renderHook(() => usePlaylistManager(defaultProps));

    await act(() => result.current.handlePlayRadioStation({ id: 'x', name: 'Broken', url: 'http://', genre: '' }));

    expect(result.current.currentRadioStation).toBeNull();
    expect(defaultProps.showMessage).toHaveBeenLastCalledWith(expect.stringContaining('invalid address'), true);
  });

  it('undoing a bulk removal leaves the source of a queue that was started since alone', async () => {
    const songs = [{ id: 10 }, { id: 11 }] as TrackRecord[];
    invokeMock.mockImplementation(async (command) => (command === 'get_playlist_tracks' ? songs : []));
    const { result } = renderHook(() => usePlaylistManager(defaultProps));
    const first = buildPlaylistOrigins({ id: 1, name: 'First' }, [{ id: 'q-a', track_id: 10 }]);
    const second = buildPlaylistOrigins({ id: 2, name: 'Second' }, [{ id: 'q-b', track_id: 20 }]);
    await act(() => result.current.handleOpenPlaylist({ id: 1, name: 'First' } as Playlist));
    act(() => result.current.recordQueueOrigins(first, true));
    await act(() => result.current.handleRemoveTracksFromPlaylist(1, [0]));
    const undo = defaultProps.showMessage.mock.calls.at(-1)?.[2];

    act(() => result.current.recordQueueOrigins(second, true));
    await act(async () => undo.onClick());

    expect(playlistOriginOf(result.current.queueOrigins, 'q-b')?.playlistName).toBe('Second');
    expect(playlistOriginOf(result.current.queueOrigins, 'q-a')?.playlistIndex).toBe(0);
  });

  describe('undo of a removal', () => {
    const origins = buildPlaylistOrigins({ id: 1, name: 'First' }, [
      { id: 'q-a', track_id: 10 },
      { id: 'q-b', track_id: 11 },
    ]);

    it('offers Undo on the toast and puts the entry back where it was', async () => {
      const { result } = renderHook(() => usePlaylistManager(defaultProps));
      act(() => result.current.recordQueueOrigins(origins, true));
      await act(async () => {
        await result.current.handleRemoveTrackFromPlaylist(1, 0, 10);
      });
      const toast = defaultProps.showMessage.mock.calls.at(-1);
      expect(toast?.[2]?.label).toBe(defaultProps.loc.queue.undo);
      expect(playlistOriginOf(result.current.queueOrigins, 'q-a')).toBeNull();
      expect(playlistOriginOf(result.current.queueOrigins, 'q-b')?.playlistIndex).toBe(0);
      invokeMock.mockClear();

      await act(async () => {
        toast?.[2]?.onClick();
      });

      expect(invokeMock).toHaveBeenCalledWith('insert_track_into_playlist', { playlistId: 1, entryIndex: 0, trackId: 10 });
      expect(playlistOriginOf(result.current.queueOrigins, 'q-a')?.playlistIndex).toBe(0);
      expect(playlistOriginOf(result.current.queueOrigins, 'q-b')?.playlistIndex).toBe(1);
    });

    it('shows no Undo when the removal failed', async () => {
      invokeMock.mockImplementation((cmd: string) =>
        cmd === 'remove_track_from_playlist' ? Promise.reject(new Error('db locked')) : Promise.resolve([]),
      );
      const { result } = renderHook(() => usePlaylistManager(defaultProps));
      await act(async () => {
        await result.current.handleRemoveTrackFromPlaylist(1, 0, 10);
      });
      expect(defaultProps.showMessage.mock.calls.at(-1)?.[2]).toBeUndefined();
    });

    it('reports an error when the undo fails', async () => {
      const { result } = renderHook(() => usePlaylistManager(defaultProps));
      await act(async () => {
        await result.current.handleRemoveTrackFromPlaylist(1, 0, 10);
      });
      const action = defaultProps.showMessage.mock.calls.at(-1)?.[2];
      invokeMock.mockImplementation((cmd: string) =>
        cmd === 'insert_track_into_playlist' ? Promise.reject(new Error('gone')) : Promise.resolve([]),
      );

      await act(async () => {
        action?.onClick();
      });

      expect(defaultProps.showMessage.mock.calls.at(-1)?.[1]).toBe(true);
    });
  });

  describe('queue origins', () => {
    const origins = buildPlaylistOrigins({ id: 1, name: 'First' }, [
      { id: 'q-a', track_id: 10 },
      { id: 'q-b', track_id: 11 },
    ]);

    it('remembers which playlist queue items came from, and replaces them with the next queue', () => {
      const { result } = renderHook(() => usePlaylistManager(defaultProps));
      expect(result.current.queueOrigins.size).toBe(0);

      act(() => result.current.recordQueueOrigins(origins, true));
      expect(playlistOriginOf(result.current.queueOrigins, 'q-a')?.playlistName).toBe('First');

      act(() => result.current.recordQueueOrigins(new Map(), true));
      expect(result.current.queueOrigins.size).toBe(0);
    });

    it('forgets the song once it is removed from the playlist, and shifts the entries after it', async () => {
      const { result } = renderHook(() => usePlaylistManager(defaultProps));
      act(() => result.current.recordQueueOrigins(origins, true));

      await act(async () => {
        await result.current.handleRemoveTrackFromPlaylist(1, 0, 10);
      });

      expect(invokeMock).toHaveBeenCalledWith('remove_track_from_playlist', {
        playlistId: 1,
        entryIndex: 0,
        trackId: 10,
      });
      expect(playlistOriginOf(result.current.queueOrigins, 'q-a')).toBeNull();
      expect(playlistOriginOf(result.current.queueOrigins, 'q-b')?.playlistIndex).toBe(0);
    });

    it('keeps the origin when removing the song fails', async () => {
      invokeMock.mockImplementation((cmd: string) =>
        cmd === 'remove_track_from_playlist' ? Promise.reject(new Error('db locked')) : Promise.resolve([]),
      );
      const { result } = renderHook(() => usePlaylistManager(defaultProps));
      act(() => result.current.recordQueueOrigins(origins, true));

      await act(async () => {
        await result.current.handleRemoveTrackFromPlaylist(1, 0, 10);
      });

      expect(playlistOriginOf(result.current.queueOrigins, 'q-a')).not.toBeNull();
    });

    it('forgets the whole playlist when it is deleted', async () => {
      const { result } = renderHook(() => usePlaylistManager(defaultProps));
      act(() => result.current.recordQueueOrigins(origins, true));

      await act(async () => {
        await result.current.handleDeletePlaylist(1, 'First');
      });

      expect(result.current.queueOrigins.size).toBe(0);
    });

    it('restores playlist origins saved for the current queue after a restart', () => {
      localStorage.setItem(
        'auralune_queue_playlist_origins',
        JSON.stringify([...origins]),
      );

      const { result } = renderHook(() => usePlaylistManager(defaultProps));

      expect(playlistOriginOf(result.current.queueOrigins, 'q-b')).toEqual({
        playlistId: 1,
        playlistName: 'First',
        trackId: 11,
        playlistIndex: 1,
      });
    });
  });
});
