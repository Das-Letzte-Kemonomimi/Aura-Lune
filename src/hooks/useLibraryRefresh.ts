import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { LibraryRefreshProgress, LibraryRefreshSummary, ReleaseCoverSummary } from '../types/library';
import { useAttempt, type Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';

export const LIBRARY_REFRESH_PROGRESS_EVENT = 'auralune://library-refresh-progress';

const IDLE: LibraryRefreshProgress = { running: false, phase: '', processed: 0, total: 0 };

export interface UseLibraryRefreshOptions extends Messenger {
  loadLibrary: () => Promise<void>;
}

/**
 * "Refresh library": starts the backend refresh, follows its progress events (and picks up a
 * refresh that is already running when the view mounts), then reloads the library and keeps
 * the summary until it is dismissed.
 */
export function useLibraryRefresh({ loadLibrary, showMessage, loc }: UseLibraryRefreshOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const [libraryRefresh, setLibraryRefresh] = useState(IDLE);
  const [libraryRefreshSummary, setLibraryRefreshSummary] = useState<LibraryRefreshSummary | null>(null);
  const [releaseCoverSummary, setReleaseCoverSummary] = useState<ReleaseCoverSummary | null>(null);
  const startingRef = useRef(false);

  useTauriEvent<LibraryRefreshProgress>(LIBRARY_REFRESH_PROGRESS_EVENT, setLibraryRefresh);
  useEffect(() => {
    invoke<LibraryRefreshProgress>('get_library_refresh_progress').then(
      setLibraryRefresh,
      logFailure('Failed to read library refresh progress'),
    );
  }, []);

  /** Runs one long job at a time, and shows it as running until it ends. */
  const runJob = async (phase: LibraryRefreshProgress['phase'], job: () => Promise<void>) => {
    if (startingRef.current || libraryRefresh.running) return;
    startingRef.current = true;
    setLibraryRefreshSummary(null);
    setReleaseCoverSummary(null);
    setLibraryRefresh({ ...IDLE, running: true, phase });
    await attempt(job);
    setLibraryRefresh((prev) => ({ ...prev, running: false }));
    startingRef.current = false;
  };

  const startLibraryRefresh = useStableCallback(() =>
    runJob('preparing', async () => {
      setLibraryRefreshSummary(await invoke<LibraryRefreshSummary>('refresh_library'));
      await loadLibrary();
      showMessage(loc.library.refreshLibraryDone);
    }),
  );

  /**
   * Puts release covers into the YouTube downloads and keeps the summary until it is dismissed.
   * The backend's event reloads the library.
   */
  const updateDownloadCovers = useStableCallback(() =>
    runJob('release-covers', async () =>
      setReleaseCoverSummary(await invoke<ReleaseCoverSummary>('update_download_covers')),
    ),
  );

  /**
   * Quick check of the library folders: only new and changed files are read. The backend queues
   * it behind a running job, so it is never skipped. Errors are thrown for the caller to show.
   */
  const startLibraryCheck = useStableCallback(async ({ onlyIfChanged = false }: { onlyIfChanged?: boolean } = {}) => {
    setLibraryRefreshSummary(null);
    const summary = await invoke<LibraryRefreshSummary>('check_library_folders');
    const { tags_reread, relinked, missing_removed, duplicates_merged } = summary;
    const changed = tags_reread + relinked + missing_removed + duplicates_merged > 0;
    if (changed) await loadLibrary();
    if (changed || !onlyIfChanged) setLibraryRefreshSummary({ ...summary, quick: true });
  });

  const dismissReleaseCoverSummary = useCallback(() => setReleaseCoverSummary(null), []);
  const dismissLibraryRefreshSummary = useCallback(() => setLibraryRefreshSummary(null), []);
  const cancelLibraryJob = useStableCallback(async () => {
    await attempt(() => invoke<boolean>('cancel_library_job'));
  });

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
