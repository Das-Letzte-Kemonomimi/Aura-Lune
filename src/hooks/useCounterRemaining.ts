import { parseBoolean, usePersistedState } from './usePersistedState';

/** Whether the song clock shows the time left instead of the time played. Persisted. */
export function useCounterRemaining() {
  return usePersistedState('auralune_counter_remaining', false, { parse: parseBoolean });
}
