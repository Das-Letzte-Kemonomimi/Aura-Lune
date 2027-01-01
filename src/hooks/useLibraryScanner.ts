import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '../api/ipc';
import type { ScanSummaryDto } from '../types/library';
import { fmt } from '../utils/fmt';
import { useAttempt, type Messenger } from './useAttempt';
import { useLibraryFolders } from './useLibraryFolders';
import { useLibraryRefresh } from './useLibraryRefresh';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';

export interface UseLibraryScannerOptions extends Messenger {
  loadLibrary: (options?: { skipAutoActivate?: boolean }) => Promise<void>;
  /** When the library was last loaded from here. */
  lastSelfReloadAtRef: React.RefObject<number>;
}

/** Changes that arrive this soon after a load share one more load. */
const SELF_RELOAD_QUIET_MS = 1500;

/** Brings files into the library: scans, the music folders and the refresh. */
export function useLibraryScanner({ loadLibrary, lastSelfReloadAtRef, showMessage, loc }: UseLibraryScannerOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const [isScanFolderOpen, setIsScanFolderOpen] = useState(false);
  const [scanFolder, setScanFolder] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [scanResult, setScanResult] = useState<ScanSummaryDto | null>(null);

  const lateReloadRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(lateReloadRef.current), []);
  useTauriEvent<number>('auralune://library-tags-refreshed', (updated) => {
    if (updated <= 0 || isScanning) return;
    const refreshedAt = Date.now();
    const wait = lastSelfReloadAtRef.current + SELF_RELOAD_QUIET_MS - refreshedAt;
    if (wait < 0) {
      void loadLibrary();
      return;
    }
    // The last load may have read the albums just before this change: load once more, later.
    clearTimeout(lateReloadRef.current);
    lateReloadRef.current = setTimeout(() => {
      if (lastSelfReloadAtRef.current <= refreshedAt) void loadLibrary();
    }, wait);
  });

  /** Scans, loads the library again and says what was found. `false` when that failed. */
  const scan = async (read: () => Promise<ScanSummaryDto>, skipAutoActivate: boolean, tell: (result: ScanSummaryDto) => void) => {
    setIsScanning(true);
    const isDone = await attempt(async () => {
      const summary = await read();
      setScanResult(summary);
      await loadLibrary({ skipAutoActivate });
      tell(summary);
    });
    setIsScanning(false);
    return isDone;
  };

  /** Adds files or folders to the library. `false` means nothing was scanned. */
  const handleScanPaths = useStableCallback(
    async (paths: string[], options?: { skipAutoActivate?: boolean }): Promise<boolean> => {
      if (paths.length === 0) return false;
      return scan(
        () => invoke<ScanSummaryDto>('scan_paths', { paths }),
        options?.skipAutoActivate ?? false,
        ({ new_or_updated_tracks: indexed, total_files_found: found, errors }) => {
          const template = errors > 0 ? loc.notifications.filesAddedSomeFailed : loc.notifications.filesAdded;
          showMessage(fmt(template, String(indexed), String(found), String(errors)), errors > 0 && indexed === 0);
        },
      );
    },
  );

  const handleScanLibrary = useStableCallback(async () => {
    await scan(
      () => invoke<ScanSummaryDto>('scan_library', { folderPath: scanFolder }),
      false,
      ({ new_or_updated_tracks: indexed, skipped_unchanged: skipped }) =>
        showMessage(fmt(loc.notifications.scanFinished, String(indexed), String(skipped))),
    );
  });

  const handlePickFolder = useStableCallback(async () => {
    await attempt(async () => {
      const selected = await invoke<string | null>('pick_folder');
      if (!selected) return;
      setScanFolder(selected);
      await handleScanPaths([selected]);
    });
  });

  const refresh = useLibraryRefresh({ loadLibrary, showMessage, loc });
  const folders = useLibraryFolders({ startLibraryCheck: refresh.startLibraryCheck, loadLibrary });

  return {
    ...refresh,
    ...folders,
    isScanFolderOpen,
    setIsScanFolderOpen,
    scanFolder,
    setScanFolder,
    isScanning,
    scanResult,
    handleScanLibrary,
    handleScanPaths,
    handlePickFolder,
  };
}
