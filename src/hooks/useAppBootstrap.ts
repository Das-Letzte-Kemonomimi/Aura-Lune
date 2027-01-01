import { useState, useEffect } from 'react';
import { invoke, logFailure } from '../api/ipc';
import { primeSettingsData } from '../state/primeSettingsData';
import { useFileDrop, type UseFileDropOptions } from './bootstrap/useFileDrop';
import { useTauriEvent } from './useTauriEvent';

export interface UseAppBootstrapOptions extends UseFileDropOptions {
  refreshDevices: () => unknown;
  loadLibrary: () => unknown;
  loadThemes: () => unknown;
  refreshQueue: () => unknown;
  restoreLanguage: () => unknown;
}

/** Maximum time the startup splash waits for IPC initializers before revealing the UI. */
export const BOOT_SAFETY_TIMEOUT_MS = 4500;

/** How long the startup splash fades before it unmounts: `duration-slow`, its fade in `StartupSplash`. */
export const BOOT_EXIT_DURATION_MS = 300;

const BOOT_STAGES = ['themes', 'settings', 'devices', 'queue', 'library'] as const;

export type BootStage = (typeof BOOT_STAGES)[number] | 'ready';

export interface BootState {
  isReady: boolean;
  isExiting: boolean;
  progress: number;
  stage: BootStage;
}

/**
 * Asks the Rust host to map the main window to the Wayland compositor for the first time.
 * Uses a double requestAnimationFrame so WebKitGTK has committed at least one full-size
 * composited frame before GTK calls gtk_widget_show.  Never awaited — fire-and-forget.
 */
function scheduleWindowReveal(): () => void {
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      invoke('reveal_main_window').catch(logFailure('reveal_main_window failed'));
    });
  });
  return () => cancelAnimationFrame(frame);
}

export function useAppBootstrap({
  refreshDevices,
  loadLibrary,
  loadThemes,
  refreshQueue,
  restoreLanguage,
  ...fileDrop
}: UseAppBootstrapOptions) {
  const drag = useFileDrop(fileDrop);
  const [bootState, setBootState] = useState<BootState>({
    isReady: false,
    isExiting: false,
    progress: 0,
    stage: 'themes',
  });

  useTauriEvent('queue_changed', () => void refreshQueue());

  useEffect(() => {
    let isOver = false;
    let exitTimer: ReturnType<typeof setTimeout> | undefined;

    const beginBootExit = () => {
      if (isOver) return;
      isOver = true;
      console.info(`[perf] bootstrap completed in ${performance.now().toFixed(1)} ms`);
      clearTimeout(safetyTimer);
      const exiting: BootState = { isReady: false, isExiting: true, progress: 100, stage: 'ready' };
      setBootState(exiting);
      exitTimer = setTimeout(() => setBootState({ ...exiting, isReady: true }), BOOT_EXIT_DURATION_MS);
    };
    const safetyTimer = setTimeout(() => {
      console.warn('Startup bootstrap exceeded safety timeout; revealing UI.');
      beginBootExit();
    }, BOOT_SAFETY_TIMEOUT_MS);

    const settledStages = new Set<BootStage>();
    const runStage = async (stage: BootStage, task: () => unknown) => {
      try {
        await task();
      } finally {
        settledStages.add(stage);
        if (!isOver) {
          setBootState({
            isReady: false,
            isExiting: false,
            progress: Math.round((settledStages.size / BOOT_STAGES.length) * 100),
            stage: BOOT_STAGES.find((candidate) => !settledStages.has(candidate)) ?? 'ready',
          });
        }
      }
    };

    // Ask the Rust host to show the main window once WebKitGTK has committed a full frame.
    // Double rAF ensures layout and style are flushed before gtk_widget_show maps the surface.
    const cancelWindowReveal = scheduleWindowReveal();

    // Everything else (DSP, playlists, saved settings) is loaded by the hooks that own it.
    void Promise.allSettled([
      runStage('themes', loadThemes),
      runStage('settings', restoreLanguage),
      runStage('devices', refreshDevices),
      runStage('queue', refreshQueue),
      runStage('library', loadLibrary),
    ]).then(() => {
      beginBootExit();
      // Not a boot stage: the window never waits for it.
      void primeSettingsData();
    });

    return () => {
      isOver = true;
      cancelWindowReveal();
      clearTimeout(safetyTimer);
      clearTimeout(exitTimer);
    };
    // Starts the app exactly once.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { ...drag, bootState };
}
