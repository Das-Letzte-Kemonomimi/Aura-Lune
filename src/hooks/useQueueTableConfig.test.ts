import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useQueueTableConfig } from './useQueueTableConfig';
import {
  DEFAULT_QUEUE_TABLE,
  LEGACY_QUEUE_COLUMNS_STORAGE_KEY,
  QUEUE_TABLE_STORAGE_KEY,
} from '../views/player/sections/queue/queueColumnsModel';

describe('useQueueTableConfig', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('starts from the default columns', () => {
    const { result } = renderHook(() => useQueueTableConfig());
    expect(result.current.cfg).toEqual(DEFAULT_QUEUE_TABLE);
  });

  it('migrates the legacy column flags on first load', () => {
    localStorage.setItem(LEGACY_QUEUE_COLUMNS_STORAGE_KEY, JSON.stringify({ showPath: true, showAlbum: false, compactMode: true }));
    const { result } = renderHook(() => useQueueTableConfig());
    expect(result.current.cfg.visible).toEqual(['index', 'title', 'artist', 'quality', 'duration', 'path', 'actions']);
    expect(result.current.cfg.compact).toBe(true);
  });

  it('prefers the current key once it exists and saves changes there', () => {
    localStorage.setItem(LEGACY_QUEUE_COLUMNS_STORAGE_KEY, JSON.stringify({ showPath: true }));
    const { result } = renderHook(() => useQueueTableConfig());
    act(() => result.current.toggle('genre'));
    expect(JSON.parse(localStorage.getItem(QUEUE_TABLE_STORAGE_KEY) ?? '{}').visible).toContain('genre');

    // The migrated choices (Path on) were saved with the change.
    act(() => result.current.toggle('bpm'));
    const { result: again } = renderHook(() => useQueueTableConfig());
    expect(again.current.cfg.visible).toEqual(expect.arrayContaining(['genre', 'bpm', 'path']));
  });

  it('sets widths and resets to the queue defaults', () => {
    const { result } = renderHook(() => useQueueTableConfig());
    act(() => result.current.setWidths({ artist: 240 }));
    expect(result.current.cfg.widths).toEqual({ artist: 240 });
    act(() => result.current.setCompact(true));
    act(() => result.current.reset());
    expect(result.current.cfg).toEqual(DEFAULT_QUEUE_TABLE);
  });

  it('falls back to the defaults for a broken saved value', () => {
    localStorage.setItem(QUEUE_TABLE_STORAGE_KEY, '{not json');
    const { result } = renderHook(() => useQueueTableConfig());
    expect(result.current.cfg).toEqual(DEFAULT_QUEUE_TABLE);
  });
});
