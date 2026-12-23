import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A message that hides itself. Showing another one, or `null`, cancels the timer of the one
 * before, so each message stays its own full time.
 */
export function useTimedMessage(): [string | null, (message: string | null, durationMs?: number) => void] {
  const [message, setMessage] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback((next: string | null, durationMs?: number) => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = durationMs === undefined ? null : setTimeout(() => setMessage(null), durationMs);
    setMessage(next);
  }, []);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  return [message, show];
}
