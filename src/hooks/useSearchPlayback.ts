import { useState } from 'react';
import { errorMessage } from '../api/ipc';
import { playSearchItems, queueSearchItems } from '../api/search';
import type { CatalogItem, QueueInsertMode } from '../types/integrations';
import type { AlbumPlaybackBehavior } from '../types/playback';
import { useStableCallback } from './useStableCallback';
import type { ShowMessage } from './useToasts';

export interface UseSearchPlaybackOptions {
  /** The "Playback Queue Behavior" setting. */
  albumPlaybackMode?: AlbumPlaybackBehavior;
  refreshQueue?: () => Promise<void>;
  refreshStatus?: () => Promise<void>;
  showMessage?: ShowMessage;
}

/** Plays and queues what a search provider lists. */
export function useSearchPlayback({
  albumPlaybackMode = 'replace',
  refreshQueue,
  refreshStatus,
  showMessage,
}: UseSearchPlaybackOptions) {
  // The item whose stream is being prepared, so its row can say so.
  const [startingItemId, setStartingItemId] = useState<string | null>(null);

  const playItems = useStableCallback(
    async (items: CatalogItem[], startIndex: number = 0, wholeList: boolean = false) => {
      const first = items.at(startIndex) ?? items.at(0);
      if (!first) return;
      setStartingItemId(first.id);
      // "Single track" is about picking one song. Play all, Shuffle and album or playlist cards
      // ask for a list, so they queue it: playing only its first song would be useless.
      const isList = wholeList || first.kind !== 'track';
      const mode = albumPlaybackMode === 'single' && isList ? 'replace' : albumPlaybackMode;
      try {
        await playSearchItems(items, startIndex, mode);
        await Promise.all([refreshQueue?.(), refreshStatus?.()]);
      } catch (e: unknown) {
        showMessage?.(errorMessage(e), true);
      } finally {
        // Another item may have been started since: its row still waits.
        setStartingItemId((starting) => (starting === first.id ? null : starting));
      }
    },
  );

  const queueItems = useStableCallback(async (items: CatalogItem[], mode: QueueInsertMode) => {
    if (items.length === 0) return;
    try {
      await queueSearchItems(items, mode);
      await refreshQueue?.();
    } catch (e: unknown) {
      showMessage?.(errorMessage(e), true);
    }
  });

  return { startingItemId, playItems, queueItems };
}
