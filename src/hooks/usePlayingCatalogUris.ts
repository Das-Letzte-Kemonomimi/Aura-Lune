import { useEffect, useMemo, useState } from 'react';
import { invoke } from '../api/ipc';
import type { QueueItem } from '../types/queue';
import { isProviderUri } from '../utils/providerUri';

const NONE: readonly string[] = [];

/**
 * The addresses under which Search lists the playing song. A downloaded YouTube song plays from the
 * library, so the library has to say which videos it is.
 */
export function usePlayingCatalogUris(item: Pick<QueueItem, 'uri' | 'track_id'> | null | undefined): readonly string[] {
  const uri = item?.uri;
  const trackId = item?.track_id ?? null;
  const [downloaded, setDownloaded] = useState<{ trackId: number; uris: readonly string[] } | null>(null);

  useEffect(() => {
    if (trackId === null) return;
    let cancelled = false;
    invoke<string[]>('get_track_catalog_uris', { trackId })
      .then((uris) => {
        if (!cancelled) setDownloaded({ trackId, uris });
      })
      .catch(() => {
        // Only the mark of the playing row is missing then.
      });
    return () => {
      cancelled = true;
    };
  }, [trackId]);

  return useMemo(() => {
    if (uri && isProviderUri(uri)) return [uri];
    return downloaded && downloaded.trackId === trackId ? downloaded.uris : NONE;
  }, [uri, trackId, downloaded]);
}
