import { useState, useEffect } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { setSetting } from '../api/settings';
import { type Language } from '../i18n';
import { useTauriEvent } from './useTauriEvent';
import type { AlbumPlaybackBehavior } from '../types/playback';
import { primeSettingsData } from '../state/primeSettingsData';

import { loadInitialSettings } from './bootstrap/loadInitialSettings';
import { useFileDrop } from './bootstrap/useFileDrop';

export interface UseAppBootstrapOptions {
  refreshDevices: () => Promise<unknown> | unknown;
  loadLibrary: () => Promise<unknown> | unknown;
  loadThemes: () => Promise<unknown> | unknown;
  refreshQueue: () => Promise<unknown> | unknown;
  setAppVersion: (ver: string) => void;
  setLanguage: (lang: Language) => void;
  setCloseToTray: (enabled: boolean) => void;
  setListeningHistoryEnabled: (enabled: boolean) => void;
  setDesktopNotificationsEnabled: (enabled: boolean) => void;
  setAutoFetchCoversBg?: (enabled: boolean) => void;
  setCrossfadeDuration: (ms: number) => void;
  setBassBoost: (val: number) => void;
  setStereoWidenerActive: (active: boolean) => void;
  setStereoWidenerAmount: (amt: number) => void;
  setLimiterEnabled: (enabled: boolean) => void;
  handleDropPaths: (paths: string[]) => Promise<void>;
  isWallpaperDropActive?: boolean;
  onDropWallpaperPath?: (path: string) => Promise<void> | void;
  stereoWidenerActive: boolean;
  stereoWidenerAmount: number;
  albumPlaybackMode?: AlbumPlaybackBehavior;
}

/** Maximum time the startup splash waits for IPC initializers before revealing the UI. */
export const BOOT_SAFETY_TIMEOUT_MS = 4500;

/** Fade-out duration for the startup splash overlay before unmounting. */
export const BOOT_EXIT_DURATION_MS = 280;

export type BootStage =
  | 'themes'
  | 'settings'
  | 'devices'
  | 'queue'
  | 'library'
  | 'ready';

export interface BootState {
  isReady: boolean;
  isExiting: boolean;
  progress: number;
  stage: BootStage;
}

const BOOT_STAGE_ORDER: Exclude<BootStage, 'ready'>[] = [
  'themes',
  'settings',
  'devices',
  'queue',
  'library',
];

/**
 * Asks the Rust host to map the main window to the Wayland compositor for the first time.
 * Uses a double requestAnimationFrame so WebKitGTK has committed at least one full-size
 * composited frame before GTK calls gtk_widget_show.  Never awaited — fire-and-forget.
 */
function scheduleWindowReveal(): () => void {
  let raf1 = 0;
  let raf2 = 0;
  let cancelled = false;
  raf1 = requestAnimationFrame(() => {
    if (cancelled) return;
    raf2 = requestAnimationFrame(() => {
      if (cancelled) return;
      invoke('reveal_main_window').catch((e: unknown) => {
        console.warn('reveal_main_window failed:', errorMessage(e));
      });
    });
  });
  return () => {
    cancelled = true;
    cancelAnimationFrame(raf1);
    cancelAnimationFrame(raf2);
  };
}

export function useAppBootstrap({
  refreshDevices,
  loadLibrary,
  loadThemes,
  refreshQueue,
  setAppVersion,
  setLanguage,
  setCloseToTray,
  setListeningHistoryEnabled,
  setDesktopNotificationsEnabled,
  setAutoFetchCoversBg,
  setCrossfadeDuration,
  setBassBoost,
  setStereoWidenerActive,
  setStereoWidenerAmount,
  setLimiterEnabled,
  handleDropPaths,
  isWallpaperDropActive = false,
  onDropWallpaperPath,
  stereoWidenerActive,
  stereoWidenerAmount,
  albumPlaybackMode,
}: UseAppBootstrapOptions) {
  const { isDraggingOver, setIsDraggingOver, isDraggingWallpaper } = useFileDrop({
    handleDropPaths,
    isWallpaperDropActive,
    onDropWallpaperPath,
  });
  const [bootState, setBootState] = useState<BootState>({
    isReady: false,
    isExiting: false,
    progress: 0,
    stage: 'themes',
  });

  useTauriEvent('queue_changed', () => {
    void refreshQueue();
  });

  // Initialise settings, services, the library, themes and the queue
  useEffect(() => {
    let disposed = false;
    let bootFinished = false;
    let exitTimer: ReturnType<typeof setTimeout> | null = null;
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;

    const beginBootExit = () => {
      if (disposed || bootFinished) return;
      bootFinished = true;
      console.info(`[perf] bootstrap completed in ${performance.now().toFixed(1)} ms`);
      if (safetyTimer !== null) {
        clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      setBootState({
        isReady: false,
        isExiting: true,
        progress: 100,
        stage: 'ready',
      });
      exitTimer = setTimeout(() => {
        if (!disposed) {
          setBootState({
            isReady: true,
            isExiting: true,
            progress: 100,
            stage: 'ready',
          });
        }
      }, BOOT_EXIT_DURATION_MS);
    };

    const completedStages = new Set<Exclude<BootStage, 'ready'>>();
    const markStageSettled = (stage: Exclude<BootStage, 'ready'>) => {
      if (disposed || bootFinished) return;
      completedStages.add(stage);
      const progress = Math.round((completedStages.size / BOOT_STAGE_ORDER.length) * 100);
      const nextStage = BOOT_STAGE_ORDER.find((candidate) => !completedStages.has(candidate)) ?? 'ready';
      setBootState((prev) =>
        prev.isExiting
          ? prev
          : {
              isReady: false,
              isExiting: false,
              progress,
              stage: nextStage,
            },
      );
    };

    const runStage = (stage: Exclude<BootStage, 'ready'>, task: () => unknown) => {
      let result: Promise<unknown>;
      try {
        result = Promise.resolve(task());
      } catch (err: unknown) {
        result = Promise.reject(err);
      }
      return result.finally(() => {
        markStageSettled(stage);
      });
    };

    safetyTimer = setTimeout(() => {
      console.warn('Startup bootstrap exceeded safety timeout; revealing UI.');
      beginBootExit();
    }, BOOT_SAFETY_TIMEOUT_MS);

    // Ask the Rust host to show the main window once WebKitGTK has committed a full frame.
    // Double rAF ensures layout and style are flushed before gtk_widget_show maps the surface.
    const cancelWindowReveal = scheduleWindowReveal();

    // DSP presets and playlists are loaded by their own hooks (useDspManager / usePlaylistManager).
    void Promise.allSettled([
      runStage('themes', loadThemes),
      runStage('settings', () =>
        loadInitialSettings(
          {
            setLanguage,
            setCloseToTray,
            setListeningHistoryEnabled,
            setDesktopNotificationsEnabled,
            setAutoFetchCoversBg,
            setCrossfadeDuration,
            setBassBoost,
            setStereoWidenerActive,
            setStereoWidenerAmount,
            setLimiterEnabled,
            stereoWidenerActive,
            stereoWidenerAmount,
          },
          () => disposed,
        ),
      ),
      runStage('devices', refreshDevices),
      runStage('queue', refreshQueue),
      runStage('library', loadLibrary),
    ]).then(() => {
      beginBootExit();
      // Not a boot stage: the window never waits for it.
      if (!disposed) void primeSettingsData();
    });

    invoke<string>('get_app_version')
      .then((ver) => {
        if (!disposed && ver) setAppVersion(ver);
      })
      .catch((e: unknown) => console.warn('Failed to fetch app version:', errorMessage(e)));

    if (albumPlaybackMode) {
      setSetting('album_playback_mode', albumPlaybackMode).catch((e: unknown) =>
        console.warn('Failed to sync album_playback_mode:', errorMessage(e))
      );
    }

    return () => {
      disposed = true;
      cancelWindowReveal();
      if (safetyTimer !== null) clearTimeout(safetyTimer);
      if (exitTimer !== null) clearTimeout(exitTimer);
    };
    // Initialise services exactly once.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    isDraggingOver,
    setIsDraggingOver,
    isDraggingWallpaper,
    bootState,
  };
}
