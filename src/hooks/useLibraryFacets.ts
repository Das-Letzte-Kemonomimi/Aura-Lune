import { useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { FacetSelection, LibraryFacets } from '../types/library';
import { useLoad } from './useLoad';

/**
 * Track counts for the filter pane. The previous counts stay until the ones for a new selection
 * arrive; `null` before the first ones.
 */
export function useLibraryFacets(selection: FacetSelection, libraryVersion: number | undefined): LibraryFacets | null {
  const [facets, setFacets] = useState<LibraryFacets | null>(null);
  const { genre, artist, album, composer, format, decade } = selection;
  useLoad(
    JSON.stringify([genre, artist, album, composer, format, decade, libraryVersion]),
    () => invoke<LibraryFacets>('query_library_facets', { selection: { genre, artist, album, composer, format, decade } }),
    setFacets,
    logFailure('Failed to count the filter values'),
  );
  return facets;
}
