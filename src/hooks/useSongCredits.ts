import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { SongCredits } from '../types/credits';

interface Answer {
  /** Which request this answers; an older one is ignored. */
  key: string;
  data: SongCredits | null;
  error: string | null;
}

/** Credits of one library track, looked up when first asked for. */
export function useSongCredits(trackId: number) {
  const [attempt, setAttempt] = useState({ count: 0, refresh: false });
  const [answer, setAnswer] = useState<Answer | null>(null);
  const key = `${trackId}:${attempt.count}`;

  useEffect(() => {
    let cancelled = false;
    invoke<SongCredits>('get_song_credits', { trackId, refresh: attempt.refresh })
      .then((data) => {
        if (!cancelled) setAnswer({ key, data, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) setAnswer({ key, data: null, error: errorMessage(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt.refresh, key, trackId]);

  /** Asks MusicBrainz again instead of using the stored answer. */
  const lookUpAgain = useCallback(() => setAttempt((a) => ({ count: a.count + 1, refresh: true })), []);

  const current = answer?.key === key ? answer : null;
  return {
    loading: current === null,
    credits: current?.data ?? null,
    error: current?.error ?? null,
    lookUpAgain,
  };
}
