import { useCallback, useEffect, useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { ArtistSummary, MergedArtist } from '../types/library';
import { fmt } from '../utils/fmt';
import { useAttempt, type Messenger } from './useAttempt';

/** Stand for many artists, so the backend refuses to merge them. */
const PLACEHOLDER_ARTISTS: ReadonlySet<string> = new Set(['Unknown Artist', 'Various Artists']);

export const isMergeableArtist = (name: string) => !PLACEHOLDER_ARTISTS.has(name);

export interface UseArtistMergesOptions extends Messenger {
  /** The merges are read again whenever the artists change. */
  artists: readonly ArtistSummary[] | null;
  loadLibrary: () => Promise<void>;
}

/** Artists merged by hand: the list, merging and separating. Both actions tell whether they worked. */
export function useArtistMerges({ artists, loadLibrary, showMessage, loc }: UseArtistMergesOptions) {
  const [mergedArtists, setMergedArtists] = useState<MergedArtist[]>([]);
  const [isBusy, setIsBusy] = useState(false);

  const attempt = useAttempt({ showMessage, loc });

  const reload = useCallback(
    () =>
      invoke<MergedArtist[]>('list_merged_artists').then(
        setMergedArtists,
        logFailure('Failed to load the merged artists'),
      ),
    [],
  );
  useEffect(() => void reload(), [artists, reload]);

  const run = async (change: () => Promise<unknown>, done: string): Promise<boolean> => {
    setIsBusy(true);
    const isDone = await attempt(async () => {
      await change();
      await Promise.all([reload(), loadLibrary()]);
      showMessage(done);
    });
    setIsBusy(false);
    return isDone;
  };

  return {
    mergedArtists,
    isBusy,
    merge: (name: string, into: string) =>
      run(() => invoke('merge_artists', { name, into }), fmt(loc.library.artistMerge.merged, name, into)),
    separate: (name: string) => run(() => invoke('unmerge_artist', { name }), fmt(loc.library.artistMerge.separated, name)),
  };
}
