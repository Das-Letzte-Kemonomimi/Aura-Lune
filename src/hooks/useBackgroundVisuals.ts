import { parseOneOf, usePersistedState } from './usePersistedState';

export const BACKGROUND_VISUALS_KEY = 'auralune_background_visuals';
const BACKGROUND_VISUALS = ['slow', 'freeze', 'full'] as const;
export type BackgroundVisuals = (typeof BACKGROUND_VISUALS)[number];

/** What the visuals do while the user works in another window. A hidden window always rests. */
export function useBackgroundVisuals() {
  return usePersistedState<BackgroundVisuals>(BACKGROUND_VISUALS_KEY, 'slow', { parse: parseOneOf(BACKGROUND_VISUALS) });
}
