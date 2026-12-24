import { parseBoolean, usePersistedState } from '../../hooks/usePersistedState';

/** Whether the lyrics panel follows the song. Persisted. */
export function useLyricsAutoScroll() {
  return usePersistedState('auralune_lyrics_autoscroll', true, { parse: parseBoolean });
}
