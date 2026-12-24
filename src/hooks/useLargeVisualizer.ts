import { parseBoolean, usePersistedState } from './usePersistedState';

/** Whether the visualizer on the Now Playing display is the tall one. Persisted. */
export function useLargeVisualizer() {
  return usePersistedState('auralune_visualizer_large', false, { parse: parseBoolean });
}
