import { useEffect } from 'react';
import { useStableCallback } from './useStableCallback';

/**
 * Loads something each time `key` changes and hands it to `apply`. An answer that comes after the
 * key has changed again is dropped, and so is its error. Nothing is loaded while `key` is `null`.
 */
export function useLoad<T>(
  key: string | null,
  load: () => Promise<T>,
  apply: (value: T) => void,
  onError: (error: unknown) => void,
): void {
  const latestLoad = useStableCallback(load);
  const latestApply = useStableCallback(apply);
  const latestOnError = useStableCallback(onError);
  // `latestApply` belongs to a new key as soon as that is on screen, which is before the effect below is cleaned up.
  const latestKey = useStableCallback(() => key);

  useEffect(() => {
    if (key === null) return;
    let isCurrent = true;
    void latestLoad().then(
      (value) => {
        if (isCurrent && latestKey() === key) latestApply(value);
      },
      (e: unknown) => {
        if (isCurrent && latestKey() === key) latestOnError(e);
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [key, latestLoad, latestApply, latestOnError, latestKey]);
}
