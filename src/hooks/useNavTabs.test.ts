import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import {
  HIDDEN_NAV_TABS_KEY,
  PINNED_NAV_TAB,
  resolveActiveTabAfterNavVisibilityChange,
  useNavTabs,
} from './useNavTabs';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('useNavTabs', () => {
  it('persists hidden tabs and shows them again', () => {
    const { result } = renderHook(() => useNavTabs());

    act(() => {
      result.current.setTabVisible('radio', false);
      result.current.setTabVisible('stats', false);
      result.current.setTabVisible('search', false);
    });
    expect(localStorage.getItem(HIDDEN_NAV_TABS_KEY)).toBe('radio,stats,search');

    act(() => result.current.setTabVisible('radio', true));
    expect([...result.current.hiddenTabs]).toEqual(['stats', 'search']);
  });

  it('never hides Now Playing and ignores unknown stored ids', () => {
    localStorage.setItem(HIDDEN_NAV_TABS_KEY, 'player,nonsense,dsp');
    const { result } = renderHook(() => useNavTabs());
    expect([...result.current.hiddenTabs]).toEqual(['dsp']);

    act(() => result.current.setTabVisible('player', false));
    expect(result.current.hiddenTabs.has('player')).toBe(false);
  });

  it('redirects to Now Playing only when the active tab is newly hidden', () => {
    const empty = new Set<'search'>();
    const withSearchHidden = new Set<'search'>(['search']);

    expect(resolveActiveTabAfterNavVisibilityChange('search', empty, withSearchHidden)).toBe(PINNED_NAV_TAB);
    expect(resolveActiveTabAfterNavVisibilityChange('search', withSearchHidden, withSearchHidden)).toBe('search');
    expect(resolveActiveTabAfterNavVisibilityChange('library', empty, withSearchHidden)).toBe('library');
  });
});
