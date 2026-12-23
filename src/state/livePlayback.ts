/**
 * Fast-changing playback status fields (position, spectrum) outside the `App` React state.
 *
 * The backend sends the position ~20×/s while playing. If every frame went into `useState` in `App`, the whole
 * app would render 20×/s. Instead:
 * - `App` gets the status only on meaningful changes (state, track, volume, DSP…) and
 *   with the position refreshed at most once a second (enough for bookmarks, session saving etc.),
 * - components drawing progress / visualisations subscribe to this store through `useLiveStatus`,
 *   `useLivePositionMs` or `useLiveSpectrum`, and only they render.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { PlaybackStatus } from '../types/playback';

export interface LivePlaybackSnapshot {
  /** `false` until the first status/seek arrives; until then the hooks return the prop values. */
  ready: boolean;
  positionMs: number;
  spectrum: number[];
  /** `false` until the first volume frame or gesture arrives. */
  volumeReady: boolean;
  volume: number;
}

type Listener = () => void;

let snapshot: LivePlaybackSnapshot = {
  ready: false,
  positionMs: 0,
  spectrum: [],
  volumeReady: false,
  volume: 1.0,
};
const listeners = new Set<Listener>();
let spectrumConsumers = 0;

function sendSpectrumEnabled(enabled: boolean) {
  try {
    Promise.resolve(invoke('set_spectrum_enabled', { enabled })).catch((e: unknown) =>
      console.warn('Failed to toggle spectrum stream:', errorMessage(e))
    );
  } catch {
    // Non-Tauri test / browser environments
  }
}

export function hasSpectrumConsumers(): boolean {
  return spectrumConsumers > 0;
}

/** Syncs the current backend spectrum setting with the frontend consumer count. */
export function syncSpectrumEnabled(): void {
  sendSpectrumEnabled(spectrumConsumers > 0);
}

/**
 * Registers a mounted spectrum consumer; enables backend FFT messages on `0 -> 1`
 * and disables them on `1 -> 0`.
 */
export function acquireSpectrumConsumer(): () => void {
  let released = false;
  spectrumConsumers += 1;
  if (spectrumConsumers === 1) {
    sendSpectrumEnabled(true);
  }
  return () => {
    if (released) return;
    released = true;
    spectrumConsumers = Math.max(0, spectrumConsumers - 1);
    if (spectrumConsumers === 0) {
      sendSpectrumEnabled(false);
    }
  };
}

/** Hook that holds a spectrum consumer lease while mounted and `active`. */
export function useSpectrumConsumer(active = true): void {
  useEffect(() => {
    if (!active) return;
    return acquireSpectrumConsumer();
  }, [active]);
}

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

  /** Publishes a new position, spectrum, and/or volume. No change → no notifications. */
  publish(update: { positionMs?: number; spectrum?: number[]; volume?: number }) {
    const positionMs = update.positionMs ?? snapshot.positionMs;
    const incomingSpectrum = update.spectrum;
    let spectrum = snapshot.spectrum;
    if (incomingSpectrum !== undefined && incomingSpectrum !== snapshot.spectrum) {
      let unchanged = incomingSpectrum.length === snapshot.spectrum.length;
      if (unchanged) {
        for (let i = 0; i < incomingSpectrum.length; i++) {
          if (incomingSpectrum[i] !== snapshot.spectrum[i]) {
            unchanged = false;
            break;
          }
        }
      }
      if (!unchanged) {
        spectrum = incomingSpectrum;
      }
    }
    const ready = snapshot.ready || update.positionMs !== undefined || update.spectrum !== undefined;
    const volume = update.volume ?? snapshot.volume;
    const volumeReady = snapshot.volumeReady || update.volume !== undefined;
    if (
      ready === snapshot.ready &&
      volumeReady === snapshot.volumeReady &&
      positionMs === snapshot.positionMs &&
      spectrum === snapshot.spectrum &&
      Object.is(volume, snapshot.volume)
    ) {
      return;
    }
    snapshot = { ready, positionMs, spectrum, volumeReady, volume };
    emit();
  },

  /** Tests only: restores the initial state. */
  reset() {
    snapshot = { ready: false, positionMs: 0, spectrum: [], volumeReady: false, volume: 1.0 };
    spectrumConsumers = 0;
    emit();
  },
};

function useSnapshot(): LivePlaybackSnapshot {
  return useSyncExternalStore(livePlayback.subscribe, livePlayback.getSnapshot, livePlayback.getSnapshot);
}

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

/** Current spectrum; `fallback` before the first backend status. */
export function useLiveSpectrum(fallback: number[]): number[] {
  // `publish` keeps the array while its values stay the same, so its identity marks a change.
  const spectrum = useSyncExternalStore(livePlayback.subscribe, liveSpectrum, liveSpectrum);
  return spectrum ?? fallback;
}

function liveSpectrum(): number[] | null {
  return snapshot.ready && snapshot.spectrum.length > 0 ? snapshot.spectrum : null;
}

/**
 * Returns `status` with the current `position_ms` and `spectrum`. The component calling this hook
 * renders on every status frame: use it only in components that draw progress.
 */
export function useLiveStatus<T extends Pick<PlaybackStatus, 'position_ms' | 'spectrum'>>(status: T): T {
  const s = useSnapshot();
  if (!s.ready) return status;
  const spectrum = s.spectrum.length > 0 ? s.spectrum : status.spectrum;
  if (status.position_ms === s.positionMs && status.spectrum === spectrum) return status;
  return { ...status, position_ms: s.positionMs, spectrum };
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
