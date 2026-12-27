import { useState, useEffect } from 'react';
import { renderHook, act, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { usePlaybackController } from './usePlaybackController';
import { livePlayback } from '../state/livePlayback';
import { setHostActivity } from '../state/windowActivity';
import type { PlaybackProgress, PlaybackStatus } from '../types/playback';
import type { PlaybackQueue } from '../types/queue';
import { getTranslations } from '../i18n';
import { invokeMock as mockInvoke } from '../test/ipcMock';

const eventHandlers = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, cb: (e: { payload: unknown }) => void) => {
    eventHandlers.set(name, cb);
    return Promise.resolve(() => eventHandlers.delete(name));
  }),
}));

function emitProgress(progress: PlaybackProgress) {
  eventHandlers.get('auralune://playback-progress')?.({ payload: progress });
}

function emitStatus(status: PlaybackStatus) {
  eventHandlers.get('auralune://playback-status')?.({ payload: status });
}


describe('usePlaybackController', () => {
  const loc = getTranslations('en');
  let mockStatus: PlaybackStatus;
  let setStatus: ReturnType<typeof vi.fn>;
  let setFilePath: ReturnType<typeof vi.fn>;
  let setActiveTrackId: ReturnType<typeof vi.fn>;
  let refreshQueue: ReturnType<typeof vi.fn>;
  let updateTracks: ReturnType<typeof vi.fn>;
  let setReplaygainStatus: ReturnType<typeof vi.fn>;
  let showMessage: ReturnType<typeof vi.fn>;

  const mockQueue: PlaybackQueue = {
    items: [],
    current_index: null,
    loop_mode: 'None',
    shuffle: false,
    shuffle_order: [],
    shuffle_cursor: 0,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    mockStatus = {
      state: 'Stopped',
      position_ms: 0,
      duration_ms: 200000,
      volume: 0.8,
      tempo_ratio: 1.0,
      pitch_semitones: 0.0,
      rate_ratio: 1.0,
      engine: 'RubberBand',
      capabilities: {
        engine: 'RubberBand',
        name: 'RubberBand',
        min_pitch_semitones: -12,
        max_pitch_semitones: 12,
        min_tempo_ratio: 0.5,
        max_tempo_ratio: 2.0,
        supports_formants: true,
        description: 'High quality DSP',
      },
      current_track: null,
      stop_after_current: false,
      equalizer_enabled: false,
      equalizer_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      parametric_eq_enabled: false,
      compressor_enabled: false,
      saturator_enabled: false,
      limiter_enabled: true,
    };

    setStatus = vi.fn((updater) => {
      if (typeof updater === 'function') {
        mockStatus = updater(mockStatus);
      } else {
        mockStatus = updater;
      }
    });

    setFilePath = vi.fn();
    setActiveTrackId = vi.fn();
    refreshQueue = vi.fn(async () => {});
    updateTracks = vi.fn();
    setReplaygainStatus = vi.fn();
    showMessage = vi.fn();

    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_status') return mockStatus;
      if (cmd === 'get_bookmark') return null;
      if (cmd === 'get_track_bookmarks') return [];
      return null;
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function setupHook(overrides: Partial<Parameters<typeof usePlaybackController>[0]> = {}) {
    return renderHook(() =>
      usePlaybackController({
        status: mockStatus,
        setStatus: setStatus as any,
        setFilePath: setFilePath as any,
        activeTrackId: 10,
        setActiveTrackId: setActiveTrackId as any,
        queue: mockQueue,
        refreshQueue: refreshQueue as any,
        seekFadeEnabled: true,
        updateTracks: updateTracks as any,
        albums: [],
        setReplaygainStatus: setReplaygainStatus as any,
        showMessage: showMessage as any,
        loc,
        ...overrides,
      })
    );
  }

  it('forgets the id of the song before when a file outside the library plays', () => {
    setupHook();
    const play = (track_id: number | null, uri: string) =>
      act(() => {
        const current_track = { id: uri, track_id, uri, title: 'Song', artist: 'Artist', album: null, duration_ms: 1000 };
        eventHandlers.get('auralune://playback-status')?.({ payload: { ...mockStatus, state: 'Playing', current_track } });
      });
    play(10, '/music/known.flac');
    expect(setActiveTrackId).toHaveBeenLastCalledWith(10);

    play(null, '/downloads/outside.wma');
    expect(setActiveTrackId).toHaveBeenLastCalledWith(null);
  });

  describe('after a song failed to start', () => {
    const song = (track_id: number | null, uri: string) =>
      ({ id: uri, track_id, uri, title: 'Song', artist: 'Artist', album: null, duration_ms: 1000 });

    it('takes back the song that still plays, although its status was applied before', async () => {
      const { result } = setupHook();
      mockStatus = { ...mockStatus, state: 'Playing', current_track: song(10, '/music/a.flac') };
      act(() => emitStatus(mockStatus));
      setActiveTrackId.mockClear();
      setFilePath.mockClear();

      // The status events of the old song must not end a slow load.
      act(() => emitStatus(mockStatus));
      expect(setActiveTrackId).not.toHaveBeenCalled();

      await act(() => result.current.restoreActiveTrack(() => true));
      expect(setActiveTrackId).toHaveBeenLastCalledWith(10);
      expect(setFilePath).toHaveBeenLastCalledWith('/music/a.flac');
    });

    it('shows no song when nothing is loaded', async () => {
      const { result } = setupHook();
      await act(() => result.current.restoreActiveTrack(() => true));
      expect(setActiveTrackId).toHaveBeenLastCalledWith(null);
      expect(setFilePath).toHaveBeenLastCalledWith('');
    });

    it('changes nothing when another song was started while the status was read', async () => {
      const { result } = setupHook();
      mockStatus = { ...mockStatus, state: 'Playing', current_track: song(10, '/music/a.flac') };
      act(() => emitStatus(mockStatus));
      setActiveTrackId.mockClear();
      await act(() => result.current.restoreActiveTrack(() => false));
      expect(setActiveTrackId).not.toHaveBeenCalled();
    });
  });

  it('patches the track row when the backend reports a recorded play', () => {
    setupHook();
    act(() => {
      eventHandlers.get('auralune://play-recorded')?.({
        payload: { track_id: 10, play_count: 4, last_played_at: 1_700_000_000 },
      });
    });
    expect(updateTracks).toHaveBeenCalledTimes(1);
    const updater = updateTracks.mock.calls[0][0] as (prev: unknown[]) => unknown[];
    const next = updater([
      { id: 10, play_count: 3, last_played_at: 1 },
      { id: 11, play_count: 9, last_played_at: 2 },
    ]);
    expect(next).toEqual([
      { id: 10, play_count: 4, last_played_at: 1_700_000_000 },
      { id: 11, play_count: 9, last_played_at: 2 },
    ]);
  });

  it('handlePlayPause leaves the choice between play and pause to the player', async () => {
    const { result } = renderHook(
      (props: Partial<Parameters<typeof usePlaybackController>[0]>) =>
        usePlaybackController({
          status: mockStatus,
          setStatus: setStatus as any,
          setFilePath: setFilePath as any,
          activeTrackId: 10,
          setActiveTrackId: setActiveTrackId as any,
          queue: mockQueue,
          refreshQueue: refreshQueue as any,
          seekFadeEnabled: true,
          updateTracks: updateTracks as any,
          albums: [],
          setReplaygainStatus: setReplaygainStatus as any,
          showMessage: showMessage as any,
          loc,
          ...props,
        }),
      { initialProps: { status: mockStatus } }
    );

    await act(async () => {
      await result.current.handlePlayPause();
    });

    expect(mockInvoke).toHaveBeenCalledWith('play_pause');
    expect(mockInvoke).not.toHaveBeenCalledWith('play');
    expect(mockInvoke).not.toHaveBeenCalledWith('pause');
  });

  it('prevents duplicate ListenBrainz scrobbles across rapid 50 ms status ticks before re-render', async () => {
    const setScrobbledTrackId = vi.fn();
    const track = {
      id: 77,
      title: 'Fast Tick Song',
      artist: 'Artist',
      album_artist: 'Artist',
      album_id: null,
      path: '/music/fast.flac',
      duration_ms: 120_000,
      format: 'flac',
      sample_rate: 44100,
      channels: 2,
      disc_no: 1,
      track_no: 1,
      bit_depth: 16,
      file_size: 1024,
      modified_time: 1000,
    };

    mockInvoke.mockImplementation(async (cmd: string) => (cmd === 'get_library_track' ? track : undefined));
    setupHook({
      listenbrainzEnabled: true,
      listenbrainzToken: 'tok-123',
      scrobbledTrackId: null,
      setScrobbledTrackId,
    });
    await act(async () => {});
    mockInvoke.mockClear();

    const playingPastThreshold: PlaybackStatus = {
      ...mockStatus,
      state: 'Playing',
      position_ms: 70_000,
      duration_ms: 120_000,
      current_track: {
        id: 'track-77',
        uri: '/music/fast.flac',
        track_id: 77,
        title: 'Fast Tick Song',
        artist: 'Artist',
        album: null,
        duration_ms: 120_000,
      },
    };

    await act(async () => {
      emitStatus(playingPastThreshold);
      emitStatus({ ...playingPastThreshold, position_ms: 70_050 });
    });

    const scrobbleCalls = mockInvoke.mock.calls.filter(
      ([cmd]) => cmd === 'submit_listenbrainz_listen',
    );
    expect(scrobbleCalls).toHaveLength(1);
    expect(setScrobbledTrackId).toHaveBeenCalledWith(77);
  });

  it('handleSeekPreview moves the live position without re-rendering App or firing IPC seek', () => {
    const { result } = setupHook();
    setStatus.mockClear();
    act(() => {
      result.current.handleSeekPreview(12000);
    });
    expect(livePlayback.getSnapshot()).toMatchObject({ ready: true, positionMs: 12000 });
    expect(setStatus).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalledWith('seek', expect.anything());
  });

  it('handleSeekCancel returns to the playing position and follows the engine again', () => {
    const { result } = setupHook();
    act(() => emitProgress({ position_ms: 5_000, duration_ms: 200_000 }));
    act(() => {
      result.current.handleSeekPreview(12_000);
      result.current.handleSeekPreview(90_000);
      result.current.handleSeekCancel();
    });
    expect(livePlayback.getSnapshot().positionMs).toBe(5_000);
    expect(mockInvoke).not.toHaveBeenCalledWith('seek', expect.anything());

    act(() => emitProgress({ position_ms: 5_050, duration_ms: 200_000 }));
    expect(livePlayback.getSnapshot().positionMs).toBe(5_050);
  });

  it('handleSeekCommit respects seekFadeEnabled by default on progress bar release', async () => {
    const { result } = setupHook({ seekFadeEnabled: true });
    await act(async () => {});
    setStatus.mockClear();
    await act(async () => {
      await result.current.handleSeekCommit(42000);
    });
    expect(livePlayback.getSnapshot().positionMs).toBe(42000);
    expect(setStatus).not.toHaveBeenCalled();
    expect(mockInvoke).toHaveBeenCalledWith('seek', { positionMs: 42000, fade: true });
  });

  it('handleSeekCommit honors explicit fade override', async () => {
    const { result } = setupHook({ seekFadeEnabled: true });
    await act(async () => {});
    setStatus.mockClear();
    await act(async () => {
      await result.current.handleSeekCommit(42000, false);
    });
    expect(livePlayback.getSnapshot().positionMs).toBe(42000);
    expect(setStatus).not.toHaveBeenCalled();
    expect(mockInvoke).toHaveBeenCalledWith('seek', { positionMs: 42000, fade: false });
  });

  it('handleVolumeChange publishes to livePlayback and never touches App state', async () => {
    const { result } = setupHook();
    await act(async () => {});
    setStatus.mockClear();
    act(() => {
      result.current.handleVolumeChange(0.65);
    });
    expect(livePlayback.getSnapshot()).toMatchObject({ volumeReady: true, volume: 0.65 });
    // Instant mode still ramps for a few ms in the engine, so a jump never clicks.
    expect(mockInvoke).toHaveBeenCalledWith('set_volume', { volume: 0.65, smooth: true, fadeMs: 15 });

    act(() => {
      result.current.handleVolumeChange(0.7, true);
    });
    expect(livePlayback.getSnapshot().volume).toBe(0.7);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it('smooth jump ends on the exact target without an App commit', async () => {
    const { result } = setupHook({ instantVolume: false });
    await act(async () => {});
    setStatus.mockClear();
    act(() => {
      result.current.handleVolumeChange(0.2, true);
    });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(livePlayback.getSnapshot().volume).toBe(0.2);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it('mute after a drag restores the dragged level', async () => {
    const { result } = setupHook();
    await act(async () => {});
    act(() => {
      result.current.handleVolumeChange(0.35);
    });
    act(() => result.current.handleToggleMute());
    act(() => result.current.handleToggleMute());
    expect(mockInvoke).toHaveBeenLastCalledWith('set_volume', { volume: 0.35, smooth: true, fadeMs: 15 });
  });

  it('handleToggleMute mutes and restores last non-zero volume', async () => {
    const { result, rerender } = renderHook(
      (props: any) =>
        usePlaybackController({
          status: mockStatus,
          setStatus,
          setFilePath,
          activeTrackId: 10,
          setActiveTrackId,
          queue: mockQueue,
          refreshQueue,
          seekFadeEnabled: true,
          updateTracks,
          albums: [],
          setReplaygainStatus,
          showMessage,
          loc,
          ...props,
        }),
      { initialProps: { status: { ...mockStatus, volume: 0.8 }, instantVolume: true } }
    );

    // Initially volume is 0.8 -> mutes to 0
    act(() => {
      result.current.handleToggleMute();
    });
    expect(mockInvoke).toHaveBeenCalledWith('set_volume', { volume: 0, smooth: true, fadeMs: 15 });

    // Muted: rerender with volume 0 -> unmute restores 0.8
    rerender({ status: { ...mockStatus, volume: 0 }, instantVolume: true });
    act(() => {
      result.current.handleToggleMute();
    });
    expect(mockInvoke).toHaveBeenCalledWith('set_volume', { volume: 0.8, smooth: true, fadeMs: 15 });

    // With smooth volume the same toggle fades for longer.
    rerender({ status: { ...mockStatus, volume: 0.75 }, instantVolume: false });
    act(() => {
      result.current.handleToggleMute();
    });
    expect(mockInvoke).toHaveBeenCalledWith('set_volume', { volume: 0, smooth: true, fadeMs: 120 });
  });

  it('handleVolumeChange in smooth fade mode sends smooth flag and fadeMs via livePlayback', async () => {
    const { result } = setupHook({ instantVolume: false });
    setStatus.mockClear();
    act(() => {
      result.current.handleVolumeChange(0.45);
    });
    expect(livePlayback.getSnapshot()).toMatchObject({ volumeReady: true, volume: 0.45 });
    expect(setStatus).not.toHaveBeenCalled();
    expect(mockInvoke).toHaveBeenCalledWith('set_volume', { volume: 0.45, smooth: true, fadeMs: 60 });
  });

  it('saves the volume once, 750 ms after the last change', () => {
    const { result } = setupHook();
    const saves = () => mockInvoke.mock.calls.filter(([cmd]) => cmd === 'set_app_setting');

    act(() => {
      result.current.handleVolumeChange(0.3);
      vi.advanceTimersByTime(500);
      result.current.handleVolumeChange(0.4);
      vi.advanceTimersByTime(500);
      result.current.handleVolumeChange(0.5);
      vi.advanceTimersByTime(749);
    });
    expect(saves()).toHaveLength(0);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(saves()).toEqual([['set_app_setting', { key: 'playback_volume', value: '0.5' }]]);
  });

  it('handleCycleLoopMode cycles through loop modes', async () => {
    const { result } = setupHook({ queue: { ...mockQueue, loop_mode: 'None' } });
    await act(async () => {
      await result.current.handleCycleLoopMode();
    });
    expect(mockInvoke).toHaveBeenCalledWith('set_loop_mode', { mode: 'Queue' });
    expect(refreshQueue).toHaveBeenCalled();
  });

  describe('status events from the backend ticker', () => {
    const playing = (position_ms: number, extra: Partial<PlaybackStatus> = {}): PlaybackStatus => ({
      ...mockStatus,
      state: 'Playing',
      position_ms,
      ...extra,
    });

    it('publishes every frame to the live store but commits React state only on real changes', async () => {
      setupHook();
      await act(async () => {});
      act(() => emitStatus(playing(10_000)));
      setStatus.mockClear();

      act(() => {
        emitStatus(playing(10_100));
        emitStatus(playing(10_200));
        emitStatus(playing(10_300));
      });

      expect(livePlayback.getSnapshot()).toMatchObject({ ready: true, positionMs: 10_300 });
      // The updater is called, but without structural changes it returns the previous object (no re-render).
      expect(mockStatus.position_ms).toBe(10_000);

      act(() => emitStatus(playing(10_300, { stop_after_current: true })));
      expect(mockStatus.stop_after_current).toBe(true);
      expect(mockStatus.position_ms).toBe(10_300);
    });

    it('takes progress events without touching the App state', async () => {
      const { result } = setupHook();
      await act(async () => {});
      act(() => emitStatus({ ...mockStatus, state: 'Playing', position_ms: 1_000 }));
      setStatus.mockClear();

      act(() => emitProgress({ position_ms: 1_050, duration_ms: 200_000 }));
      expect(livePlayback.getSnapshot()).toMatchObject({ positionMs: 1_050 });

      act(() => result.current.handleSeekPreview(90_000));
      act(() => emitProgress({ position_ms: 1_150, duration_ms: 200_000 }));
      expect(livePlayback.getSnapshot()).toMatchObject({ positionMs: 90_000 });
      expect(setStatus).not.toHaveBeenCalled();
    });

    it('jumps back to loop point A on a progress event too', async () => {
      const { result } = setupHook();
      await act(async () => {});
      act(() => emitStatus({ ...mockStatus, state: 'Playing', position_ms: 5_000 }));
      act(() => {
        result.current.setLoopPointA(5_000);
        result.current.setLoopPointB(8_000);
      });
      mockInvoke.mockClear();
      act(() => emitProgress({ position_ms: 7_990, duration_ms: 200_000 }));
      expect(mockInvoke).not.toHaveBeenCalledWith('seek', expect.anything());
      await act(async () => emitProgress({ position_ms: 8_010, duration_ms: 200_000 }));
      expect(mockInvoke).toHaveBeenCalledWith('seek', { positionMs: 5_000, fade: true });
    });

    it('mutes from the live volume, which the App state does not follow', async () => {
      const { result } = setupHook({ instantVolume: true });
      await act(async () => {});
      act(() => emitStatus({ ...mockStatus, volume: 0.3 }));
      act(() => result.current.handleToggleMute());
      act(() => result.current.handleToggleMute());
      expect(mockInvoke).toHaveBeenLastCalledWith('set_volume', { volume: 0.3, smooth: true, fadeMs: 15 });
    });

    it('reads the status when events stop, but not while the window is hidden', async () => {
      setupHook();
      await act(async () => {});
      act(() => emitStatus(playing(1_000)));
      const reads = () => mockInvoke.mock.calls.filter(([cmd]) => cmd === 'get_status').length;
      mockInvoke.mockClear();

      await act(async () => vi.advanceTimersByTimeAsync(3_000));
      expect(reads()).toBe(0);
      await act(async () => vi.advanceTimersByTimeAsync(2_000));
      expect(reads()).toBeGreaterThan(0);

      act(() => setHostActivity('hidden'));
      mockInvoke.mockClear();
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(reads()).toBe(0);

      await act(async () => setHostActivity('active'));
      expect(reads()).toBe(1);
    });

    it('keeps the dragged position while the user is seeking', async () => {
      const { result } = setupHook();
      await act(async () => {});
      act(() => {
        result.current.handleSeekPreview(50_000);
        emitStatus(playing(10_000));
      });
      expect(livePlayback.getSnapshot().positionMs).toBe(50_000);
    });

    it('clears the A-B points when another track starts, but keeps them within the same track', async () => {
      const { result } = setupHook();
      await act(async () => {});
      const track = (uri: string, track_id: number) => ({
        id: `t-${track_id}`,
        uri,
        track_id,
        title: 'Song',
        artist: 'Artist',
        album: null,
        duration_ms: 200_000,
      });
      act(() => emitStatus(playing(1_000, { current_track: track('/music/a.flac', 1) })));
      act(() => {
        result.current.setLoopPointA(38_000);
        result.current.setLoopPointB(43_000);
      });
      act(() => emitStatus(playing(2_000, { current_track: track('/music/a.flac', 1) })));
      expect(result.current.loopPointA).toBe(38_000);
      expect(result.current.loopPointB).toBe(43_000);

      act(() => emitStatus(playing(100, { current_track: track('/music/b.flac', 2) })));
      expect(result.current.loopPointA).toBeNull();
      expect(result.current.loopPointB).toBeNull();
    });

    it('tells the engine while a complete A-B loop is set', async () => {
      const { result } = setupHook();
      await act(async () => {});
      const lastSent = () =>
        mockInvoke.mock.calls.filter(([command]) => command === 'set_section_loop').at(-1)?.[1];

      act(() => result.current.setLoopPointA(38_000));
      expect(lastSent()).toEqual({ active: false });
      act(() => result.current.setLoopPointB(43_000));
      expect(lastSent()).toEqual({ active: true });
      act(() => result.current.setLoopPointB(null));
      expect(lastSent()).toEqual({ active: false });
    });

    it('jumps back to loop point A as soon as a frame passes loop point B', async () => {
      const { result } = setupHook();
      await act(async () => {});
      act(() => {
        result.current.setLoopPointA(5_000);
        result.current.setLoopPointB(8_000);
      });

      await act(async () => {
        emitStatus(playing(7_900));
        emitStatus(playing(8_000));
        emitStatus(playing(8_100));
      });

      const seeks = mockInvoke.mock.calls.filter(([cmd]) => cmd === 'seek');
      expect(seeks).toHaveLength(1);
      expect(seeks[0][1]).toMatchObject({ positionMs: 5_000 });
    });

    it('jumps back again when the first jump did not happen', async () => {
      vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
      const { result } = setupHook();
      await act(async () => {});
      act(() => {
        result.current.setLoopPointA(5_000);
        result.current.setLoopPointB(8_000);
      });
      const seeks = () => mockInvoke.mock.calls.filter(([cmd]) => cmd === 'seek');

      await act(async () => emitStatus(playing(8_100)));
      expect(seeks()).toHaveLength(1);
      // Playback runs on past point B: the jump was refused.
      vi.mocked(Date.now).mockReturnValue(1_002_000);
      await act(async () => emitStatus(playing(10_100)));

      expect(seeks()).toHaveLength(2);
      vi.mocked(Date.now).mockRestore();
    });

    it('tells the engine about the loop again when the track is played from its stems', async () => {
      const { result } = setupHook();
      await act(async () => {});
      const current_track = {
        id: 'q-1',
        uri: '/music/a.flac',
        track_id: 1,
        title: 'Song',
        artist: 'Artist',
        album: null,
        duration_ms: 200_000,
      };
      act(() => emitStatus(playing(5_000, { current_track })));
      act(() => {
        result.current.setLoopPointA(5_000);
        result.current.setLoopPointB(8_000);
      });
      mockInvoke.mockClear();

      act(() => emitStatus(playing(5_100, { current_track })));
      expect(mockInvoke).not.toHaveBeenCalledWith('set_section_loop', expect.anything());
      act(() => emitStatus(playing(5_200, { current_track, is_stems_active: true })));

      expect(mockInvoke).toHaveBeenCalledWith('set_section_loop', { active: true });
      expect(result.current.loopPointB).toBe(8_000);
    });

    it('reports each loop restart once and leaves the jump to a listener that takes it over', async () => {
      const { result } = setupHook();
      await act(async () => {});
      act(() => {
        result.current.setLoopPointA(5_000);
        result.current.setLoopPointB(8_000);
      });
      const onRestart = vi.fn(() => true);
      result.current.loopRestartRef.current = onRestart;

      await act(async () => {
        emitStatus(playing(8_000));
        emitStatus(playing(8_100));
      });

      expect(onRestart).toHaveBeenCalledTimes(1);
      expect(onRestart).toHaveBeenCalledWith(5_000);
      expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === 'seek')).toHaveLength(0);
    });

    it('snaps a seek before A or past B to A while an A-B loop is active', async () => {
      const { result } = setupHook();
      await act(async () => {});
      act(() => {
        result.current.setLoopPointA(5_000);
        result.current.setLoopPointB(8_000);
      });
      mockInvoke.mockClear();

      await act(async () => {
        await result.current.handleSeekCommit(1_000, false);
        await result.current.handleSeekCommit(9_000, false);
        await result.current.handleSeekCommit(6_000, false);
      });

      const positions = mockInvoke.mock.calls
        .filter(([cmd]) => cmd === 'seek')
        .map(([, args]) => (args as { positionMs: number }).positionMs);
      expect(positions).toEqual([5_000, 5_000, 6_000]);
    });

    it('two identical status events cause no second App state commit (including replaygain_status)', async () => {
      const settledStatus: PlaybackStatus = {
        ...mockStatus,
        state: 'Stopped',
        replaygain_status: [-3.5, 0.9, true],
      };
      mockInvoke.mockImplementation(async (cmd: string) => {
        if (cmd === 'get_status') return settledStatus;
        if (cmd === 'get_bookmark') return null;
        if (cmd === 'get_track_bookmarks') return [];
        return null;
      });
      let commits = 0;
      let renders = 0;
      const { result } = renderHook(() => {
        renders++;
        const [st, setSt] = useState<PlaybackStatus>(settledStatus);
        const [rg, setRg] = useState<[number, number, boolean]>([-3.5, 0.9, true]);
        useEffect(() => {
          commits++;
        });
        usePlaybackController({
          status: st,
          setStatus: setSt,
          setFilePath: setFilePath as any,
          activeTrackId: 10,
          setActiveTrackId: setActiveTrackId as any,
          queue: mockQueue,
          refreshQueue: refreshQueue as any,
          seekFadeEnabled: true,
          updateTracks: updateTracks as any,
          albums: [],
          setReplaygainStatus: setRg,
          showMessage: showMessage as any,
          loc,
        });
        return { st, rg };
      });
      await act(async () => {});

      const settledCommits = commits;
      act(() => emitStatus({ ...settledStatus, replaygain_status: [-3.5, 0.9, true] }));
      act(() => emitStatus({ ...settledStatus, replaygain_status: [-3.5, 0.9, true] }));
      expect(commits).toBe(settledCommits);

      // Genuine transition commits once; subsequent identical events cause zero additional commits
      const nextStatus: PlaybackStatus = {
        ...settledStatus,
        replaygain_status: [-1.2, 0.85, false],
      };
      act(() => emitStatus(nextStatus));
      expect(commits).toBe(settledCommits + 1);
      const commitsAfterTransition = commits;
      act(() => emitStatus({ ...nextStatus, replaygain_status: [-1.2, 0.85, false] }));
      const rendersAfterFirstDuplicate = renders;
      act(() => emitStatus({ ...nextStatus, replaygain_status: [-1.2, 0.85, false] }));
      expect(result.current.rg).toEqual([-1.2, 0.85, false]);
      expect(commits).toBe(commitsAfterTransition);
      expect(renders).toBe(rendersAfterFirstDuplicate);
    });

    it('syncs stopped backend status consistently without stale startup pinning', async () => {
      const restoredTrack = {
        id: 'restored-1',
        uri: '/music/song.flac',
        track_id: 10,
        title: 'Song',
        artist: 'Artist',
        album: null,
        duration_ms: 200_000,
      };
      let renders = 0;
      renderHook(() => {
        renders++;
        const [st, setSt] = useState<PlaybackStatus>({
          ...mockStatus,
          state: 'Stopped',
          position_ms: 45_000,
          current_track: restoredTrack,
        });
        const [, setRg] = useState<[number, number, boolean]>([0, 0, false]);
        return usePlaybackController({
          status: st,
          setStatus: setSt,
          setFilePath: setFilePath as any,
          activeTrackId: 10,
          setActiveTrackId: setActiveTrackId as any,
          queue: mockQueue,
          refreshQueue: refreshQueue as any,
          seekFadeEnabled: true,
          updateTracks: updateTracks as any,
          albums: [],
          setReplaygainStatus: setRg,
          showMessage: showMessage as any,
          loc,
        });
      });
      await act(async () => {});

      const stoppedTick: PlaybackStatus = {
        ...mockStatus,
        state: 'Stopped',
        position_ms: 0,
        current_track: null,
      };

      act(() => emitStatus(stoppedTick));
      const rendersAfterFirst = renders;

      act(() => emitStatus({ ...stoppedTick }));
      expect(renders).toBe(rendersAfterFirst);
    });

    it.each([
      ['radio stream', 'https://stream.gensokyoradio.net/1/'],
      ['provider track', 'auralune-provider://youtube/track/abc123'],
    ])('resumes a stopped %s without calling load_file', async (_kind, uri) => {
      mockStatus = {
        ...mockStatus,
        state: 'Stopped',
        duration_ms: null,
        current_track: {
          id: 'stream-1',
          uri,
          track_id: null,
          title: 'Stream',
          artist: 'Artist',
          album: 'Album',
          duration_ms: 0,
        },
      };

      const { result } = setupHook({ activeTrackId: null });

      await act(async () => {
        await result.current.handlePlayPause();
      });

      expect(mockInvoke).toHaveBeenCalledWith('play_pause');
      expect(mockInvoke).not.toHaveBeenCalledWith('load_file', expect.anything());
      expect(mockInvoke).not.toHaveBeenCalledWith('seek', expect.anything());
    });
  });
});
