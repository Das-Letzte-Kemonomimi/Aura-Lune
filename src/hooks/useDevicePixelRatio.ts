import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void): () => void {
  // `resize` also fires when the window moves to a monitor with another scale.
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

/** The screen pixels per CSS pixel, kept up to date when the window changes monitors. */
export function useDevicePixelRatio(): number {
  return useSyncExternalStore(subscribe, () => window.devicePixelRatio || 1);
}
