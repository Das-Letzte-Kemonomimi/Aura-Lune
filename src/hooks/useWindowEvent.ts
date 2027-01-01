import { useEffect } from 'react';
import { useStableCallback } from './useStableCallback';

interface UseWindowEventOptions {
  enabled?: boolean;
  /** Hears the event before the elements on the page do. */
  capture?: boolean;
}

/** Listens to a window event. The app's own events are typed where they are defined. */
export function useWindowEvent<K extends keyof WindowEventMap>(
  name: K,
  handler: (event: WindowEventMap[K]) => void,
  { enabled = true, capture = false }: UseWindowEventOptions = {},
): void {
  const onEvent = useStableCallback(handler);
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener(name, onEvent, capture);
    return () => window.removeEventListener(name, onEvent, capture);
  }, [name, onEvent, enabled, capture]);
}
