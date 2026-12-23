import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { getSetting, setSetting } from '../api/settings';
import type { LibraryFolder } from '../types/library';
import { isPathUnder } from '../utils/exportPaths';

export interface UseLibraryFoldersOptions {
  startLibraryCheck: (options?: { onlyIfChanged?: boolean }) => Promise<void>;
  loadLibrary: () => Promise<unknown>;
}

/**
 * The music folders of the library: list, add through the native folder dialog, remove and
 * check for changes. Also runs the optional check once when the app starts; watching for
 * changes afterwards is the backend's job, switched here. Errors are kept for the settings
 * window to show, because toasts sit behind it.
 */
export function useLibraryFolders({ startLibraryCheck, loadLibrary }: UseLibraryFoldersOptions) {
  const [libraryFolders, setLibraryFolders] = useState<LibraryFolder[]>([]);
  const [libraryFoldersBusy, setBusy] = useState(false);
  const [libraryFoldersError, setError] = useState<string | null>(null);
  /** The stored folder that already contains the one just picked. */
  const [libraryFolderCoveredBy, setCoveredBy] = useState<string | null>(null);
  const [checkLibraryOnStartup, setCheckOnStartup] = useState(true);
  const [watchLibraryFolders, setWatchFolders] = useState(true);
  const startupRef = useRef(false);

  const fetchFolders = useCallback(async () => {
    const folders = (await invoke<LibraryFolder[] | undefined>('list_library_folders')) ?? [];
    setLibraryFolders(folders);
    return folders;
  }, []);

  /** Runs one folder action: disables the controls and keeps its error. */
  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setCoveredBy(null);
    try {
      await action();
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const reloadLibraryFolders = useCallback(async () => {
    try {
      await fetchFolders();
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
  }, [fetchFolders]);

  const checkAndReload = useCallback(async () => {
    await startLibraryCheck();
    await fetchFolders();
  }, [fetchFolders, startLibraryCheck]);

  const handleAddLibraryFolder = useCallback(
    () =>
      run(async () => {
        const selected = await invoke<string | null>('pick_folder');
        if (!selected) return;
        const covering = libraryFolders.find((f) => isPathUnder(selected, f.path));
        setLibraryFolders(await invoke<LibraryFolder[]>('add_library_folder', { path: selected }));
        if (covering) setCoveredBy(covering.path);
        await checkAndReload();
      }),
    [checkAndReload, libraryFolders, run],
  );

  const handleRemoveLibraryFolder = useCallback(
    (path: string) =>
      run(async () => {
        await invoke('remove_library_folder', { path });
        await loadLibrary();
        await fetchFolders();
      }),
    [fetchFolders, loadLibrary, run],
  );

  const handleCheckLibraryFolders = useCallback(() => run(checkAndReload), [checkAndReload, run]);

  const handleToggleCheckLibraryOnStartup = useCallback((enabled: boolean) => {
    setCheckOnStartup(enabled);
    setSetting('library_check_on_startup', String(enabled)).catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  const handleToggleWatchLibraryFolders = useCallback((enabled: boolean) => {
    setWatchFolders(enabled);
    setSetting('library_watch_folders', String(enabled)).catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    if (startupRef.current) return;
    startupRef.current = true;
    const checkOnStartup = async () => {
      const [watchSetting, checkSetting, folders] = await Promise.all([
        getSetting('library_watch_folders'),
        getSetting('library_check_on_startup'),
        fetchFolders(),
      ]);
      const enabled = checkSetting !== 'false';
      setWatchFolders(watchSetting !== 'false');
      setCheckOnStartup(enabled);
      if (!enabled || folders.length === 0) return;
      await startLibraryCheck({ onlyIfChanged: true });
      await fetchFolders();
    };
    checkOnStartup().catch((e: unknown) => console.warn('Library startup check failed:', errorMessage(e)));
  }, [fetchFolders, startLibraryCheck]);

  return {
    libraryFolders,
    libraryFoldersBusy,
    libraryFoldersError,
    libraryFolderCoveredBy,
    checkLibraryOnStartup,
    watchLibraryFolders,
    reloadLibraryFolders,
    handleAddLibraryFolder,
    handleRemoveLibraryFolder,
    handleCheckLibraryFolders,
    handleToggleCheckLibraryOnStartup,
    handleToggleWatchLibraryFolders,
  };
}
