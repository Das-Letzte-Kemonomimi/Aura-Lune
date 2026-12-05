import { useEffect } from 'react';
import { parseOneOf, usePersistedState } from './usePersistedState';

export const PLAYER_BAR_LAYOUT_KEY = 'auralune_player_bar_layout';
export const PLAYER_BAR_LAYOUTS = ['classic', 'centered', 'compact'] as const;
export type PlayerBarLayout = (typeof PLAYER_BAR_LAYOUTS)[number];

/** How the bottom player bar is arranged. Persisted across sessions. */
export function usePlayerBarLayout() {
  return usePersistedState<PlayerBarLayout>(PLAYER_BAR_LAYOUT_KEY, 'classic', { parse: parseOneOf(PLAYER_BAR_LAYOUTS) });
}

/** Mirrors the layout on `<html>`, where `--dock-height` (and everything that clears the bar) depends on it. */
export function usePlayerBarLayoutAttribute(): PlayerBarLayout {
  const [layout] = usePlayerBarLayout();
  useEffect(() => {
    document.documentElement.dataset.playerBar = layout;
  }, [layout]);
  return layout;
}
