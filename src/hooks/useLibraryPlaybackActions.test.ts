import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLibraryPlaybackActions } from './useLibraryPlaybackActions';
import type { TrackRecord, AlbumRecord, PlaybackStatus } from '../types/player';
import type { LibraryTrackQuery } from '../types/library';
import type { PlaybackQueue, QueueItem } from '../types/queue';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';


const listQuery: LibraryTrackQuery = { sort_field: 'default', sort_order: 'asc', page: 1, page_size: 50 };

describe('useLibraryPlaybackActions', () => {
  const loc = getTranslations('en');

  const mockTrack1: TrackRecord = {
    id: 1,
    title: 'Track One',
    artist: 'Artist One',
    album_artist: 'Artist One',
    album_id: 10,
    path: '/music/track1.flac',
    duration_ms: 180000,
    format: 'flac',
    sample_rate: 44100,
    channels: 2,
    disc_no: 1,
    track_no: 1,
    bit_depth: 16,
    file_size: 10240,
    modified_time: 1234567,
  };

  const mockAlbum1: AlbumRecord = {
    id: 10,
    title: 'Album One',
    album_artist: 'Artist One',
    year: 2024,
    cover_path: '/covers/album1.jpg',
  };

  const mockQueue: PlaybackQueue = {
    items: [],
    current_index: 0,
    loop_mode: 'None',
    shuffle: false,
    shuffle_order: [],
    shuffle_cursor: 0,
  };

  const mockStatus: PlaybackStatus = {
    state: 'Stopped',
    position_ms: 45000,
    duration_ms: 180000,
    volume: 1.0,
    engine: 'SoundTouch',
    capabilities: {
      engine: 'SoundTouch',
      name: 'SoundTouch',
      min_pitch_semitones: -12,
      max_pitch_semitones: 12,
      min_tempo_ratio: 0.5,
      max_tempo_ratio: 2.0,
      supports_formants: false,
      description: 'SoundTouch DSP',
    },
    pitch_semitones: 0,
    tempo_ratio: 1.0,
    rate_ratio: 1.0,
  };

  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
  });

  it('handles play library track with queue replace mode and silent bookmark preroll', async () => {
    const setActiveTrackId = vi.fn();
    const setFilePath = vi.fn();
    const refreshQueue = vi.fn().mockResolvedValue(undefined);
    const setCurrentBookmark = vi.fn();
    const showMessage = vi.fn();

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_bookmark') return 12_500;
      return null;
    });

    const { result } = renderHook(() =>
      useLibraryPlaybackActions({
        updateTracks: vi.fn(),
        albums: [mockAlbum1],
        queue: mockQueue,
        refreshQueue,
        restoreActiveTrack: vi.fn().mockResolvedValue(undefined),
        albumPlaybackMode: 'replace',
        activeTrackId: null,
        setActiveTrackId,
        setFilePath,
        status: mockStatus,
        setStatus: vi.fn(),
        desktopNotificationsEnabled: false,
        replaygainMode: 'Off',
        listenbrainzEnabled: false,
        listenbrainzToken: '',
        setScrobbledTrackId: vi.fn(),
        lastfmEnabled: false,
        lastfmSessionKey: '',
        lastfmCustomKey: '',
        lastfmCustomSecret: '',
        setLastfmScrobbledTrackId: vi.fn(),
        setCurrentBookmark,
        handleSeek: vi.fn().mockResolvedValue(undefined),
        handleScanPaths: vi.fn().mockResolvedValue(undefined),
        buildCurrentTrackQuery: () => listQuery,
        statsModalTrack: null,
        setStatsModalTrack: vi.fn(),
        showMessage,
        loc,
      })
    );

    await act(async () => {
      await result.current.handlePlayLibraryTrack(mockTrack1);
    });

    const calls = invokeMock.mock.calls.map(([c]) => c);
    expect(calls.indexOf('get_bookmark')).toBeLessThan(calls.indexOf('set_queue'));
    expect(setActiveTrackId).toHaveBeenCalledWith(1);
    expect(setFilePath).toHaveBeenCalledWith('/music/track1.flac');
    expect(invokeMock).toHaveBeenCalledWith('set_queue', expect.objectContaining({
      startIndex: 0,
      startPositionMs: 12_500,
    }));
    expect(invokeMock).not.toHaveBeenCalledWith('seek', expect.anything());
    expect(refreshQueue).toHaveBeenCalled();
  });

  it('uses extend_and_play_queue in append mode', async () => {
    const refreshQueue = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useLibraryPlaybackActions({
        updateTracks: vi.fn(),
        albums: [mockAlbum1],
        queue: mockQueue,
        refreshQueue,
        restoreActiveTrack: vi.fn().mockResolvedValue(undefined),
        albumPlaybackMode: 'append',
        activeTrackId: null,
        setActiveTrackId: vi.fn(),
        setFilePath: vi.fn(),
        status: mockStatus,
        setStatus: vi.fn(),
        desktopNotificationsEnabled: false,
        replaygainMode: 'Off',
        listenbrainzEnabled: false,
        listenbrainzToken: '',
        setScrobbledTrackId: vi.fn(),
        lastfmEnabled: false,
        lastfmSessionKey: '',
        lastfmCustomKey: '',
        lastfmCustomSecret: '',
        setLastfmScrobbledTrackId: vi.fn(),
        setCurrentBookmark: vi.fn(),
        handleSeek: vi.fn().mockResolvedValue(undefined),
        handleScanPaths: vi.fn().mockResolvedValue(undefined),
        buildCurrentTrackQuery: () => listQuery,
        statsModalTrack: null,
        setStatsModalTrack: vi.fn(),
        showMessage: vi.fn(),
        loc,
      })
    );

    await act(async () => {
      await result.current.handlePlayLibraryTrack(mockTrack1);
    });

    expect(invokeMock).toHaveBeenCalledWith('extend_and_play_queue', expect.objectContaining({
      offset: 0,
      startPositionMs: null,
    }));
    expect(refreshQueue).toHaveBeenCalled();
  });

  it('tells Auto ReplayGain whether the track before was on the same album', async () => {
    const previous: TrackRecord = { ...mockTrack1, id: 9 };
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_library_track' ? previous : null));
    const { result } = renderHook(() =>
      useLibraryPlaybackActions({
        updateTracks: vi.fn(),
        albums: [mockAlbum1],
        queue: mockQueue,
        refreshQueue: vi.fn().mockResolvedValue(undefined),
        restoreActiveTrack: vi.fn().mockResolvedValue(undefined),
        albumPlaybackMode: 'append',
        activeTrackId: 9,
        setActiveTrackId: vi.fn(),
        setFilePath: vi.fn(),
        status: mockStatus,
        setStatus: vi.fn(),
        desktopNotificationsEnabled: false,
        replaygainMode: 'Auto',
        listenbrainzEnabled: false,
        listenbrainzToken: '',
        setScrobbledTrackId: vi.fn(),
        lastfmEnabled: false,
        lastfmSessionKey: '',
        lastfmCustomKey: '',
        lastfmCustomSecret: '',
        setLastfmScrobbledTrackId: vi.fn(),
        setCurrentBookmark: vi.fn(),
        handleSeek: vi.fn().mockResolvedValue(undefined),
        handleScanPaths: vi.fn().mockResolvedValue(undefined),
        buildCurrentTrackQuery: () => listQuery,
        statsModalTrack: null,
        setStatsModalTrack: vi.fn(),
        showMessage: vi.fn(),
        loc,
      })
    );

    await act(async () => {
      await result.current.handlePlayLibraryTrack(mockTrack1);
    });

    expect(invokeMock).toHaveBeenCalledWith('get_library_track', { trackId: 9, path: null });
    expect(invokeMock).toHaveBeenCalledWith('apply_auto_replaygain', { isSameAlbum: true, isShuffle: false });
  });

  describe('playlist origins', () => {
    const second: TrackRecord = { ...mockTrack1, id: 2, title: 'Track Two', path: '/music/track2.flac' };
    const roadTrip = { id: 3, name: 'Road trip' };

    function renderPlay(albumPlaybackMode: 'replace' | 'append' | 'single', onPlaylistQueued: (...args: unknown[]) => void) {
      return renderHook(() =>
        useLibraryPlaybackActions({
          updateTracks: vi.fn(),
          albums: [mockAlbum1],
          queue: mockQueue,
          refreshQueue: vi.fn().mockResolvedValue(undefined),
          restoreActiveTrack: vi.fn().mockResolvedValue(undefined),
          albumPlaybackMode,
          onPlaylistQueued,
          activeTrackId: null,
          setActiveTrackId: vi.fn(),
          setFilePath: vi.fn(),
          status: mockStatus,
          setStatus: vi.fn(),
          desktopNotificationsEnabled: false,
          replaygainMode: 'Off',
          listenbrainzEnabled: false,
          listenbrainzToken: '',
          setScrobbledTrackId: vi.fn(),
          lastfmEnabled: false,
          lastfmSessionKey: '',
          lastfmCustomKey: '',
          lastfmCustomSecret: '',
          setLastfmScrobbledTrackId: vi.fn(),
          setCurrentBookmark: vi.fn(),
          handleSeek: vi.fn().mockResolvedValue(undefined),
          handleScanPaths: vi.fn().mockResolvedValue(undefined),
          buildCurrentTrackQuery: () => listQuery,
          statsModalTrack: null,
          setStatsModalTrack: vi.fn(),
          showMessage: vi.fn(),
          loc,
        }),
      );
    }

    const queuedItems = () => {
      const call = invokeMock.mock.calls.find(([cmd]) => cmd === 'set_queue' || cmd === 'extend_and_play_queue');
      if (!call) throw new Error('the queue was not set');
      return (call[1] as { items: { id: string; track_id: number }[] }).items;
    };

    it('records the queue items made from a playlist when it replaces the queue', async () => {
      const onPlaylistQueued = vi.fn();
      const { result } = renderPlay('replace', onPlaylistQueued);

      await act(async () => {
        await result.current.handlePlayLibraryTrack(second, [mockTrack1, second], roadTrip);
      });

      const items = queuedItems();
      expect(items).toHaveLength(2);
      const [origins, replace] = onPlaylistQueued.mock.calls[0] as [Map<string, unknown>, boolean];
      expect(replace).toBe(true);
      expect([...origins.keys()]).toEqual(items.map((item) => item.id));
      expect(origins.get(items[1].id)).toEqual({ playlistId: 3, playlistName: 'Road trip', trackId: 2, playlistIndex: 1 });
    });

    it('forgets the playlist when a plain library play replaces the queue', async () => {
      const onPlaylistQueued = vi.fn();
      const { result } = renderPlay('replace', onPlaylistQueued);

      await act(async () => {
        await result.current.handlePlayLibraryTrack(mockTrack1);
      });

      expect(onPlaylistQueued).toHaveBeenCalledTimes(1);
      const [origins, replace] = onPlaylistQueued.mock.calls[0] as [Map<string, unknown>, boolean];
      expect(origins.size).toBe(0);
      expect(replace).toBe(true);
    });

    it('adds to what is remembered when a playlist is appended to the queue', async () => {
      const onPlaylistQueued = vi.fn();
      const { result } = renderPlay('append', onPlaylistQueued);

      await act(async () => {
        await result.current.handlePlayLibraryTrack(mockTrack1, [mockTrack1, second], roadTrip);
      });

      const [origins, replace] = onPlaylistQueued.mock.calls[0] as [Map<string, unknown>, boolean];
      expect(replace).toBe(false);
      expect(origins.size).toBe(2);
    });

    it('leaves what is remembered alone when a plain track is appended', async () => {
      const onPlaylistQueued = vi.fn();
      const { result } = renderPlay('append', onPlaylistQueued);

      await act(async () => {
        await result.current.handlePlayLibraryTrack(mockTrack1);
      });

      expect(onPlaylistQueued).not.toHaveBeenCalled();
    });

    it('records nothing when the queue is not touched', async () => {
      const onPlaylistQueued = vi.fn();
      const { result } = renderPlay('single', onPlaylistQueued);

      await act(async () => {
        await result.current.handlePlayLibraryTrack(mockTrack1, [mockTrack1, second], roadTrip);
      });

      expect(onPlaylistQueued).not.toHaveBeenCalled();
    });
  });

  describe('a track played without the queue', () => {
    async function playWithBookmark(loaded: boolean) {
      invokeMock.mockImplementation(async (cmd: string) => {
        if (cmd === 'get_bookmark') return 12_500;
        return cmd === 'load_file' ? loaded : null;
      });
      const showMessage = vi.fn();
      const setScrobbledTrackId = vi.fn();
      const setLastfmScrobbledTrackId = vi.fn();
      const { result } = renderHook(() =>
        useLibraryPlaybackActions({
          updateTracks: vi.fn(),
          albums: [mockAlbum1],
          queue: mockQueue,
          refreshQueue: vi.fn().mockResolvedValue(undefined),
          restoreActiveTrack: vi.fn().mockResolvedValue(undefined),
          albumPlaybackMode: 'single',
          activeTrackId: null,
          setActiveTrackId: vi.fn(),
          setFilePath: vi.fn(),
          status: mockStatus,
          setStatus: vi.fn(),
          desktopNotificationsEnabled: true,
          replaygainMode: 'Auto',
          listenbrainzEnabled: true,
          listenbrainzToken: 'token',
          setScrobbledTrackId,
          lastfmEnabled: true,
          lastfmSessionKey: 'key',
          lastfmCustomKey: '',
          lastfmCustomSecret: '',
          setLastfmScrobbledTrackId,
          setCurrentBookmark: vi.fn(),
          handleSeek: vi.fn().mockResolvedValue(undefined),
          handleScanPaths: vi.fn().mockResolvedValue(undefined),
          buildCurrentTrackQuery: () => listQuery,
          statsModalTrack: null,
          setStatsModalTrack: vi.fn(),
          showMessage,
          loc,
        }),
      );
      await act(async () => {
        await result.current.handlePlayLibraryTrack(mockTrack1);
      });
      const calls = invokeMock.mock.calls.map(([cmd]) => cmd);
      return { afterLoad: calls.slice(calls.indexOf('load_file') + 1), showMessage, setScrobbledTrackId, setLastfmScrobbledTrackId };
    }

    it('resumes at its bookmark and is reported as playing', async () => {
      const { afterLoad, showMessage } = await playWithBookmark(true);

      expect(afterLoad.slice(0, 2)).toEqual(['seek', 'play']);
      expect(afterLoad).toEqual(expect.arrayContaining(['submit_listenbrainz_playing_now', 'lastfm_update_now_playing']));
      expect(showMessage).toHaveBeenCalledTimes(1);
    });

    it('does nothing more when another file was opened after it', async () => {
      const { afterLoad, showMessage, setScrobbledTrackId, setLastfmScrobbledTrackId } = await playWithBookmark(false);

      expect(afterLoad).toEqual([]);
      expect(showMessage).not.toHaveBeenCalled();
      expect(setScrobbledTrackId).not.toHaveBeenCalled();
      expect(setLastfmScrobbledTrackId).not.toHaveBeenCalled();
    });
  });

  describe('a song that does not start', () => {
    const second: TrackRecord = { ...mockTrack1, id: 2, title: 'Track Two', path: '/music/track2.flac' };

    function renderStart(albumPlaybackMode: 'replace' | 'append' | 'single') {
      const isWantedAtRestore: boolean[] = [];
      const restoreActiveTrack = vi.fn(async (isWanted: () => boolean) => {
        isWantedAtRestore.push(isWanted());
      });
      const { result } = renderHook(() =>
        useLibraryPlaybackActions({
          updateTracks: vi.fn(),
          albums: [mockAlbum1],
          queue: mockQueue,
          refreshQueue: vi.fn().mockResolvedValue(undefined),
          restoreActiveTrack,
          albumPlaybackMode,
          activeTrackId: 9,
          setActiveTrackId: vi.fn(),
          setFilePath: vi.fn(),
          status: mockStatus,
          setStatus: vi.fn(),
          desktopNotificationsEnabled: false,
          replaygainMode: 'Off',
          listenbrainzEnabled: false,
          listenbrainzToken: '',
          setScrobbledTrackId: vi.fn(),
          lastfmEnabled: false,
          lastfmSessionKey: '',
          lastfmCustomKey: '',
          lastfmCustomSecret: '',
          setLastfmScrobbledTrackId: vi.fn(),
          setCurrentBookmark: vi.fn(),
          handleSeek: vi.fn().mockResolvedValue(undefined),
          handleScanPaths: vi.fn().mockResolvedValue(true),
          buildCurrentTrackQuery: () => listQuery,
          statsModalTrack: null,
          setStatsModalTrack: vi.fn(),
          showMessage: vi.fn(),
          loc,
        }),
      );
      return { result, restoreActiveTrack, isWantedAtRestore };
    }

    it.each([
      ['replace', 'set_queue'],
      ['append', 'extend_and_play_queue'],
      ['single', 'load_file'],
    ] as const)('gives the active track back to the engine in %s mode', async (mode, command) => {
      invokeMock.mockImplementation(async (cmd: string) => {
        if (cmd === command) throw new Error('missing file');
        return null;
      });
      const { result, isWantedAtRestore } = renderStart(mode);
      await act(async () => {
        await result.current.handlePlayLibraryTrack(mockTrack1);
      });
      expect(isWantedAtRestore).toEqual([true]);
    });

    it('gives the active track back when the host refused the load', async () => {
      invokeMock.mockImplementation(async (cmd: string) => (cmd === 'load_file' ? false : null));
      const { result, isWantedAtRestore } = renderStart('single');
      await act(async () => {
        await result.current.handlePlayLibraryTrack(mockTrack1);
      });
      expect(isWantedAtRestore).toEqual([true]);
    });

    it.each([
      ['a library song', (actions: ReturnType<typeof useLibraryPlaybackActions>) => actions.handlePlayLibraryTrack(second)],
      ['a file', (actions: ReturnType<typeof useLibraryPlaybackActions>) => actions.handleLoadFile(second.path)],
    ])('leaves %s alone that was started meanwhile', async (_name, startSecond) => {
      vi.useFakeTimers();
      try {
        let failFirst: (e: Error) => void = () => {};
        invokeMock.mockImplementation((cmd: string, args?: unknown) => {
          if (cmd !== 'load_file') return Promise.resolve(null);
          if ((args as { path: string }).path === second.path) return Promise.resolve(true);
          return new Promise((_resolve, reject) => { failFirst = reject; });
        });
        const { result, restoreActiveTrack } = renderStart('single');
        await act(async () => {
          const first = result.current.handlePlayLibraryTrack(mockTrack1);
          // A slow load blocks other clicks for four seconds only.
          await vi.advanceTimersByTimeAsync(4_000);
          await startSecond(result.current);
          failFirst(new Error('missing file'));
          await first;
        });
        expect(restoreActiveTrack).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('handles bookmark saving and jumping', async () => {
    const setCurrentBookmark = vi.fn();
    const handleSeek = vi.fn().mockResolvedValue(undefined);
    const showMessage = vi.fn();

    const { result } = renderHook(() =>
      useLibraryPlaybackActions({
        updateTracks: vi.fn(),
        albums: [mockAlbum1],
        queue: mockQueue,
        refreshQueue: vi.fn().mockResolvedValue(undefined),
        restoreActiveTrack: vi.fn().mockResolvedValue(undefined),
        albumPlaybackMode: 'replace',
        activeTrackId: 1,
        setActiveTrackId: vi.fn(),
        setFilePath: vi.fn(),
        status: mockStatus,
        setStatus: vi.fn(),
        desktopNotificationsEnabled: false,
        replaygainMode: 'Off',
        listenbrainzEnabled: false,
        listenbrainzToken: '',
        setScrobbledTrackId: vi.fn(),
        lastfmEnabled: false,
        lastfmSessionKey: '',
        lastfmCustomKey: '',
        lastfmCustomSecret: '',
        setLastfmScrobbledTrackId: vi.fn(),
        setCurrentBookmark,
        handleSeek,
        handleScanPaths: vi.fn().mockResolvedValue(undefined),
        buildCurrentTrackQuery: () => listQuery,
        statsModalTrack: null,
        setStatsModalTrack: vi.fn(),
        showMessage,
        loc,
      })
    );

    await act(async () => {
      await result.current.handleSaveBookmark();
    });

    expect(invokeMock).toHaveBeenCalledWith('save_bookmark', {
      trackId: 1,
      positionMs: 45000,
    });
    expect(setCurrentBookmark).toHaveBeenCalledWith(45000);

    await act(async () => {
      await result.current.handleJumpToBookmark(12000);
    });

    expect(handleSeek).toHaveBeenCalledWith(12000);
  });

  it('handles toggling track favorite', async () => {
    const updateTracks = vi.fn();
    const showMessage = vi.fn();
    invokeMock.mockResolvedValue(true);

    const { result } = renderHook(() =>
      useLibraryPlaybackActions({
        updateTracks,
        albums: [mockAlbum1],
        queue: mockQueue,
        refreshQueue: vi.fn().mockResolvedValue(undefined),
        restoreActiveTrack: vi.fn().mockResolvedValue(undefined),
        albumPlaybackMode: 'replace',
        activeTrackId: null,
        setActiveTrackId: vi.fn(),
        setFilePath: vi.fn(),
        status: mockStatus,
        setStatus: vi.fn(),
        desktopNotificationsEnabled: false,
        replaygainMode: 'Off',
        listenbrainzEnabled: false,
        listenbrainzToken: '',
        setScrobbledTrackId: vi.fn(),
        lastfmEnabled: false,
        lastfmSessionKey: '',
        lastfmCustomKey: '',
        lastfmCustomSecret: '',
        setLastfmScrobbledTrackId: vi.fn(),
        setCurrentBookmark: vi.fn(),
        handleSeek: vi.fn().mockResolvedValue(undefined),
        handleScanPaths: vi.fn().mockResolvedValue(undefined),
        buildCurrentTrackQuery: () => listQuery,
        statsModalTrack: null,
        setStatsModalTrack: vi.fn(),
        showMessage,
        loc,
      })
    );

    await act(async () => {
      await result.current.handleToggleFavorite(1);
    });

    expect(invokeMock).toHaveBeenCalledWith('toggle_favorite', { trackId: 1 });
    expect(updateTracks).toHaveBeenCalled();
    expect(showMessage).toHaveBeenCalledWith(loc.notifications.addedFavorite);
  });

  it('shuffling given tracks replaces the queue, enables backend shuffle and starts playback in order', async () => {
    const mockTrack2: TrackRecord = { ...mockTrack1, id: 2, path: '/music/track2.flac', title: 'Track Two' };
    const showMessage = vi.fn();

    const { result } = renderHook(() =>
      useLibraryPlaybackActions({
        updateTracks: vi.fn(),
        albums: [mockAlbum1],
        queue: mockQueue,
        refreshQueue: vi.fn().mockResolvedValue(undefined),
        restoreActiveTrack: vi.fn().mockResolvedValue(undefined),
        albumPlaybackMode: 'replace',
        activeTrackId: null,
        setActiveTrackId: vi.fn(),
        setFilePath: vi.fn(),
        status: mockStatus,
        setStatus: vi.fn(),
        desktopNotificationsEnabled: false,
        replaygainMode: 'Off',
        listenbrainzEnabled: false,
        listenbrainzToken: '',
        setScrobbledTrackId: vi.fn(),
        lastfmEnabled: false,
        lastfmSessionKey: '',
        lastfmCustomKey: '',
        lastfmCustomSecret: '',
        setLastfmScrobbledTrackId: vi.fn(),
        setCurrentBookmark: vi.fn(),
        handleSeek: vi.fn().mockResolvedValue(undefined),
        handleScanPaths: vi.fn().mockResolvedValue(undefined),
        buildCurrentTrackQuery: () => listQuery,
        statsModalTrack: null,
        setStatsModalTrack: vi.fn(),
        showMessage,
        loc,
      })
    );

    await act(async () => {
      await result.current.handleShuffleAll([mockTrack1, mockTrack2]);
    });

    const commands = invokeMock.mock.calls.map(([cmd]) => cmd);
    const setQueueAt = commands.indexOf('set_queue');
    const setShuffleAt = commands.indexOf('set_shuffle');
    const playAt = commands.indexOf('play');
    expect(setQueueAt).toBeGreaterThanOrEqual(0);
    expect(setShuffleAt).toBeGreaterThan(setQueueAt);
    expect(playAt).toBeGreaterThan(setShuffleAt);
    expect(invokeMock).toHaveBeenCalledWith('set_shuffle', { enabled: true });
    expect(showMessage).not.toHaveBeenCalledWith(expect.anything(), true);
  });

  it('shuffles the whole list on screen in the backend', async () => {
    const showMessage = vi.fn();
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'shuffle_library_query' ? { id: 'q', title: 'Track One' } : null));

    const { result } = renderHook(() =>
      useLibraryPlaybackActions({
        updateTracks: vi.fn(),
        albums: [mockAlbum1],
        queue: mockQueue,
        refreshQueue: vi.fn().mockResolvedValue(undefined),
        restoreActiveTrack: vi.fn().mockResolvedValue(undefined),
        albumPlaybackMode: 'replace',
        activeTrackId: null,
        setActiveTrackId: vi.fn(),
        setFilePath: vi.fn(),
        status: mockStatus,
        setStatus: vi.fn(),
        desktopNotificationsEnabled: false,
        replaygainMode: 'Off',
        listenbrainzEnabled: false,
        listenbrainzToken: '',
        setScrobbledTrackId: vi.fn(),
        lastfmEnabled: false,
        lastfmSessionKey: '',
        lastfmCustomKey: '',
        lastfmCustomSecret: '',
        setLastfmScrobbledTrackId: vi.fn(),
        setCurrentBookmark: vi.fn(),
        handleSeek: vi.fn().mockResolvedValue(undefined),
        handleScanPaths: vi.fn().mockResolvedValue(undefined),
        buildCurrentTrackQuery: () => listQuery,
        statsModalTrack: null,
        setStatsModalTrack: vi.fn(),
        showMessage,
        loc,
      })
    );

    await act(async () => {
      await result.current.handleShuffleAll();
    });

    expect(invokeMock).toHaveBeenCalledWith('shuffle_library_query', { query: listQuery });
    expect(invokeMock).toHaveBeenCalledWith('set_shuffle', { enabled: true });
    expect(showMessage).toHaveBeenCalledWith(expect.stringContaining('Track One'));
  });

  it('drops a single audio file, updates activeTrackId/filePath/status, refreshes queue, and starts playback', async () => {
    // Dropped through a linked folder: the library stores where the file really is.
    const droppedPath = '/home/kamu/Downloads/20 Sorrowful feather C2Rmix.flac';
    const storedPath = '/home/kamu/Nextcloud/Downloads/20 Sorrowful feather C2Rmix.flac';
    const scannedTrack: TrackRecord = {
      ...mockTrack1,
      id: 42,
      title: 'Sorrowful feather C2Rmix',
      artist: 'TENMON & Eiichiro Yanagi',
      path: storedPath,
      duration_ms: 215000,
    };
    const describedFile: QueueItem = {
      id: 'track-42-1',
      track_id: 42,
      uri: storedPath,
      title: scannedTrack.title,
      artist: scannedTrack.artist,
      album: 'New album',
      duration_ms: 215000,
    };
    const nextStatus: PlaybackStatus = {
      ...mockStatus,
      state: 'Playing',
      position_ms: 0,
      duration_ms: 215000,
      current_track: {
        id: 'track-42',
        track_id: 42,
        uri: storedPath,
        title: 'Sorrowful feather C2Rmix',
        artist: 'TENMON & Eiichiro Yanagi',
        album: 'ef - a tale of memories. ORIGINAL SOUNDTRACK -espressivo-',
        duration_ms: 215000,
      },
    };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_status') return nextStatus;
      if (cmd === 'describe_files') return [describedFile];
      return null;
    });

    const setActiveTrackId = vi.fn();
    const setFilePath = vi.fn();
    const setStatus = vi.fn();
    const refreshQueue = vi.fn().mockResolvedValue(undefined);
    const handleScanPaths = vi.fn().mockResolvedValue(true);

    const { result } = renderHook(() =>
      useLibraryPlaybackActions({
        updateTracks: vi.fn(),
        albums: [],
        queue: mockQueue,
        refreshQueue,
        restoreActiveTrack: vi.fn().mockResolvedValue(undefined),
        albumPlaybackMode: 'replace',
        activeTrackId: 1,
        setActiveTrackId,
        setFilePath,
        status: mockStatus,
        setStatus,
        desktopNotificationsEnabled: false,
        replaygainMode: 'Off',
        listenbrainzEnabled: false,
        listenbrainzToken: '',
        setScrobbledTrackId: vi.fn(),
        lastfmEnabled: false,
        lastfmSessionKey: '',
        lastfmCustomKey: '',
        lastfmCustomSecret: '',
        setLastfmScrobbledTrackId: vi.fn(),
        setCurrentBookmark: vi.fn(),
        handleSeek: vi.fn().mockResolvedValue(undefined),
        handleScanPaths,
        buildCurrentTrackQuery: () => listQuery,
        statsModalTrack: null,
        setStatsModalTrack: vi.fn(),
        showMessage: vi.fn(),
        loc,
      })
    );

    await act(async () => {
      await result.current.handleDropPaths([droppedPath]);
    });

    expect(handleScanPaths).toHaveBeenCalledWith([droppedPath], { skipAutoActivate: true });
    expect(setActiveTrackId).toHaveBeenCalledWith(42);
    expect(setFilePath).toHaveBeenCalledWith(storedPath);
    expect(invokeMock).toHaveBeenCalledWith('set_queue', {
      items: [describedFile],
      startIndex: 0,
    });
    expect(refreshQueue).toHaveBeenCalled();
    expect(setStatus).toHaveBeenCalledWith(nextStatus);
  });

  it('sends desktop notifications on play and load only when desktopNotificationsEnabled is true', async () => {
    const createHook = (desktopNotificationsEnabled: boolean) =>
      renderHook(() =>
        useLibraryPlaybackActions({
          updateTracks: vi.fn(),
          albums: [mockAlbum1],
          queue: mockQueue,
          refreshQueue: vi.fn().mockResolvedValue(undefined),
          restoreActiveTrack: vi.fn().mockResolvedValue(undefined),
          albumPlaybackMode: 'replace',
          activeTrackId: null,
          setActiveTrackId: vi.fn(),
          setFilePath: vi.fn(),
          status: mockStatus,
          setStatus: vi.fn(),
          desktopNotificationsEnabled,
          replaygainMode: 'Off',
          listenbrainzEnabled: false,
          listenbrainzToken: '',
          setScrobbledTrackId: vi.fn(),
          lastfmEnabled: false,
          lastfmSessionKey: '',
          lastfmCustomKey: '',
          lastfmCustomSecret: '',
          setLastfmScrobbledTrackId: vi.fn(),
          setCurrentBookmark: vi.fn(),
          handleSeek: vi.fn().mockResolvedValue(undefined),
          handleScanPaths: vi.fn().mockResolvedValue(undefined),
          buildCurrentTrackQuery: () => listQuery,
          statsModalTrack: null,
          setStatsModalTrack: vi.fn(),
          showMessage: vi.fn(),
          loc,
        }),
      );

    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === 'describe_files'
        ? [{ id: 'track-1-1', track_id: 1, uri: mockTrack1.path, title: 'Track One', artist: 'Artist One', album: 'Album One', duration_ms: 1 }]
        : null,
    );
    const enabled = createHook(true);
    await act(async () => {
      await enabled.result.current.handlePlayLibraryTrack(mockTrack1);
      await enabled.result.current.handleLoadFile(mockTrack1.path);
    });
    expect(invokeMock).toHaveBeenCalledWith('show_desktop_notification', {
      title: 'Track One',
      body: 'Artist One • Album One',
      icon: null,
    });
    expect(invokeMock).toHaveBeenCalledWith('show_desktop_notification', {
      title: 'Track One',
      body: 'Artist One',
      icon: null,
    });

    invokeMock.mockClear();
    const disabled = createHook(false);
    await act(async () => {
      await disabled.result.current.handlePlayLibraryTrack(mockTrack1);
      await disabled.result.current.handleLoadFile(mockTrack1.path);
    });
    const notificationCalls = invokeMock.mock.calls.filter(([cmd]) => cmd === 'show_desktop_notification');
    expect(notificationCalls).toHaveLength(0);
  });
});
