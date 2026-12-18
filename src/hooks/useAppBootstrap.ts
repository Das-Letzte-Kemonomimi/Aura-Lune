import { useState, useEffect, useRef, useCallback } from 'react';
import { parseCrossfadeSetting } from '../utils/crossfade';
import { errorMessage, invoke } from '../api/ipc';
import { getSetting, setSetting } from '../api/settings';
import { isBackgroundMediaPath } from '../utils/mediaUrl';
import { clampPreampDb, parseFiniteSetting } from '../utils/preamp';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isSupportedLanguage, loadLocale, type Language } from '../i18n';
import { useTauriEvent } from './useTauriEvent';
import type { AlbumPlaybackBehavior } from '../types/playback';
import { primeSettingsData } from '../state/primeSettingsData';

/** The browser-side "Recap" toggle of earlier versions; only an explicit `false` is an opt-out. */
const LEGACY_RECAP_OPT_IN_KEY = 'auralune_recap_opt_in';

function readLegacyRecapOptOut(): boolean {
  try {
    return localStorage.getItem(LEGACY_RECAP_OPT_IN_KEY) === 'false';
  } catch {
    return false;
  }
}

/** Browser-side notification toggles from earlier versions; carries over an explicit `false`. */
const LEGACY_DESKTOP_NOTIF_KEYS = [
  'auralune_desktop_notifications',
  'auralune_notifications_enabled',
] as const;

function readLegacyDesktopNotificationsOptOut(): boolean {
  try {
    for (const key of LEGACY_DESKTOP_NOTIF_KEYS) {
      const raw = localStorage.getItem(key);
      if (raw === 'false') return true;
      if (raw === 'true') return false;
    }
    return false;
  } catch {
    return false;
  }
}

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

/** Time window in which an identical drop from another event channel is ignored. */
const DUPLICATE_DROP_WINDOW_MS = 1000;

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
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isDraggingWallpaper, setIsDraggingWallpaper] = useState(false);
  const [bootState, setBootState] = useState<BootState>({
    isReady: false,
    isExiting: false,
    progress: 0,
    stage: 'themes',
  });

  // The latest drop handlers; listeners are registered once, on mount.
  const handleDropPathsRef = useRef(handleDropPaths);
  const isWallpaperDropActiveRef = useRef(isWallpaperDropActive);
  const onDropWallpaperPathRef = useRef(onDropWallpaperPath);
  useEffect(() => {
    handleDropPathsRef.current = handleDropPaths;
  }, [handleDropPaths]);
  useEffect(() => {
    isWallpaperDropActiveRef.current = isWallpaperDropActive;
    if (!isWallpaperDropActive) {
      setIsDraggingWallpaper(false);
    }
  }, [isWallpaperDropActive]);
  useEffect(() => {
    onDropWallpaperPathRef.current = onDropWallpaperPath;
  }, [onDropWallpaperPath]);

  // The same drop can arrive through several channels (webview event, window event, raw
  // `tauri://drag-drop` and HTML5 `drop`, depending on the platform/WebKitGTK). An identical
  // set of paths within a short time window is handled only once.
  const lastDropRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const dispatchDrop = useCallback((paths: string[]) => {
    if (!paths || paths.length === 0) return;
    const key = [...paths].sort().join('\n');
    const now = Date.now();
    if (key === lastDropRef.current.key && now - lastDropRef.current.at < DUPLICATE_DROP_WINDOW_MS) {
      return;
    }
    lastDropRef.current = { key, at: now };
    if (isWallpaperDropActiveRef.current && onDropWallpaperPathRef.current) {
      const wallpaperPath = paths.find((p) => isBackgroundMediaPath(p));
      if (wallpaperPath) {
        void onDropWallpaperPathRef.current(wallpaperPath);
        return;
      }
    }
    void handleDropPathsRef.current(paths);
  }, []);

  useTauriEvent('queue_changed', () => {
    void refreshQueue();
  });

  useTauriEvent<{ paths?: string[] }>('tauri://drag-drop', (payload) => {
    setIsDraggingOver(false);
    setIsDraggingWallpaper(false);
    if (payload?.paths && payload.paths.length > 0) {
      dispatchDrop(payload.paths);
    }
  });

  // Initialise settings, services, the library, themes and the queue, and register drag & drop events
  useEffect(() => {
    let disposed = false;
    let bootFinished = false;
    let exitTimer: ReturnType<typeof setTimeout> | null = null;
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;

    const loadInitialSettings = () =>
      Promise.allSettled([
        getSetting('app_language')
          .then(async (val) => {
            if (val && isSupportedLanguage(val)) {
              await loadLocale(val);
              if (!disposed) setLanguage(val);
            }
          })
          .catch((e: unknown) => console.warn('Failed to read app_language:', errorMessage(e))),

        getSetting('close_to_tray')
          .then((val) => {
            if (!disposed) setCloseToTray(val !== 'false');
          })
          .catch((e: unknown) => console.warn('Failed to read close_to_tray:', errorMessage(e))),

        getSetting('listening_history_enabled')
          .then((val) => {
            if (disposed) return;
            if (val !== null) {
              setListeningHistoryEnabled(val !== 'false');
              return;
            }
            // Never saved on the backend: carry over the old browser-side "Recap" opt-out, so
            // someone who switched recording off before the backend honoured it stays opted out.
            if (readLegacyRecapOptOut()) {
              setListeningHistoryEnabled(false);
              setSetting('listening_history_enabled', 'false').catch((e: unknown) =>
                console.warn('Failed to migrate listening_history_enabled:', errorMessage(e))
              );
            }
          })
          .catch((e: unknown) => console.warn('Failed to read listening_history_enabled:', errorMessage(e))),

        getSetting('desktop_notifications_enabled')
          .then((val) => {
            if (disposed) return;
            if (val !== null) {
              setDesktopNotificationsEnabled(val !== 'false');
              return;
            }
            if (readLegacyDesktopNotificationsOptOut()) {
              setDesktopNotificationsEnabled(false);
              setSetting('desktop_notifications_enabled', 'false').catch((e: unknown) =>
                console.warn('Failed to migrate desktop_notifications_enabled:', errorMessage(e))
              );
            }
          })
          .catch((e: unknown) => console.warn('Failed to read desktop_notifications_enabled:', errorMessage(e))),

        getSetting('auto_fetch_covers_bg')
          .then((val) => {
            if (!disposed && setAutoFetchCoversBg) setAutoFetchCoversBg(val !== 'false');
          })
          .catch((e: unknown) => console.warn('Failed to read auto_fetch_covers_bg:', errorMessage(e))),

        getSetting('crossfade_duration')
          .then((val) => {
            const ms = parseCrossfadeSetting(val);
            if (!disposed) setCrossfadeDuration(ms);
            invoke('set_crossfade_duration', { durationMs: ms }).catch((e: unknown) =>
              console.warn('Failed to apply crossfade_duration:', errorMessage(e))
            );
          })
          .catch((e: unknown) => console.warn('Failed to read crossfade_duration:', errorMessage(e))),

        getSetting('bass_boost')
          .then((val) => {
            if (!disposed && val) {
              const num = parseFloat(val);
              if (!isNaN(num)) {
                setBassBoost(num);
                invoke('set_bass_boost', { boostDb: num }).catch((e: unknown) =>
                  console.warn('Failed to apply bass_boost:', errorMessage(e))
                );
              }
            }
          })
          .catch((e: unknown) => console.warn('Failed to read bass_boost:', errorMessage(e))),

        Promise.all([
          getSetting('stereo_widener_active'),
          getSetting('stereo_widener_amount'),
        ])
          .then(([activeVal, amountVal]) => {
            const active = activeVal !== null ? activeVal === 'true' : stereoWidenerActive;
            const parsedAmt = amountVal ? parseFloat(amountVal) : NaN;
            const hasAmt = !Number.isNaN(parsedAmt);
            const amount = hasAmt ? parsedAmt : stereoWidenerAmount;
            if (!disposed) {
              setStereoWidenerActive(active);
              if (hasAmt) setStereoWidenerAmount(parsedAmt);
            }
            invoke('set_stereo_widener', { active, amount }).catch((e: unknown) =>
              console.warn('Failed to apply stereo_widener:', errorMessage(e))
            );
          })
          .catch((e: unknown) => console.warn('Failed to read stereo_widener settings:', errorMessage(e))),

        getSetting('limiter_enabled')
          .then((val) => {
            const enabled = val !== 'false';
            if (!disposed) setLimiterEnabled(enabled);
            invoke('set_limiter_enabled', { enabled }).catch((e: unknown) =>
              console.warn('Failed to apply limiter_enabled:', errorMessage(e))
            );
          })
          .catch((e: unknown) => console.warn('Failed to read limiter_enabled:', errorMessage(e))),

        // The always-on preamp (DSP Studio); its controls are restored by useDspManager.
        getSetting('preamp_db')
          .then((val) => {
            const preampDb = clampPreampDb(parseFiniteSetting(val, 0));
            if (preampDb !== 0) {
              invoke('set_preamp', { preampDb }).catch((e: unknown) =>
                console.warn('Failed to apply preamp_db:', errorMessage(e))
              );
            }
          })
          .catch((e: unknown) => console.warn('Failed to read preamp_db:', errorMessage(e))),
      ]);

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
    Promise.allSettled([
      runStage('themes', loadThemes),
      runStage('settings', loadInitialSettings),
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

    let isInternalDragging = false;
    const handleDragStart = () => {
      isInternalDragging = true;
    };
    const handleDragEnd = () => {
      isInternalDragging = false;
      setIsDraggingOver(false);
      setIsDraggingWallpaper(false);
    };

    const handleWindowDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (isInternalDragging) return;
      const types = e.dataTransfer?.types;
      if (types && (types.includes('Files') || Array.from(types).includes('Files'))) {
        if (isWallpaperDropActiveRef.current) {
          setIsDraggingOver(false);
          setIsDraggingWallpaper(true);
        } else {
          setIsDraggingOver(true);
        }
      }
    };

    const handleWindowDragLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) {
        setIsDraggingOver(false);
        setIsDraggingWallpaper(false);
      }
    };

    const handleWindowDrop = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      isInternalDragging = false;
      setIsDraggingOver(false);
      setIsDraggingWallpaper(false);

      const paths: string[] = [];
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        for (let i = 0; i < e.dataTransfer.files.length; i++) {
          // WebKitGTK adds the absolute `path` of a dropped file; standard `File` objects have none.
          const file = e.dataTransfer.files[i] as File & { path?: string };
          if (file.path) {
            paths.push(file.path);
          }
        }
      }

      const uriList = e.dataTransfer?.getData('text/uri-list');
      if (uriList) {
        const lines = uriList.split(/[\r\n]+/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed && !trimmed.startsWith('#')) {
            if (trimmed.startsWith('file://')) {
              try {
                const decoded = decodeURIComponent(new URL(trimmed).pathname);
                if (decoded && !paths.includes(decoded)) {
                  paths.push(decoded);
                }
              } catch {
                const plain = decodeURIComponent(trimmed.replace('file://', ''));
                if (plain && !paths.includes(plain)) {
                  paths.push(plain);
                }
              }
            } else if (trimmed.startsWith('/')) {
              if (!paths.includes(trimmed)) {
                paths.push(trimmed);
              }
            }
          }
        }
      }

      dispatchDrop(paths);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsDraggingOver(false);
        setIsDraggingWallpaper(false);
      }
    };

    window.addEventListener('dragstart', handleDragStart);
    window.addEventListener('dragend', handleDragEnd);
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragleave', handleWindowDragLeave);
    window.addEventListener('drop', handleWindowDrop);
    window.addEventListener('keydown', handleKeyDown);

    // Cleanup can happen before the registrations resolve; in that case we unregister right away.
    let unlistenWebview: (() => void) | null = null;
    let unlistenWindow: (() => void) | null = null;

    if (albumPlaybackMode) {
      setSetting('album_playback_mode', albumPlaybackMode).catch((e: unknown) =>
        console.warn('Failed to sync album_playback_mode:', errorMessage(e))
      );
    }

    try {
      getCurrentWebview()
        .onDragDropEvent((event) => {
          if (disposed) return;
          if (event.payload.type === 'enter' || event.payload.type === 'over') {
            if (!isInternalDragging) {
              if (isWallpaperDropActiveRef.current) {
                setIsDraggingOver(false);
                setIsDraggingWallpaper(true);
              } else {
                setIsDraggingOver(true);
              }
            }
          } else if (event.payload.type === 'drop') {
            setIsDraggingOver(false);
            setIsDraggingWallpaper(false);
            if (event.payload.paths && event.payload.paths.length > 0) {
              dispatchDrop(event.payload.paths);
            }
          } else if (event.payload.type === 'leave') {
            setIsDraggingOver(false);
            setIsDraggingWallpaper(false);
          }
        })
        .then((unlisten) => {
          if (disposed) unlisten();
          else unlistenWebview = unlisten;
        })
        .catch((err: unknown) => {
          console.warn('getCurrentWebview.onDragDropEvent unavailable:', errorMessage(err));
        });
    } catch (err: unknown) {
      console.warn('getCurrentWebview error:', errorMessage(err));
    }

    try {
      getCurrentWindow()
        .onDragDropEvent((event) => {
          if (disposed) return;
          if (event.payload.type === 'enter' || event.payload.type === 'over') {
            if (!isInternalDragging) {
              if (isWallpaperDropActiveRef.current) {
                setIsDraggingOver(false);
                setIsDraggingWallpaper(true);
              } else {
                setIsDraggingOver(true);
              }
            }
          } else if (event.payload.type === 'drop') {
            setIsDraggingOver(false);
            setIsDraggingWallpaper(false);
            if (event.payload.paths && event.payload.paths.length > 0) {
              dispatchDrop(event.payload.paths);
            }
          } else if (event.payload.type === 'leave') {
            setIsDraggingOver(false);
            setIsDraggingWallpaper(false);
          }
        })
        .then((unlisten) => {
          if (disposed) unlisten();
          else unlistenWindow = unlisten;
        })
        .catch((err: unknown) => {
          console.warn('getCurrentWindow.onDragDropEvent unavailable:', errorMessage(err));
        });
    } catch (err: unknown) {
      console.warn('getCurrentWindow error:', errorMessage(err));
    }

    return () => {
      disposed = true;
      cancelWindowReveal();
      if (safetyTimer !== null) clearTimeout(safetyTimer);
      if (exitTimer !== null) clearTimeout(exitTimer);
      window.removeEventListener('dragstart', handleDragStart);
      window.removeEventListener('dragend', handleDragEnd);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragleave', handleWindowDragLeave);
      window.removeEventListener('drop', handleWindowDrop);
      window.removeEventListener('keydown', handleKeyDown);
      if (unlistenWebview) unlistenWebview();
      if (unlistenWindow) unlistenWindow();
    };
    // Initialise services and register the drag & drop listeners exactly once (the handler is read from a ref).
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    isDraggingOver,
    setIsDraggingOver,
    isDraggingWallpaper,
    bootState,
  };
}
