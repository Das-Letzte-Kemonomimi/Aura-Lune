import { useCallback, useState } from 'react';
import { errorMessage } from '../api/ipc';
import { playSearchItems, queueSearchItems } from '../api/search';
import type { CatalogItem, QueueInsertMode } from '../types/integrations';
import type { AlbumPlaybackBehavior } from '../types/playback';

export interface UseSearchPlaybackOptions {
  albumPlaybackMode: AlbumPlaybackBehavior;
  refreshQueue?: () => Promise<void>;
  refreshStatus?: () => Promise<void>;
  showMessage?: (msg: string, isError?: boolean) => void;
}

/** Plays and queues what a search provider lists. */
export function useSearchPlayback({ albumPlaybackMode, refreshQueue, refreshStatus, showMessage }: UseSearchPlaybackOptions) {
  // The item whose stream is being prepared, so its row can say so.
  const [startingItemId, setStartingItemId] = useState<string | null>(null);

  const playItems = useCallback(
    async (items: CatalogItem[], startIndex = 0, wholeList = false) => {
      if (items.length === 0) return;
      setStartingItemId(items[startIndex]?.id ?? items[0].id);
      // "Single track" is about picking one song. Play all, Shuffle and album or playlist cards
      // ask for a list, so they queue it: playing only its first song would be useless.
      const isList = wholeList || items[startIndex]?.kind !== 'track';
      const mode = albumPlaybackMode === 'single' && isList ? 'replace' : albumPlaybackMode;
      try {
        await playSearchItems(items, startIndex, mode);
        await Promise.all([refreshQueue?.(), refreshStatus?.()]);
      } catch (e: unknown) {
        showMessage?.(errorMessage(e), true);
      } finally {
        setStartingItemId(null);
      }
    },
    [albumPlaybackMode, refreshQueue, refreshStatus, showMessage],
  );

  const queueItems = useCallback(
    async (items: CatalogItem[], mode: QueueInsertMode) => {
      if (items.length === 0) return;
      try {
        await queueSearchItems(items, mode);
        await refreshQueue?.();
      } catch (e: unknown) {
        showMessage?.(errorMessage(e), true);
      }
    },
    [refreshQueue, showMessage],
  );

  return { startingItemId, playItems, queueItems };
}
