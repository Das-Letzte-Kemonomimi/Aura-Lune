import { useEffect, useRef, useState } from 'react';
import { getCurrentWebview, type DragDropEvent } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { errorMessage } from '../../api/ipc';
import { isBackgroundMediaPath } from '../../utils/mediaUrl';
import { isWindowsPath, stripFileScheme } from '../../utils/exportPaths';
import { useStableCallback } from '../useStableCallback';
import { useTauriEvent } from '../useTauriEvent';

/** Time window in which an identical drop from another event channel is ignored. */
const DUPLICATE_DROP_WINDOW_MS = 1000;

/** The local path a line of a dropped URI list names, or `''` for a comment or a web link. */
function localPathOf(line: string): string {
  if (/^file:\/\//i.test(line)) return stripFileScheme(line);
  return line.startsWith('/') || isWindowsPath(line) ? line : '';
}

function droppedPaths(data: DataTransfer): string[] {
  // WebKitGTK adds the absolute `path` of a dropped file; standard `File` objects have none.
  const files = Array.from(data.files, (file: File & { path?: string }) => file.path ?? '');
  const links = data.getData('text/uri-list').split(/[\r\n]+/).map((line) => localPathOf(line.trim()));
  return [...new Set([...files, ...links])].filter(Boolean);
}

export interface UseFileDropOptions {
  handleDropPaths: (paths: string[]) => Promise<void>;
  /** Whether the theme screen is open and asks for a wallpaper. */
  isWallpaperDropActive: boolean;
  onDropWallpaperPath: (path: string) => Promise<void>;
}

/** Files and folders dropped on the window: music to add, or a wallpaper while the theme screen asks for one. */
export function useFileDrop({ handleDropPaths, isWallpaperDropActive, onDropWallpaperPath }: UseFileDropOptions) {
  const [isDragging, setIsDragging] = useState(false);
  /** True while something inside the app is dragged, e.g. a queue row. */
  const isInternalDragRef = useRef(false);

  // The same drop can arrive through several channels (webview event, window event, raw
  // `tauri://drag-drop` and HTML5 `drop`, depending on the platform/WebKitGTK). An identical
  // set of paths within a short time window is handled only once.
  const lastDropRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const handleDrop = useStableCallback((paths: string[]) => {
    setIsDragging(false);
    if (paths.length === 0) return;
    const key = paths.toSorted().join('\n');
    const now = Date.now();
    if (key === lastDropRef.current.key && now - lastDropRef.current.at < DUPLICATE_DROP_WINDOW_MS) return;
    lastDropRef.current = { key, at: now };

    const wallpaperPath = isWallpaperDropActive && paths.find(isBackgroundMediaPath);
    if (wallpaperPath) void onDropWallpaperPath(wallpaperPath);
    else void handleDropPaths(paths);
  });

  const showDrag = useStableCallback(() => {
    if (!isInternalDragRef.current) setIsDragging(true);
  });

  const followNativeDrag = useStableCallback((event: DragDropEvent) => {
    if (event.type === 'drop') handleDrop(event.paths);
    else if (event.type === 'leave') setIsDragging(false);
    else showDrag();
  });

  useTauriEvent<{ paths: string[] }>('tauri://drag-drop', (payload) => handleDrop(payload.paths));

  useEffect(() => {
    const listeners = new AbortController();
    const { signal } = listeners;
    const setInternalDrag = (isInternal: boolean) => () => {
      isInternalDragRef.current = isInternal;
      if (!isInternal) setIsDragging(false);
    };
    window.addEventListener('dragstart', setInternalDrag(true), { signal });
    window.addEventListener('dragend', setInternalDrag(false), { signal });
    window.addEventListener(
      'dragover',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer?.types.includes('Files')) showDrag();
      },
      { signal },
    );
    window.addEventListener('dragleave', (e) => e.relatedTarget === null && setIsDragging(false), { signal });
    window.addEventListener(
      'drop',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        isInternalDragRef.current = false;
        handleDrop(e.dataTransfer ? droppedPaths(e.dataTransfer) : []);
      },
      { signal },
    );
    window.addEventListener('keydown', (e) => e.key === 'Escape' && setIsDragging(false), { signal });

    const followSource = async (getSource: typeof getCurrentWebview | typeof getCurrentWindow) => {
      try {
        const unlisten = await getSource().onDragDropEvent((event) => {
          if (!signal.aborted) followNativeDrag(event.payload);
        });
        // Cleanup can happen before the registration resolves.
        if (signal.aborted) unlisten();
        else signal.addEventListener('abort', unlisten);
      } catch (err: unknown) {
        console.warn('Native file drops are unavailable:', errorMessage(err));
      }
    };
    void followSource(getCurrentWebview);
    void followSource(getCurrentWindow);

    return () => listeners.abort();
  }, [handleDrop, showDrag, followNativeDrag]);

  return {
    isDraggingOver: isDragging && !isWallpaperDropActive,
    setIsDraggingOver: setIsDragging,
    isDraggingWallpaper: isDragging && isWallpaperDropActive,
  };
}
