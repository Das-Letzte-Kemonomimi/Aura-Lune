import { usePersistedState } from '../../hooks/usePersistedState';
import { DEFAULT_ROMAJI_MODE, parseRomajiMode, ROMAJI_MODE_STORAGE_KEY, type RomajiMode } from './lyricsModel';

/** How Japanese lyrics are shown, shared by every lyrics view and Settings. Persisted. */
export function useRomajiMode() {
  return usePersistedState<RomajiMode>(ROMAJI_MODE_STORAGE_KEY, DEFAULT_ROMAJI_MODE, { parse: parseRomajiMode });
}
