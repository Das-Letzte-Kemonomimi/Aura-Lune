import { useCallback } from 'react';
import { AMBIENCE_MODES, type AmbienceMode } from '../components/player/ambienceModes';
import { soundscapeEngine } from '../utils/soundscapeAudio';
import { parseOneOf, usePersistedState } from './usePersistedState';

export const AMBIENCE_OPACITY_KEY = 'auralune_ambience_opacity';
export const AMBIENCE_OPACITY_DEFAULT = 0.55;
export const AMBIENCE_OPACITY_MIN = 0.1;

/** Strength of the ambience particles, 0.1 to 1. Persisted; every mounted user of the hook stays in sync. */
export function useAmbienceOpacity() {
  return usePersistedState<number>(AMBIENCE_OPACITY_KEY, AMBIENCE_OPACITY_DEFAULT, {
    parse: (raw) => {
      const value = Number(raw);
      return Number.isFinite(value) ? Math.min(1, Math.max(AMBIENCE_OPACITY_MIN, value)) : undefined;
    },
  });
}

export function useAmbienceMode() {
  // Persisted by the hook itself: callers must not write the key again.
  const [ambienceMode, setAmbienceMode] = usePersistedState<AmbienceMode>('auralune_ambience_mode', 'off', {
    parse: parseOneOf(AMBIENCE_MODES),
  });

  /** Switches the effect from the UI and lets the matching background sounds follow. */
  const selectAmbienceMode = useCallback((mode: AmbienceMode) => {
    setAmbienceMode(mode);
    try {
      soundscapeEngine.syncWithVisualAmbience(mode);
    } catch {
      // Web Audio API may be unavailable or blocked before a user gesture in tests/browser.
    }
  }, [setAmbienceMode]);

  return {
    ambienceMode,
    setAmbienceMode,
    selectAmbienceMode,
  };
}
