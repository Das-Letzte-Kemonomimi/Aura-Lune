import { useEffect, useMemo, useState } from 'react';
import { getQueueProviderMeta } from '../api/search';
import type { ProviderTrackMeta } from '../types/integrations';
import type { QueueItem } from '../types/queue';
import { isProviderUri } from '../utils/providerUri';
import { useTauriEvent } from './useTauriEvent';

const HAS_TAURI = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * Fetches cached/probed quality labels and covers for queued `auralune-provider://` items
 * and keeps them synchronized when background enrichment finishes.
 */
export function useQueueProviderMeta(
  items: readonly QueueItem[],
  enabled = true,
): Record<string, ProviderTrackMeta> {
  const [metaByUri, setMetaByUri] = useState<Record<string, ProviderTrackMeta>>({});

  const providerUrisKey = useMemo(() => {
    const uris = new Set<string>();
    for (const item of items) {
      if (isProviderUri(item.uri)) {
        uris.add(item.uri);
      }
    }
    return Array.from(uris).sort().join('\n');
  }, [items]);

  useEffect(() => {
    if (!enabled) return;
    if (!providerUrisKey) {
      setMetaByUri((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }
    const uris = providerUrisKey.split('\n').filter(Boolean);
    const activeSet = new Set(uris);
    setMetaByUri((prev) => {
      const keys = Object.keys(prev);
      if (keys.every((k) => activeSet.has(k))) return prev;
      const next: Record<string, ProviderTrackMeta> = {};
      for (const k of keys) {
        if (activeSet.has(k)) next[k] = prev[k];
      }
      return next;
    });
    if (!HAS_TAURI) return;
    let cancelled = false;
    getQueueProviderMeta(uris)
      .then((fetched) => {
        if (cancelled || !fetched) return;
        setMetaByUri((prev) => ({ ...prev, ...fetched }));
      })
      .catch(() => {
        // Provider meta enrichment is best-effort; queue rows still render fallback labels.
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, providerUrisKey]);

  useTauriEvent<ProviderTrackMeta>(
    'auralune://provider-track-meta-updated',
    (updated) => {
      if (!updated?.uri) return;
      setMetaByUri((prev) => ({ ...prev, [updated.uri]: updated }));
    },
    enabled && HAS_TAURI && providerUrisKey.length > 0,
  );

  return metaByUri;
}
