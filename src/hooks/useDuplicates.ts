import { useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type {
  DuplicateFile,
  DuplicateGroup,
  DuplicateMergeSummary,
  LibraryRefreshProgress,
  SongMerge,
} from '../types/library';
import { LIBRARY_REFRESH_PROGRESS_EVENT } from './useLibraryRefresh';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';

/** What a merge did, until the listener dismisses it. */
export interface DuplicateMergeResult {
  /** Files that are no longer listed in the library. They are still on the disk. */
  mergedPaths: string[];
  skipped: number;
  cancelled: boolean;
}

const PREPARING: LibraryRefreshProgress = { running: true, phase: 'preparing', processed: 0, total: 0 };

/**
 * The songs that are in the library more than once, and merging them. A merge is one job of the
 * backend, which reloads the library once at its end. It goes on when the dialog is closed.
 */
export function useDuplicates() {
  /** `null` until the first search is done. */
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null);
  const [isSearching, setIsSearching] = useState(true);
  const [searchError, setSearchError] = useState<string | null>(null);
  /** `null` while nothing is being merged. */
  const [progress, setProgress] = useState<LibraryRefreshProgress | null>(null);
  const [isStopping, setIsStopping] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [result, setResult] = useState<DuplicateMergeResult | null>(null);

  useTauriEvent<LibraryRefreshProgress>(LIBRARY_REFRESH_PROGRESS_EVENT, (next) =>
    setProgress((prev) => (prev && next.running ? next : prev)),
  );

  const search = useStableCallback(async () => {
    setIsSearching(true);
    try {
      setGroups(await invoke<DuplicateGroup[]>('find_duplicate_tracks'));
      setSearchError(null);
    } catch (e: unknown) {
      setSearchError(errorMessage(e));
    } finally {
      setIsSearching(false);
    }
  });

  useEffect(() => {
    void search();
  }, [search]);

  const merge = useStableCallback(async (songs: SongMerge[], extras: DuplicateFile[]) => {
    if (progress) return;
    setProgress(PREPARING);
    setMergeError(null);
    setResult(null);
    try {
      const summary = await invoke<DuplicateMergeSummary>('merge_duplicate_tracks', { songs });
      const merged = new Set(summary.merged);
      setResult({
        mergedPaths: extras.filter(({ id }) => merged.has(id)).map(({ path }) => path),
        skipped: summary.skipped.length,
        cancelled: summary.cancelled,
      });
    } catch (e: unknown) {
      setMergeError(errorMessage(e));
    }
    // Also after a failure: some songs may have been merged before it.
    await search();
    setIsStopping(false);
    setProgress(null);
  });

  const stop = useStableCallback(async () => {
    setIsStopping(true);
    try {
      await invoke<boolean>('cancel_library_job');
    } catch (e: unknown) {
      setIsStopping(false);
      setMergeError(errorMessage(e));
    }
  });

  const dismissResult = useStableCallback(() => setResult(null));

  return { groups, isSearching, searchError, search, progress, isStopping, mergeError, result, merge, stop, dismissResult };
}
