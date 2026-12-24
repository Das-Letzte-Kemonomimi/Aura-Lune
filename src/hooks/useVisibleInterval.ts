import { useEffect, useRef } from 'react';
import { currentWindowActivity, subscribeWindowActivity } from '../state/windowActivity';

/**
 * Repeats `callback` for data that is only shown, so it rests while nobody can see the window and
 * runs at once when the window is back. The first read is up to the caller.
 */
export function useVisibleInterval(callback: () => void, delayMs: number, enabled = true): void {
  const callbackRef = useRef(callback);
  useEffect(() => {
    callbackRef.current = callback;
  });

  useEffect(() => {
    if (!enabled) return;
    let timer: number | null = null;
    const start = () => {
      timer = window.setInterval(() => callbackRef.current(), delayMs);
    };
    const stop = () => {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    };
    const follow = () => {
      if (currentWindowActivity() === 'hidden') return stop();
      if (timer !== null) return;
      callbackRef.current();
      start();
    };
    if (currentWindowActivity() !== 'hidden') start();
    const unsubscribe = subscribeWindowActivity(follow);
    return () => {
      unsubscribe();
      stop();
    };
  }, [delayMs, enabled]);
}
