import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { cachedRecap, clearRecapCache, loadRecap } from '../state/recapCache';
import type { Recap, RecapRange, TrackListeningStats } from '../types/recap';
import { currentUtcOffsetMin } from '../utils/utcOffset';
import { useTauriEvent } from './useTauriEvent';

export interface RemoteState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

interface Settled<T> {
  key: string;
  data: T | null;
  error: string | null;
}

/**
 * Loads one value per `key` and drops stale results: a response is applied only if it is still
 * the latest request, and data of an older key is never shown for a new one. `load === null`
 * means "nothing to load" (not loading, no data). `known` is the value to show on the first render.
 */
function useRemote<T>(key: string, load: (() => Promise<T>) | null, known?: T): RemoteState<T> {
  const [nonce, setNonce] = useState(0);
  const [settled, setSettled] = useState<Settled<T> | null>(() =>
    known === undefined ? null : { key: `${key}#0`, data: known, error: null },
  );
  const enabled = load !== null;
  const fullKey = `${key}#${nonce}`;

  useEffect(() => {
    if (!load) return;
    // Each run owns its own flag: a newer key, a reload or an unmount makes its answer irrelevant.
    let active = true;
    load().then(
      (data) => {
        if (active) setSettled({ key: fullKey, data, error: null });
      },
      (e: unknown) => {
        if (active) setSettled({ key: fullKey, data: null, error: errorMessage(e) });
      },
    );
    return () => {
      active = false;
    };
  }, [fullKey, load]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const current = settled?.key === fullKey ? settled : null;
  return {
    data: current?.data ?? null,
    loading: enabled && current === null,
    error: current?.error ?? null,
    reload,
  };
}

/** The recap for a range, with the previous period for comparison. */
export function useRecap(range: RecapRange): RemoteState<Recap> {
  const key = JSON.stringify(range);
  const load = useCallback(() => loadRecap(JSON.parse(key) as RecapRange), [key]);
  const state = useRemote(key, load, cachedRecap(range));
  const { reload: loadAgain } = state;
  const reload = useCallback(() => {
    clearRecapCache();
    loadAgain();
  }, [loadAgain]);
  useTauriEvent('auralune://library-tags-refreshed', reload);
  return { ...state, reload };
}

/** Listening statistics of one track; `null` while no track is selected. */
export function useTrackListeningStats(trackId: number | null): RemoteState<TrackListeningStats> {
  const load = useCallback(
    () =>
      invoke<TrackListeningStats>('get_track_listening_stats', {
        trackId,
        utcOffsetMin: currentUtcOffsetMin(),
      }),
    [trackId],
  );
  return useRemote(String(trackId), trackId === null ? null : load);
}
