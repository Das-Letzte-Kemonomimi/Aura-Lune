import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import {
  BOOT_EXIT_DURATION_MS,
  BOOT_SAFETY_TIMEOUT_MS,
  useAppBootstrap,
  type UseAppBootstrapOptions,
} from './useAppBootstrap';
import { invokeMock } from '../test/ipcMock';


type DragDropHandler = (event: { payload: { type: string; paths?: string[] } }) => void;
type EventHandler = (event: { payload: { paths?: string[] } }) => void;

const dragHandlers = vi.hoisted(() => ({
  webview: null as DragDropHandler | null,
  window: null as DragDropHandler | null,
  events: new Map<string, EventHandler>(),
}));

vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: vi.fn((handler: DragDropHandler) => {
      dragHandlers.webview = handler;
      return Promise.resolve(vi.fn());
    }),
  }),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onDragDropEvent: vi.fn((handler: DragDropHandler) => {
      dragHandlers.window = handler;
      return Promise.resolve(vi.fn());
    }),
  }),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, handler: EventHandler) => {
    dragHandlers.events.set(name, handler);
    return Promise.resolve(vi.fn());
  }),
}));

function makeOptions(overrides: Partial<UseAppBootstrapOptions> = {}): UseAppBootstrapOptions {
  return {
    refreshDevices: vi.fn(),
    loadLibrary: vi.fn(),
    loadThemes: vi.fn(),
    refreshQueue: vi.fn(),
    setAppVersion: vi.fn(),
    setLanguage: vi.fn(),
    setCloseToTray: vi.fn(),
    setListeningHistoryEnabled: vi.fn(),
    setDesktopNotificationsEnabled: vi.fn(),
    setCrossfadeDuration: vi.fn(),
    setBassBoost: vi.fn(),
    setStereoWidenerActive: vi.fn(),
    setStereoWidenerAmount: vi.fn(),
    setLimiterEnabled: vi.fn(),
    handleDropPaths: vi.fn().mockResolvedValue(undefined),
    stereoWidenerActive: false,
    stereoWidenerAmount: 0.15,
    ...overrides,
  };
}

describe('useAppBootstrap', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    dragHandlers.webview = null;
    dragHandlers.window = null;
    dragHandlers.events.clear();
  });

  // Unmounting cancels the boot exit timer, which would otherwise fire after jsdom is gone.
  afterEach(cleanup);

  describe('listening history setting', () => {
    const LEGACY_KEY = 'auralune_recap_opt_in';
    afterEach(() => localStorage.removeItem(LEGACY_KEY));

    it('carries an old browser-side Recap opt-out over to the backend setting', async () => {
      localStorage.setItem(LEGACY_KEY, 'false');
      const options = makeOptions();
      renderHook(() => useAppBootstrap(options));

      await vi.waitFor(() => expect(options.setListeningHistoryEnabled).toHaveBeenCalledWith(false));
      expect(invokeMock).toHaveBeenCalledWith('set_app_setting', {
        key: 'listening_history_enabled',
        value: 'false',
      });
    });

    it('prefers the backend setting once it exists', async () => {
      localStorage.setItem(LEGACY_KEY, 'false');
      invokeMock.mockImplementation((command: string, args?: { key?: string }) =>
        Promise.resolve(command === 'get_app_setting' && args?.key === 'listening_history_enabled' ? 'true' : null),
      );
      const options = makeOptions();
      renderHook(() => useAppBootstrap(options));

      await vi.waitFor(() => expect(options.setListeningHistoryEnabled).toHaveBeenCalledWith(true));
      expect(options.setListeningHistoryEnabled).not.toHaveBeenCalledWith(false);
    });

    it('leaves recording on when nothing was ever switched off', async () => {
      const options = makeOptions();
      renderHook(() => useAppBootstrap(options));

      await vi.waitFor(() => expect(invokeMock).toHaveBeenCalledWith('get_app_setting', { key: 'listening_history_enabled' }));
      expect(options.setListeningHistoryEnabled).not.toHaveBeenCalled();
    });
  });

  describe('desktop notifications setting', () => {
    const LEGACY_KEYS = ['auralune_desktop_notifications', 'auralune_notifications_enabled'] as const;
    afterEach(() => {
      for (const key of LEGACY_KEYS) localStorage.removeItem(key);
    });

    it.each(LEGACY_KEYS)(
      'carries an old browser-side %s opt-out over to the backend setting',
      async (legacyKey) => {
        localStorage.setItem(legacyKey, 'false');
        const options = makeOptions();
        renderHook(() => useAppBootstrap(options));

        await vi.waitFor(() =>
          expect(options.setDesktopNotificationsEnabled).toHaveBeenCalledWith(false),
        );
        expect(invokeMock).toHaveBeenCalledWith('set_app_setting', {
          key: 'desktop_notifications_enabled',
          value: 'false',
        });
      },
    );

    it('prefers the backend setting once it exists', async () => {
      localStorage.setItem('auralune_desktop_notifications', 'false');
      invokeMock.mockImplementation((command: string, args?: { key?: string }) =>
        Promise.resolve(
          command === 'get_app_setting' && args?.key === 'desktop_notifications_enabled'
            ? 'true'
            : null,
        ),
      );
      const options = makeOptions();
      renderHook(() => useAppBootstrap(options));

      await vi.waitFor(() =>
        expect(options.setDesktopNotificationsEnabled).toHaveBeenCalledWith(true),
      );
      expect(options.setDesktopNotificationsEnabled).not.toHaveBeenCalledWith(false);
    });

    it('leaves desktop notifications on when nothing was ever switched off', async () => {
      const options = makeOptions();
      renderHook(() => useAppBootstrap(options));

      await vi.waitFor(() =>
        expect(invokeMock).toHaveBeenCalledWith('get_app_setting', {
          key: 'desktop_notifications_enabled',
        }),
      );
      expect(options.setDesktopNotificationsEnabled).not.toHaveBeenCalled();
    });
  });

  it('calls reveal_main_window via double requestAnimationFrame on mount', async () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    const rafSpy = vi
      .spyOn(globalThis, 'requestAnimationFrame')
      .mockImplementation((cb: FrameRequestCallback) => {
        rafCallbacks.push(cb);
        return rafCallbacks.length;
      });

    renderHook(() => useAppBootstrap(makeOptions()));

    // First rAF fires → enqueues second rAF
    expect(rafCallbacks.length).toBeGreaterThanOrEqual(1);
    act(() => rafCallbacks[0]!(0));
    expect(rafCallbacks.length).toBeGreaterThanOrEqual(2);
    // Second rAF fires → invoke('reveal_main_window')
    act(() => rafCallbacks[1]!(0));

    await act(async () => { await Promise.resolve(); });
    expect(invokeMock).toHaveBeenCalledWith('reveal_main_window');

    rafSpy.mockRestore();
  });

  it('handles one physical drop only once even when every channel reports it', async () => {
    const handleDropPaths = vi.fn().mockResolvedValue(undefined);
    renderHook(() => useAppBootstrap(makeOptions({ handleDropPaths })));
    await act(async () => {});

    const paths = ['/music/a.flac', '/music/b.flac'];
    act(() => {
      dragHandlers.webview?.({ payload: { type: 'drop', paths } });
      dragHandlers.window?.({ payload: { type: 'drop', paths } });
      dragHandlers.events.get('tauri://drag-drop')?.({ payload: { paths: [...paths].reverse() } });
    });

    expect(handleDropPaths).toHaveBeenCalledTimes(1);
    expect(handleDropPaths).toHaveBeenCalledWith(paths);
  });

  it('accepts a different drop right after the previous one', async () => {
    const handleDropPaths = vi.fn().mockResolvedValue(undefined);
    renderHook(() => useAppBootstrap(makeOptions({ handleDropPaths })));
    await act(async () => {});

    act(() => {
      dragHandlers.webview?.({ payload: { type: 'drop', paths: ['/music/a.flac'] } });
      dragHandlers.webview?.({ payload: { type: 'drop', paths: ['/music/c.flac'] } });
    });

    expect(handleDropPaths).toHaveBeenCalledTimes(2);
  });

  it('uses the latest handleDropPaths after a re-render', async () => {
    const first = vi.fn().mockResolvedValue(undefined);
    const second = vi.fn().mockResolvedValue(undefined);
    const { rerender } = renderHook(({ handler }) => useAppBootstrap(makeOptions({ handleDropPaths: handler })), {
      initialProps: { handler: first },
    });
    await act(async () => {});
    rerender({ handler: second });

    act(() => {
      dragHandlers.webview?.({ payload: { type: 'drop', paths: ['/music/x.flac'] } });
    });

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(['/music/x.flac']);
  });

  it('routes dropped image/video paths to wallpaper handler without showing audio overlay when appearance background drop is active', async () => {
    const handleDropPaths = vi.fn().mockResolvedValue(undefined);
    const onDropWallpaperPath = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useAppBootstrap(
        makeOptions({
          handleDropPaths,
          isWallpaperDropActive: true,
          onDropWallpaperPath,
        }),
      ),
    );
    await act(async () => {});

    act(() => {
      dragHandlers.webview?.({ payload: { type: 'enter' } });
    });
    expect(result.current.isDraggingOver).toBe(false);
    expect(result.current.isDraggingWallpaper).toBe(true);

    act(() => {
      dragHandlers.webview?.({ payload: { type: 'drop', paths: ['/home/user/wall.png'] } });
    });
    expect(result.current.isDraggingWallpaper).toBe(false);
    expect(onDropWallpaperPath).toHaveBeenCalledWith('/home/user/wall.png');
    expect(handleDropPaths).not.toHaveBeenCalled();
  });

  describe('bootState', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('reaches 100%, begins exit, and marks ready after all startup tasks settle', async () => {
      vi.useFakeTimers();

      let resolveLibrary!: () => void;
      const loadLibrary = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveLibrary = resolve;
          }),
      );

      const { result } = renderHook(() => useAppBootstrap(makeOptions({ loadLibrary })));

      await act(async () => {
        await Promise.resolve();
      });

      expect(result.current.bootState.isReady).toBe(false);
      expect(result.current.bootState.isExiting).toBe(false);
      expect(result.current.bootState.stage).toBe('library');
      expect(result.current.bootState.progress).toBe(80);

      await act(async () => {
        resolveLibrary();
        await Promise.resolve();
      });

      expect(result.current.bootState.progress).toBe(100);
      expect(result.current.bootState.stage).toBe('ready');
      expect(result.current.bootState.isExiting).toBe(true);
      expect(result.current.bootState.isReady).toBe(false);

      act(() => {
        vi.advanceTimersByTime(BOOT_EXIT_DURATION_MS);
      });

      expect(result.current.bootState.isReady).toBe(true);
    });

    it('still marks ready when a startup loader rejects', async () => {
      vi.useFakeTimers();

      const loadLibrary = vi.fn().mockRejectedValue(new Error('db busy'));
      const loadThemes = vi.fn().mockRejectedValue(new Error('theme fail'));
      const { result } = renderHook(() =>
        useAppBootstrap(makeOptions({ loadLibrary, loadThemes })),
      );

      await act(async () => {
        await Promise.resolve();
      });

      expect(result.current.bootState.isExiting).toBe(true);
      expect(result.current.bootState.progress).toBe(100);

      act(() => {
        vi.advanceTimersByTime(BOOT_EXIT_DURATION_MS);
      });

      expect(result.current.bootState.isReady).toBe(true);
    });

    it('reveals the UI via safety timeout if an initializer stalls', async () => {
      vi.useFakeTimers();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const stalledLibrary = vi.fn(() => new Promise<void>(() => {}));
      const { result } = renderHook(() =>
        useAppBootstrap(makeOptions({ loadLibrary: stalledLibrary })),
      );

      await act(async () => {
        await Promise.resolve();
      });

      expect(result.current.bootState.isReady).toBe(false);

      act(() => {
        vi.advanceTimersByTime(BOOT_SAFETY_TIMEOUT_MS);
      });

      expect(result.current.bootState.isExiting).toBe(true);
      expect(result.current.bootState.progress).toBe(100);

      act(() => {
        vi.advanceTimersByTime(BOOT_EXIT_DURATION_MS);
      });

      expect(result.current.bootState.isReady).toBe(true);
      warnSpy.mockRestore();
    });
  });
});
