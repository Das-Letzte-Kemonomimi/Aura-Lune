/**
 * Fast-changing playback status fields (position, volume) outside the `App` React state.
 *
 * The backend sends the position ~20×/s while playing. If every frame went into `useState` in `AppProviders`, the whole
 * app would render 20×/s. Instead:
 * - `App` gets the status only on meaningful changes (state, track, DSP…). The position and
 *   volume in it are as old as that change, so read them from here,
 * - seeking and volume gestures publish here and never touch the `App` state,
 * - components drawing progress subscribe to this store through `useLivePositionMs`, and only they
 *   render. The visualizers have their own feed (`visualizerFeed.ts`).
 */
import { useSyncExternalStore } from 'react';

export interface LivePlaybackSnapshot {
  /** `false` until the first status/seek arrives; until then the hooks return the prop values. */
  ready: boolean;
  positionMs: number;
  /** `false` until the first volume frame or gesture arrives. */
  volumeReady: boolean;
  volume: number;
}

type Listener = () => void;

let snapshot: LivePlaybackSnapshot = {
  ready: false,
  positionMs: 0,
  volumeReady: false,
  volume: 1.0,
};
const listeners = new Set<Listener>();

function emit() {
  listeners.forEach((l) => l());
}

export const livePlayback = {
  getSnapshot(): LivePlaybackSnapshot {
    return snapshot;
  },

  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  /** Publishes a new position and/or volume. No change → no notifications. */
  publish(update: { positionMs?: number; volume?: number }) {
    const positionMs = update.positionMs ?? snapshot.positionMs;
    const ready = snapshot.ready || update.positionMs !== undefined;
    const volume = update.volume ?? snapshot.volume;
    const volumeReady = snapshot.volumeReady || update.volume !== undefined;
    if (
      ready === snapshot.ready &&
      volumeReady === snapshot.volumeReady &&
      positionMs === snapshot.positionMs &&
      Object.is(volume, snapshot.volume)
    ) {
      return;
    }
    snapshot = { ready, positionMs, volumeReady, volume };
    emit();
  },

  /** Tests only: restores the initial state. */
  reset() {
    snapshot = { ready: false, positionMs: 0, volumeReady: false, volume: 1.0 };
    emit();
  },
};

/** Current playback position (ms); `fallback` before the first backend status. */
export function useLivePositionMs(fallback: number): number {
  return useLiveSelector((s) => (s.ready ? s.positionMs : fallback));
}

/** Current linear gain (0..1); `fallback` until the first volume frame or gesture. */
export function useLiveVolume(fallback: number): number {
  return useLiveSelector((s) => (s.volumeReady ? s.volume : fallback));
}

/** Non-hook helper returning the latest volume outside React renders. */
export function currentVolume(fallback: number): number {
  const s = livePlayback.getSnapshot();
  return s.volumeReady ? s.volume : fallback;
}

/**
 * A value derived from the store (e.g. the position rounded to a second). The component renders only
 * when the selector result changes: the selector MUST return a primitive (number/string/bool).
 */
export function useLiveSelector<T extends string | number | boolean | null | undefined>(
  selector: (snapshot: LivePlaybackSnapshot) => T,
): T {
  return useSyncExternalStore(
    livePlayback.subscribe,
    () => selector(livePlayback.getSnapshot()),
    () => selector(livePlayback.getSnapshot()),
  );
}

/** The exact position at call time (outside render, e.g. in a click handler). */
export function currentPositionMs(fallback: number): number {
  const s = livePlayback.getSnapshot();
  return s.ready ? s.positionMs : fallback;
}
