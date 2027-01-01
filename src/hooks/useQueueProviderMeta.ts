import { useMemo, useState } from 'react';
import { getQueueProviderMeta } from '../api/search';
import type { ProviderTrackMeta } from '../types/integrations';
import type { QueueItem } from '../types/queue';
import { isProviderUri } from '../utils/providerUri';
import { useLoad } from './useLoad';
import { useTauriEvent } from './useTauriEvent';

/**
 * Fetches cached/probed quality labels and covers for queued `auralune-provider://` items
 * and keeps them synchronized when background enrichment finishes.
 */
export function useQueueProviderMeta(
  items: readonly Pick<QueueItem, 'uri'>[],
  enabled = true,
): Record<string, ProviderTrackMeta> {
  const [metaByUri, setMetaByUri] = useState<Record<string, ProviderTrackMeta>>({});
  const uris = useMemo(
    () => [...new Set(items.map((item) => item.uri).filter(isProviderUri))].toSorted(),
    [items],
  );

  useLoad(
    enabled ? uris.join('\n') : null,
    async () => (uris.length > 0 ? getQueueProviderMeta(uris) : {}),
    (fetched) =>
      setMetaByUri((prev) => {
        const queued = uris.filter((uri) => Object.hasOwn(prev, uri)).map((uri) => [uri, prev[uri]] as const);
        return { ...Object.fromEntries(queued), ...fetched };
      }),
    () => {
      // Best-effort: rows without it show what the queue itself knows.
    },
  );

  useTauriEvent<ProviderTrackMeta>(
    'auralune://provider-track-meta-updated',
    (updated) => setMetaByUri((prev) => ({ ...prev, [updated.uri]: updated })),
    enabled && uris.length > 0,
  );

  return metaByUri;
}
