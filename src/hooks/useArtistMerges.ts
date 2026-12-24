import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import type { ArtistIndexEntry, MergedArtist } from '../types/library';
import { fmt } from '../utils/fmt';

/** Stand for many artists, so the backend refuses to merge them. */
const PLACEHOLDER_ARTISTS: ReadonlySet<string> = new Set(['Unknown Artist', 'Various Artists']);

export const isMergeableArtist = (name: string) => !PLACEHOLDER_ARTISTS.has(name);

export interface UseArtistMergesOptions {
  /** The merges are read again whenever the artists change. */
  artistIndex: ArtistIndexEntry[] | null;
  loadLibrary: () => Promise<void>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/** Artists merged by hand: the list, merging and separating. Both actions tell whether they worked. */
export function useArtistMerges({ artistIndex, loadLibrary, showMessage, loc }: UseArtistMergesOptions) {
  const [mergedArtists, setMergedArtists] = useState<MergedArtist[]>([]);
  const [isBusy, setIsBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      setMergedArtists((await invoke<MergedArtist[] | undefined>('list_merged_artists')) ?? []);
    } catch (e: unknown) {
      console.warn('Failed to load the merged artists:', errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [artistIndex, reload]);

  const run = async (change: () => Promise<unknown>, done: string): Promise<boolean> => {
    setIsBusy(true);
    try {
      await change();
      await Promise.all([reload(), loadLibrary()]);
      showMessage(done);
      return true;
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  return {
    mergedArtists,
    isBusy,
    merge: (name: string, into: string) =>
      run(() => invoke('merge_artists', { name, into }), fmt(loc.library.artistMerge.merged, name, into)),
    separate: (name: string) => run(() => invoke('unmerge_artist', { name }), fmt(loc.library.artistMerge.separated, name)),
  };
}
