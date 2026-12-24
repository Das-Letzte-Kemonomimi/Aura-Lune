import { useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { LibraryComposition } from '../types/library';

/** The library's file formats, counted by the backend each time `enabled` turns on. */
export function useLibraryComposition(enabled: boolean): LibraryComposition | null {
  const [composition, setComposition] = useState<LibraryComposition | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    invoke<LibraryComposition>('get_library_composition')
      .then((data) => {
        if (!cancelled) setComposition(data);
      })
      .catch((e: unknown) => console.warn('Failed to count the library formats:', errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return composition;
}
