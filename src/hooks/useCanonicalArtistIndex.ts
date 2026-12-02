import { useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { ArtistIndexEntry, TrackRecord } from '../types/library';

/**
 * Loads the canonical artist index (one entry per artist after credit unification) while the
 * Artists sub-view is open. It is re-read whenever the track list changes, because scans,
 * tag edits and "Refresh library" regroup artists before the library reloads. The last index
 * stays cached while the view is closed so artist counts stay stable across tabs.
 */
export function useCanonicalArtistIndex(tracks: TrackRecord[], enabled: boolean): ArtistIndexEntry[] | null {
  const [index, setIndex] = useState<ArtistIndexEntry[] | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    invoke<ArtistIndexEntry[]>('get_artist_index')
      .then((entries) => {
        if (active && Array.isArray(entries)) setIndex(entries);
      })
      .catch((e: unknown) => console.warn('Failed to load the artist index:', errorMessage(e)));
    return () => {
      active = false;
    };
  }, [enabled, tracks]);

  return index;
}
