import { useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { FacetSelection, LibraryFacets } from '../types/library';

/**
 * Track counts for the filter pane. The previous counts stay until the ones for a new selection
 * arrive; `null` before the first ones.
 */
export function useLibraryFacets(selection: FacetSelection, libraryVersion: number | undefined): LibraryFacets | null {
  const [facets, setFacets] = useState<LibraryFacets | null>(null);
  const { genre, artist, album, composer, format, decade } = selection;

  useEffect(() => {
    let active = true;
    invoke<LibraryFacets | undefined>('query_library_facets', { selection: { genre, artist, album, composer, format, decade } })
      .then((counted) => {
        if (active && counted) setFacets(counted);
      })
      .catch((e: unknown) => console.warn('Failed to count the filter values:', errorMessage(e)));
    return () => {
      active = false;
    };
  }, [album, artist, composer, decade, format, genre, libraryVersion]);

  return facets;
}
