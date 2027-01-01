import { useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { LibraryComposition } from '../types/library';
import { useLoad } from './useLoad';

/** The library's file formats, counted by the backend each time `enabled` turns on. */
export function useLibraryComposition(enabled: boolean): LibraryComposition | null {
  const [composition, setComposition] = useState<LibraryComposition | null>(null);
  useLoad(
    enabled ? 'library' : null,
    () => invoke<LibraryComposition>('get_library_composition'),
    setComposition,
    logFailure('Failed to count the library formats'),
  );
  return composition;
}
