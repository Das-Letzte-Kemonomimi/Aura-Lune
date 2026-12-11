import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../api/ipc';
import { useTauriEvent } from './useTauriEvent';
import type { StemProjectProgressPayload } from '../types/analysis';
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
  const state: VocalsState = !enabled ? 'off' : result.trackId === trackId ? result.state : 'muting';
  // A Stem Project that finishes may be the one this song was missing.
  const [attempt, setAttempt] = useState(0);
  useTauriEvent<StemProjectProgressPayload>(
    'auralune://stem-project-progress',
    ({ status }) => {
      if (status === 'ready') setAttempt((n) => n + 1);
    },
    state === 'unavailable',
  );
  // One step at a time: leaving the last track has to finish before the next one is muted.
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let restore: RestoreVocals | null = null;
    const report = (next: VocalsState) => {
      if (!cancelled) setResult({ trackId, state: next });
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
  }, [enabled, trackId, attempt]);

  return state;
}
