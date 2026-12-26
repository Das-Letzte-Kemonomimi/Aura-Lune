import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useRecentSearches } from './useRecentSearches';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('useRecentSearches', () => {
  it('keeps the newest twenty, moving a repeated search to the front', () => {
    const { result } = renderHook(() => useRecentSearches());

    act(() => {
      for (let i = 0; i < 25; i += 1) result.current.addRecentSearch(`search ${i}`);
    });
    act(() => result.current.addRecentSearch('SEARCH 10'));

    expect(result.current.recentSearches).toHaveLength(20);
    expect(result.current.recentSearches.slice(0, 2)).toEqual(['SEARCH 10', 'search 24']);
    expect(result.current.recentSearches).not.toContain('search 10');
  });

  it('is shared by every place that reads it and can be cleared', () => {
    const field = renderHook(() => useRecentSearches());
    const search = renderHook(() => useRecentSearches());

    act(() => search.result.current.addRecentSearch('ado'));
    expect(field.result.current.recentSearches).toEqual(['ado']);

    act(() => field.result.current.clearRecentSearches());
    expect(search.result.current.recentSearches).toEqual([]);
  });

  it('ignores a saved value that is not a list of searches', () => {
    localStorage.setItem('auralune_recent_searches', '{"not":"a list"');
    expect(renderHook(() => useRecentSearches()).result.current.recentSearches).toEqual([]);

    cleanup();
    localStorage.setItem('auralune_recent_searches', '["ado", 3, "", null]');
    expect(renderHook(() => useRecentSearches()).result.current.recentSearches).toEqual(['ado']);
  });
});
