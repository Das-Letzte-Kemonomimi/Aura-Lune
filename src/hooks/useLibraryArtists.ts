import { useState } from 'react';
import { invoke } from '../api/ipc';
import type { ArtistSummary } from '../types/library';
import { useLoad } from './useLoad';

export interface UseLibraryArtistsOptions {
  enabled: boolean;
  /** The artists are read again whenever it changes: scans and tag edits regroup them. */
  libraryVersion: number;
  onError: (e: unknown) => void;
}

/** Every artist of the library with totals, `null` until they are first read. Kept while disabled. */
export function useLibraryArtists({ enabled, libraryVersion, onError }: UseLibraryArtistsOptions): ArtistSummary[] | null {
  const [artists, setArtists] = useState<ArtistSummary[] | null>(null);
  useLoad(
    enabled ? String(libraryVersion) : null,
    () => invoke<ArtistSummary[]>('list_library_artists'),
    setArtists,
    (e) => {
      setArtists((prev) => prev ?? []);
      onError(e);
    },
  );
  return artists;
}
