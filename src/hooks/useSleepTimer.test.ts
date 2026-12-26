import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useSleepTimer } from './useSleepTimer';
import type { PlaybackStatus } from '../types/playback';
import { DEFAULT_PLAYBACK_STATUS } from '../types/player';
import { getTranslations } from '../i18n';
import { invokeMock as mockInvoke } from '../test/ipcMock';
import { livePlayback } from '../state/livePlayback';
import { sleepCountdownStore } from '../state/volatileStores';
import { isVolumeOsdSilenced, resetVolumeOsdSilence } from '../state/volumeOsdSilence';


describe('useSleepTimer hook', () => {
  const loc = getTranslations('en');
  let statusRef: { current: PlaybackStatus };
  const showMessage = vi.fn() as ((msg: string) => void) & ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    resetVolumeOsdSilence();
    livePlayback.reset();

    statusRef = {
      current: {
        ...DEFAULT_PLAYBACK_STATUS,
        state: 'Playing',
        position_ms: 10000,
        duration_ms: 200000,
        volume: 0.8,
        tempo_ratio: 1.0,
        pitch_semitones: 0.0,
        rate_ratio: 1.0,
        current_track: {
          id: '1',
          track_id: 1,
          uri: 'file:///music/test.flac',
          title: 'Test Song',
          artist: 'Test Artist',
          album: 'Test Album',
          duration_ms: 200000,
        },
      },
    };

    mockInvoke.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sets timed sleep timer and formats duration notification', () => {
    const { result } = renderHook(() =>
      useSleepTimer({
        statusRef,
        showMessage,
        loc,
      })
    );

    act(() => {
      result.current.handleSetSleepTimer(5, true);
    });

    expect(result.current.sleepTimerTargetMode).toBe('time');
    expect(sleepCountdownStore.get()).toBe(300);
    expect(showMessage).toHaveBeenCalledWith(
      loc.notifications.sleepTimerSet.replace('{0}', '5')
    );
  });

  it('sets end_of_track sleep timer mode', () => {
    const { result } = renderHook(() =>
      useSleepTimer({
        statusRef,
        showMessage,
        loc,
      })
    );

    act(() => {
      result.current.handleSetSleepTimer('end_of_track', false);
    });

    expect(result.current.sleepTimerTargetMode).toBe('end_of_track');
    expect(sleepCountdownStore.get()).toBeNull();
    expect(result.current.sleepTimerFadeOut).toBe(false);
    expect(showMessage).toHaveBeenCalledWith(loc.notifications.sleepTimerEndOfTrack);
  });

  it('cancels active timer and notifies user', () => {
    const { result } = renderHook(() =>
      useSleepTimer({
        statusRef,
        showMessage,
        loc,
      })
    );

    act(() => {
      result.current.handleSetSleepTimer(10, true);
    });
    expect(sleepCountdownStore.get()).toBe(600);

    act(() => {
      result.current.handleCancelSleepTimer();
    });

    expect(sleepCountdownStore.get()).toBeNull();
    expect(result.current.sleepTimerTargetMode).toBeNull();
    expect(showMessage).toHaveBeenCalledWith(loc.notifications.sleepTimerCancelled);
  });

  it('executes countdown and applies volume fade-out before pausing at zero', async () => {
    const { result } = renderHook(() =>
      useSleepTimer({
        statusRef,
        showMessage,
        loc,
      })
    );

    act(() => {
      // Set to 32 seconds so fade starts in 2 seconds
      result.current.handleSetSleepTimer(32 / 60, true);
    });
    expect(sleepCountdownStore.get()).toBe(32);

    // Advance 2 seconds (now 30 seconds left)
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(sleepCountdownStore.get()).toBe(30);

    // Advance 10 more seconds (20 seconds left) -> volume fade should be called
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(sleepCountdownStore.get()).toBe(20);
    expect(mockInvoke).toHaveBeenCalledWith('set_volume', expect.objectContaining({
      volume: expect.any(Number),
    }));

    // Advance until countdown expires
    act(() => {
      vi.advanceTimersByTime(20000);
    });

    expect(mockInvoke).toHaveBeenCalledWith('pause');
    expect(sleepCountdownStore.get()).toBeNull();
    expect(result.current.sleepTimerTargetMode).toBeNull();
    expect(showMessage).toHaveBeenCalledWith(loc.notifications.sleepTimerPaused);
  });

  it('fade steps and the final restore are announced as silent so the volume OSD stays hidden', async () => {
    const { result } = renderHook(() =>
      useSleepTimer({ statusRef, showMessage, loc })
    );

    act(() => {
      result.current.handleSetSleepTimer(31 / 60, true);
    });
    // The fade starts once 30 s are left.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    act(() => {
      vi.advanceTimersByTime(14000);
    });
    // 16 s left: 0.8 * 16/30
    expect(mockInvoke).toHaveBeenLastCalledWith('set_volume', { volume: expect.closeTo(0.8 * 16 / 30, 5) });
    expect(isVolumeOsdSilenced(0.8 * 16 / 30)).toBe(true);
    // A user change to another gain is not silenced.
    expect(isVolumeOsdSilenced(0.7)).toBe(false);

    // Timer ends: pause, then the original volume comes back silently.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16000);
    });
    expect(mockInvoke).toHaveBeenCalledWith('set_volume', { volume: 0.8 });
    expect(isVolumeOsdSilenced(0.8)).toBe(true);
  });

  it('the volume comes back only after playback has paused', async () => {
    let finishPause: () => void = () => {};
    mockInvoke.mockImplementation((cmd: string) =>
      cmd === 'pause'
        ? new Promise<void>((resolve) => {
            finishPause = resolve;
          })
        : Promise.resolve(undefined)
    );
    const { result } = renderHook(() => useSleepTimer({ statusRef, showMessage, loc }));

    act(() => {
      result.current.handleSetSleepTimer(31 / 60, true);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31000);
    });
    // Still faded: nothing was sent after the pause.
    expect(mockInvoke).toHaveBeenLastCalledWith('pause');

    await act(async () => {
      finishPause();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockInvoke).toHaveBeenLastCalledWith('set_volume', { volume: 0.8 });
  });

  it('a tick that comes late does not make the timer run long', async () => {
    const { result } = renderHook(() => useSleepTimer({ statusRef, showMessage, loc }));

    act(() => {
      result.current.handleSetSleepTimer(1, false);
    });
    // A window in the background: the clock moves on, the timers do not.
    vi.setSystemTime(Date.now() + 58_500);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(sleepCountdownStore.get()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(mockInvoke).toHaveBeenCalledWith('pause');
    expect(result.current.sleepTimerTargetMode).toBeNull();
  });

  it('end of track asks the player to stop after this track', () => {
    const { result } = renderHook(() => useSleepTimer({ statusRef, showMessage, loc }));

    act(() => {
      result.current.handleSetSleepTimer('end_of_track', false);
    });

    expect(mockInvoke).toHaveBeenCalledWith('set_stop_after_current', { enabled: true });
    expect(mockInvoke).not.toHaveBeenCalledWith('pause');
  });

  it('end of track is over once the player has stopped there', async () => {
    const { result } = renderHook(() => useSleepTimer({ statusRef, showMessage, loc }));

    act(() => {
      result.current.handleSetSleepTimer('end_of_track', false);
    });
    statusRef.current = { ...statusRef.current, stop_after_current: true };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.sleepTimerTargetMode).toBe('end_of_track');

    // The player stops at the end of the track and switches the stop off again.
    statusRef.current = { ...statusRef.current, state: 'Stopped', stop_after_current: false };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(result.current.sleepTimerTargetMode).toBeNull();
    expect(showMessage).toHaveBeenCalledWith(loc.notifications.sleepTimerTrackEnded);
  });

  it('end of track waits for a status that is older than its request', async () => {
    const { result } = renderHook(() => useSleepTimer({ statusRef, showMessage, loc }));

    act(() => {
      result.current.handleSetSleepTimer('end_of_track', false);
    });
    // The status still shows the stop as off: it was sent before the request.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(result.current.sleepTimerTargetMode).toBe('end_of_track');
  });

  it('end of track ends quietly when the listener switches the stop off', async () => {
    const { result } = renderHook(() => useSleepTimer({ statusRef, showMessage, loc }));

    act(() => {
      result.current.handleSetSleepTimer('end_of_track', false);
    });
    statusRef.current = { ...statusRef.current, stop_after_current: true };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    statusRef.current = { ...statusRef.current, stop_after_current: false };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(result.current.sleepTimerTargetMode).toBeNull();
    expect(showMessage).not.toHaveBeenCalledWith(loc.notifications.sleepTimerTrackEnded);
  });

  it('cancelling end of track takes the stop back', () => {
    const { result } = renderHook(() => useSleepTimer({ statusRef, showMessage, loc }));

    act(() => {
      result.current.handleSetSleepTimer('end_of_track', false);
    });
    act(() => {
      result.current.handleCancelSleepTimer();
    });

    expect(mockInvoke).toHaveBeenLastCalledWith('set_stop_after_current', { enabled: false });
  });

  it('cancelling end of track leaves a stop the listener had set', () => {
    statusRef.current = { ...statusRef.current, stop_after_current: true };
    const { result } = renderHook(() => useSleepTimer({ statusRef, showMessage, loc }));

    act(() => {
      result.current.handleSetSleepTimer('end_of_track', false);
    });
    act(() => {
      result.current.handleCancelSleepTimer();
    });

    expect(mockInvoke).not.toHaveBeenCalledWith('set_stop_after_current', expect.anything());
  });

  it('a timed timer set over end of track takes the stop back', () => {
    const { result } = renderHook(() => useSleepTimer({ statusRef, showMessage, loc }));

    act(() => {
      result.current.handleSetSleepTimer('end_of_track', false);
    });
    act(() => {
      result.current.handleSetSleepTimer(5, false);
    });

    expect(mockInvoke).toHaveBeenLastCalledWith('set_stop_after_current', { enabled: false });
    expect(result.current.sleepTimerTargetMode).toBe('time');
  });

  it('a muted player stays muted through the fade and after it', () => {
    statusRef.current = { ...statusRef.current, volume: 0 };
    const { result } = renderHook(() =>
      useSleepTimer({ statusRef, showMessage, loc })
    );

    act(() => {
      result.current.handleSetSleepTimer(31 / 60, true);
    });
    act(() => {
      vi.advanceTimersByTime(31000);
    });

    const volumes = mockInvoke.mock.calls
      .filter(([cmd]) => cmd === 'set_volume')
      .map(([, args]) => (args as { volume: number }).volume);
    expect(mockInvoke).toHaveBeenCalledWith('pause');
    expect(volumes.length).toBeGreaterThan(1);
    expect(volumes.every((v) => v === 0)).toBe(true);
  });

  it('starting a new timer during the fade brings the original volume back first', () => {
    const { result } = renderHook(() =>
      useSleepTimer({ statusRef, showMessage, loc })
    );

    act(() => {
      result.current.handleSetSleepTimer(31 / 60, true);
    });
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    mockInvoke.mockClear();

    act(() => {
      result.current.handleSetSleepTimer(5, true);
    });
    expect(mockInvoke).toHaveBeenCalledWith('set_volume', { volume: 0.8 });
  });

  it('shows the original volume again as soon as a fade is cancelled', () => {
    const { result } = renderHook(() =>
      useSleepTimer({ statusRef, showMessage, loc })
    );

    act(() => {
      result.current.handleSetSleepTimer(31 / 60, true);
    });
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    // The engine reports the faded volume.
    livePlayback.publish({ volume: 0.5 });

    act(() => {
      result.current.handleCancelSleepTimer();
    });
    expect(livePlayback.getSnapshot().volume).toBe(0.8);
  });

  it('keeps counting down when the host re-renders with a new showMessage every 100 ms', () => {
    // Regression: during playback App renders ~10×/s, and `showMessage` was a new function
    // on every render. The 1 s interval was restarted before it could run.
    const { result, rerender } = renderHook(
      ({ notify }) =>
        useSleepTimer({
          statusRef,
          showMessage: notify,
          loc,
        }),
      { initialProps: { notify: vi.fn() as (msg: string) => void } }
    );

    act(() => {
      result.current.handleSetSleepTimer(3 / 60, false);
    });
    expect(sleepCountdownStore.get()).toBe(3);

    for (let i = 0; i < 25; i++) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
      rerender({ notify: vi.fn() as (msg: string) => void });
    }

    expect(sleepCountdownStore.get()).toBe(1);

    for (let i = 0; i < 10; i++) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
      rerender({ notify: vi.fn() as (msg: string) => void });
    }

    expect(sleepCountdownStore.get()).toBeNull();
    const pauseCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === 'pause');
    expect(pauseCalls).toHaveLength(1);
  });
});
