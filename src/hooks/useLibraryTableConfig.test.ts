import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LIBRARY_TABLE_STORAGE_KEY, useLibraryTableConfig } from './useLibraryTableConfig';
import { DEFAULT_LIBRARY_TABLE } from '../views/library/sections/libraryColumnsModel';

describe('useLibraryTableConfig', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('starts from the default columns', () => {
    const { result } = renderHook(() => useLibraryTableConfig());
    expect(result.current.cfg).toEqual(DEFAULT_LIBRARY_TABLE);
  });

  it('toggles a column and saves the config', () => {
    const { result } = renderHook(() => useLibraryTableConfig());
    act(() => result.current.toggle('genre'));
    expect(result.current.cfg.visible).toContain('genre');
    expect(JSON.parse(localStorage.getItem(LIBRARY_TABLE_STORAGE_KEY) ?? '{}').visible).toContain('genre');

    const { result: again } = renderHook(() => useLibraryTableConfig());
    expect(again.current.cfg.visible).toContain('genre');
  });

  it('sets and resets widths without touching the columns', () => {
    const { result } = renderHook(() => useLibraryTableConfig());
    act(() => result.current.toggle('bpm'));
    act(() => result.current.setWidths({ artist: 240 }));
    expect(result.current.cfg.widths).toEqual({ artist: 240 });
    act(() => result.current.resetWidths());
    expect(result.current.cfg.widths).toEqual({});
    expect(result.current.cfg.visible).toContain('bpm');
  });

  it('changes the density flags and resets everything', () => {
    const { result } = renderHook(() => useLibraryTableConfig());
    act(() => result.current.setCompact(true));
    act(() => result.current.setShowCovers(false));
    expect(result.current.cfg).toMatchObject({ compact: true, showCovers: false });
    act(() => result.current.reset());
    expect(result.current.cfg).toEqual(DEFAULT_LIBRARY_TABLE);
  });

  it('falls back to the defaults for a broken saved value', () => {
    localStorage.setItem(LIBRARY_TABLE_STORAGE_KEY, '{not json');
    const { result } = renderHook(() => useLibraryTableConfig());
    expect(result.current.cfg).toEqual(DEFAULT_LIBRARY_TABLE);
  });
});
