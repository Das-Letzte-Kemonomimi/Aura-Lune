import React, { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { ScanSummaryDto } from '../types/library';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { useLibraryFolders } from './useLibraryFolders';
import { useLibraryRefresh } from './useLibraryRefresh';
import { useTauriEvent } from './useTauriEvent';

export interface UseLibraryScannerOptions {
  loadLibrary: (options?: { skipAutoActivate?: boolean }) => Promise<void>;
  /** When the library was last loaded from here. */
  lastSelfReloadAtRef: React.RefObject<number>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/** Changes that arrive this soon after a load share one more load. */
const SELF_RELOAD_QUIET_MS = 1500;

/** Brings files into the library: scans, the music folders and the refresh. */
export function useLibraryScanner({ loadLibrary, lastSelfReloadAtRef, showMessage, loc }: UseLibraryScannerOptions) {
  const [isScanFolderOpen, setIsScanFolderOpen] = useState(false);
  const [scanFolder, setScanFolder] = useState<string>('');
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanResult, setScanResult] = useState<ScanSummaryDto | null>(null);

  const isScanningRef = useRef(isScanning);
  useEffect(() => {
    isScanningRef.current = isScanning;
  }, [isScanning]);
  const lateReloadRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (lateReloadRef.current !== null) clearTimeout(lateReloadRef.current);
  }, []);
  useTauriEvent<number>('auralune://library-tags-refreshed', (updated) => {
    if (updated <= 0 || isScanningRef.current) return;
    const refreshedAt = Date.now();
    const wait = lastSelfReloadAtRef.current + SELF_RELOAD_QUIET_MS - refreshedAt;
    if (wait < 0) {
      void loadLibrary();
      return;
    }
    // The last load may have read the albums just before this change: load once more, later.
    if (lateReloadRef.current !== null) clearTimeout(lateReloadRef.current);
    lateReloadRef.current = setTimeout(() => {
      lateReloadRef.current = null;
      if (lastSelfReloadAtRef.current <= refreshedAt) void loadLibrary();
    }, wait);
  });

  /** Adds files or folders to the library. `false` means nothing was scanned. */
  const handleScanPaths = useCallback(async (
    paths: string[],
    options?: { skipAutoActivate?: boolean },
  ): Promise<boolean> => {
    if (!paths || paths.length === 0) return false;
    setIsScanning(true);
    try {
      const summary = await invoke<ScanSummaryDto>('scan_paths', { paths });
      setScanResult(summary);
      await loadLibrary({ skipAutoActivate: options?.skipAutoActivate });

      if (summary.errors > 0) {
        showMessage(
          `Added to the library: ${summary.new_or_updated_tracks} indexed (found: ${summary.total_files_found}, failed: ${summary.errors}).`,
          summary.new_or_updated_tracks === 0,
        );
      } else {
        showMessage(
          `Added to the library: ${summary.new_or_updated_tracks} indexed (found: ${summary.total_files_found}).`,
        );
      }
      return true;
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      return false;
    } finally {
      setIsScanning(false);
    }
  }, [loadLibrary, loc.common.errorPrefix, showMessage]);

  const handleScanLibrary = useCallback(async () => {
    setIsScanning(true);
    try {
      const summary = await invoke<ScanSummaryDto>('scan_library', { folderPath: scanFolder });
      setScanResult(summary);
      await loadLibrary();
      showMessage(
        fmt(loc.notifications.scanFinished, String(summary.new_or_updated_tracks), String(summary.skipped_unchanged))
      );
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      setIsScanning(false);
    }
  }, [loadLibrary, loc.common.errorPrefix, loc.notifications.scanFinished, scanFolder, showMessage]);

  const handlePickFolder = useCallback(async () => {
    try {
      const selected = await invoke<string | null>('pick_folder');
      if (selected) {
        setScanFolder(selected);
        await handleScanPaths([selected]);
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [handleScanPaths, loc.common.errorPrefix, showMessage]);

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
