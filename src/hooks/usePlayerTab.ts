import { parseOneOf, usePersistedState } from './usePersistedState';

/** The panels under the Now Playing stage. */
export const PLAYER_TABS = ['queue', 'lyrics'] as const;
export type PlayerTab = (typeof PLAYER_TABS)[number];

/** The open Now Playing panel. Persisted; every mounted user of the hook stays in sync. */
export function usePlayerTab() {
  return usePersistedState<PlayerTab>('auralune_player_tab', 'queue', { parse: parseOneOf(PLAYER_TABS) });
}
