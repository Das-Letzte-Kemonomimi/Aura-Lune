import { useCallback } from 'react';
import { invoke } from '../api/ipc';
import { cachedRecap, clearRecapCache, loadRecap } from '../state/recapCache';
import type { Recap, RecapRange, TrackListeningStats } from '../types/recap';
import { currentUtcOffsetMin } from '../utils/utcOffset';
import { useRemote, type RemoteState } from './useRemote';
import { useTauriEvent } from './useTauriEvent';

/** The recap for a range, with the previous period for comparison. */
export function useRecap(range: RecapRange): RemoteState<Recap> {
  const state = useRemote(JSON.stringify(range), () => loadRecap(range), cachedRecap(range));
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
  return useRemote(trackId === null ? null : String(trackId), () =>
    invoke<TrackListeningStats>('get_track_listening_stats', { trackId, utcOffsetMin: currentUtcOffsetMin() }),
  );
}
