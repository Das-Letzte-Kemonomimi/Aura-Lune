import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import type { LibraryRefreshProgress, LibraryRefreshSummary, ReleaseCoverSummary } from '../types/library';
import { useTauriEvent } from './useTauriEvent';

export const LIBRARY_REFRESH_PROGRESS_EVENT = 'auralune://library-refresh-progress';

const IDLE: LibraryRefreshProgress = { running: false, phase: '', processed: 0, total: 0 };

export interface UseLibraryRefreshOptions {
  loadLibrary: () => Promise<void>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/**
 * "Refresh library": starts the backend refresh, follows its progress events (and picks up a
 * refresh that is already running when the view mounts), then reloads the library and keeps
 * the summary until it is dismissed.
 */
export function useLibraryRefresh({ loadLibrary, showMessage, loc }: UseLibraryRefreshOptions) {
  const [libraryRefresh, setLibraryRefresh] = useState<LibraryRefreshProgress>(IDLE);
  const [libraryRefreshSummary, setLibraryRefreshSummary] = useState<LibraryRefreshSummary | null>(null);
  const [releaseCoverSummary, setReleaseCoverSummary] = useState<ReleaseCoverSummary | null>(null);
  const startingRef = useRef(false);

  useTauriEvent<LibraryRefreshProgress>(LIBRARY_REFRESH_PROGRESS_EVENT, (progress) => {
    if (progress) setLibraryRefresh(progress);
  });

  useEffect(() => {
    let active = true;
    invoke<LibraryRefreshProgress>('get_library_refresh_progress')
      .then((progress) => {
        if (active && progress) setLibraryRefresh(progress);
      })
      .catch((e: unknown) => console.warn('Failed to read library refresh progress:', errorMessage(e)));
    return () => {
      active = false;
    };
  }, []);

  const startLibraryRefresh = useCallback(async () => {
    if (startingRef.current || libraryRefresh.running) return;
    startingRef.current = true;
    setLibraryRefreshSummary(null);
    setReleaseCoverSummary(null);
    setLibraryRefresh({ running: true, phase: 'preparing', processed: 0, total: 0 });
    try {
      const summary = await invoke<LibraryRefreshSummary>('refresh_library');
      setLibraryRefreshSummary(summary);
      await loadLibrary();
      showMessage(loc.library.refreshLibraryDone);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      setLibraryRefresh((prev) => ({ ...prev, running: false }));
      startingRef.current = false;
    }
  }, [libraryRefresh.running, loadLibrary, loc.common.errorPrefix, loc.library.refreshLibraryDone, showMessage]);

  /**
   * Quick check of the library folders: only new and changed files are read. The backend queues
   * it behind a running job, so it is never skipped. Errors are thrown for the caller to show.
   */
  const startLibraryCheck = useCallback(
    async ({ onlyIfChanged = false }: { onlyIfChanged?: boolean } = {}) => {
      setLibraryRefreshSummary(null);
      const summary = await invoke<LibraryRefreshSummary | undefined>('check_library_folders');
      if (!summary) return;
      const { tags_reread, relinked, missing_removed, duplicates_merged } = summary;
      const changed = tags_reread + relinked + missing_removed + duplicates_merged > 0;
      if (changed) await loadLibrary();
      if (changed || !onlyIfChanged) setLibraryRefreshSummary({ ...summary, quick: true });
    },
    [loadLibrary],
  );

  /**
   * Puts release covers into the YouTube downloads and keeps the summary until it is dismissed.
   * The backend's event reloads the library.
   */
  const updateDownloadCovers = useCallback(async () => {
    if (startingRef.current || libraryRefresh.running) return;
    startingRef.current = true;
    setLibraryRefreshSummary(null);
    setReleaseCoverSummary(null);
    setLibraryRefresh({ running: true, phase: 'release-covers', processed: 0, total: 0 });
    try {
      setReleaseCoverSummary(await invoke<ReleaseCoverSummary>('update_download_covers'));
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      setLibraryRefresh((prev) => ({ ...prev, running: false }));
      startingRef.current = false;
    }
  }, [libraryRefresh.running, loc.common.errorPrefix, showMessage]);

  const dismissReleaseCoverSummary = useCallback(() => setReleaseCoverSummary(null), []);
  const dismissLibraryRefreshSummary = useCallback(() => setLibraryRefreshSummary(null), []);

  const cancelLibraryJob = useCallback(async () => {
    try {
      await invoke<boolean>('cancel_library_job');
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, showMessage]);

  return {
    libraryRefresh,
    libraryRefreshSummary,
    releaseCoverSummary,
    dismissReleaseCoverSummary,
    startLibraryRefresh,
    startLibraryCheck,
    updateDownloadCovers,
    cancelLibraryJob,
    dismissLibraryRefreshSummary,
  };
}
