import { useState, useEffect, useRef, useCallback } from 'react';
import { errorMessage } from '../../api/ipc';
import { isBackgroundMediaPath } from '../../utils/mediaUrl';
import { isWindowsPath, stripFileScheme } from '../../utils/exportPaths';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useTauriEvent } from '../useTauriEvent';
import type { UseAppBootstrapOptions } from '../useAppBootstrap';

/** Time window in which an identical drop from another event channel is ignored. */
const DUPLICATE_DROP_WINDOW_MS = 1000;

type Options = Pick<UseAppBootstrapOptions, 'handleDropPaths' | 'isWallpaperDropActive' | 'onDropWallpaperPath'>;

/** Files and folders dropped on the window: music to add, or a wallpaper while the theme screen asks for one. */
export function useFileDrop({ handleDropPaths, isWallpaperDropActive = false, onDropWallpaperPath }: Options) {
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isDraggingWallpaper, setIsDraggingWallpaper] = useState(false);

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

  useTauriEvent<{ paths?: string[] }>('tauri://drag-drop', (payload) => {
    setIsDraggingOver(false);
    setIsDraggingWallpaper(false);
    if (payload?.paths && payload.paths.length > 0) {
      dispatchDrop(payload.paths);
    }
  });

  useEffect(() => {
    let disposed = false;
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
            if (/^file:\/\//i.test(trimmed)) {
              const decoded = stripFileScheme(trimmed);
              if (decoded && !paths.includes(decoded)) {
                paths.push(decoded);
              }
            } else if (trimmed.startsWith('/') || isWindowsPath(trimmed)) {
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
      window.removeEventListener('dragstart', handleDragStart);
      window.removeEventListener('dragend', handleDragEnd);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragleave', handleWindowDragLeave);
      window.removeEventListener('drop', handleWindowDrop);
      window.removeEventListener('keydown', handleKeyDown);
      if (unlistenWebview) unlistenWebview();
      if (unlistenWindow) unlistenWindow();
    };
    // Register the drag & drop listeners exactly once (the handler is read from a ref).
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { isDraggingOver, setIsDraggingOver, isDraggingWallpaper };
}
