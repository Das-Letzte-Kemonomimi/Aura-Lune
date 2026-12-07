import { useCallback } from 'react';
import { isMainTab, type AppTab, type MainTabType } from '../types/navigation';
import { usePersistedState } from './usePersistedState';

export const HIDDEN_NAV_TABS_KEY = 'auralune_hidden_nav_tabs';

/** Always in the navigation bar, so it can never end up empty. */
export const PINNED_NAV_TAB: MainTabType = 'player';

const NOTHING_HIDDEN: ReadonlySet<MainTabType> = new Set();

const parseHiddenTabs = (raw: string): ReadonlySet<MainTabType> =>
  new Set(raw.split(',').filter((id): id is MainTabType => isMainTab(id) && id !== PINNED_NAV_TAB));

/**
 * Switches away to `Now Playing` only when the user newly hides the view that is currently
 * active, so opening an already-hidden view via the command palette still stays on it.
 */
export function resolveActiveTabAfterNavVisibilityChange(
  activeTab: AppTab,
  prevHiddenTabs: ReadonlySet<MainTabType>,
  nextHiddenTabs: ReadonlySet<MainTabType>,
): AppTab {
  if (
    isMainTab(activeTab) &&
    activeTab !== PINNED_NAV_TAB &&
    !prevHiddenTabs.has(activeTab) &&
    nextHiddenTabs.has(activeTab)
  ) {
    return PINNED_NAV_TAB;
  }
  return activeTab;
}

/**
 * Which entries the user removed from the navigation bar. The hidden ids are stored (not the
 * visible ones), so a view added in a later release shows up by default.
 */
export function useNavTabs() {
  const [hiddenTabs, setHiddenTabs] = usePersistedState<ReadonlySet<MainTabType>>(
    HIDDEN_NAV_TABS_KEY,
    NOTHING_HIDDEN,
    { parse: parseHiddenTabs, serialize: (tabs) => [...tabs].join(',') },
  );

  const setTabVisible = useCallback(
    (tab: MainTabType, visible: boolean) => {
      if (tab === PINNED_NAV_TAB) return;
      setHiddenTabs((prev) => {
        const next = new Set(prev);
        if (visible) next.delete(tab);
        else next.add(tab);
        return next;
      });
    },
    [setHiddenTabs],
  );

  return { hiddenTabs, setTabVisible };
}
