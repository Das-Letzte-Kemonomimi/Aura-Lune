import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../api/ipc';
import { muteVocals, type RestoreVocals } from '../utils/karaokeVocals';

export type VocalsState = 'off' | 'muting' | 'muted' | 'unavailable' | 'failed';

/**
 * Keeps the vocals muted while `enabled`, following the queue from track to track, and puts the
 * sound back when switched off or unmounted.
 */
export function useKaraokeVocals(enabled: boolean, trackId: number | null): VocalsState {
  const [result, setResult] = useState<{ trackId: number | null; state: VocalsState }>({
    trackId: null,
    state: 'muting',
  });
  // One step at a time: leaving the last track has to finish before the next one is muted.
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let restore: RestoreVocals | null = null;
    const report = (state: VocalsState) => {
      if (!cancelled) setResult({ trackId, state });
    };
    const enqueue = (step: () => Promise<void>) => {
      queueRef.current = queueRef.current.then(step).catch((e: unknown) => {
        console.warn('Karaoke could not change the vocals:', errorMessage(e));
        report('failed');
      });
    };

    report('muting');
    enqueue(async () => {
      if (cancelled) return;
      restore = trackId === null ? null : await muteVocals(trackId);
      report(restore ? 'muted' : 'unavailable');
    });

    return () => {
      cancelled = true;
      enqueue(async () => {
        await restore?.();
      });
    };
  }, [enabled, trackId]);

  if (!enabled) return 'off';
  return result.trackId === trackId ? result.state : 'muting';
}
