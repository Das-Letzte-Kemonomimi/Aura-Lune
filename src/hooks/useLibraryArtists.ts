import { useEffect, useState } from 'react';
import { invoke } from '../api/ipc';
import type { ArtistSummary } from '../types/library';
import { useStableCallback } from './useStableCallback';

export interface UseLibraryArtistsOptions {
  enabled: boolean;
  /** The artists are read again whenever it changes: scans and tag edits regroup them. */
  libraryVersion: number;
  onError: (e: unknown) => void;
}

/** Every artist of the library with totals, `null` until they are first read. Kept while disabled. */
export function useLibraryArtists({ enabled, libraryVersion, onError }: UseLibraryArtistsOptions): ArtistSummary[] | null {
  const [artists, setArtists] = useState<ArtistSummary[] | null>(null);
  const reportError = useStableCallback(onError);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    invoke<ArtistSummary[] | undefined>('list_library_artists')
      .then((list) => {
        if (active) setArtists(list ?? []);
      })
      .catch((e: unknown) => {
        if (!active) return;
        setArtists((prev) => prev ?? []);
        reportError(e);
      });
    return () => {
      active = false;
    };
  }, [enabled, libraryVersion, reportError]);

  return artists;
}
