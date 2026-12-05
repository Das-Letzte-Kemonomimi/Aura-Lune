// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  useQueueVirtualScroll,
  formatTotalDuration,
  QUEUE_ROW_STRIDE_NORMAL,
  QUEUE_ROW_STRIDE_COMPACT,
} from './useQueueVirtualScroll';
import type { PlaybackQueue, QueueItem } from '../types/queue';
import { FONT_SIZE_KEY } from '../utils/typography';

function makeQueue(items: QueueItem[], overrides: Partial<PlaybackQueue> = {}): PlaybackQueue {
  return {
    items,
    current_index: items.length > 0 ? 0 : null,
    loop_mode: 'None',
    shuffle: false,
    shuffle_order: [],
    shuffle_cursor: 0,
    ...overrides,
  };
}

describe('formatTotalDuration', () => {
  it('formats zero or negative duration correctly', () => {
    expect(formatTotalDuration(0)).toBe('0 min');
    expect(formatTotalDuration(-100)).toBe('0 min');
  });

  it('formats minutes and seconds', () => {
    expect(formatTotalDuration(65000)).toBe('1 min 5 s');
  });

  it('formats hours and minutes', () => {
    expect(formatTotalDuration(3665000)).toBe('1 h 1 min');
  });
});

describe('useQueueVirtualScroll', () => {
  const sampleItems: QueueItem[] = [
    {
      id: '1',
      track_id: 1,
      title: 'First Song',
      artist: 'Artist A',
      album: 'Album 1',
      uri: 'file:///path/song1.flac',
      duration_ms: 180000,
    },
    {
      id: '2',
      track_id: 2,
      title: 'Second Track',
      artist: 'Artist B',
      album: 'Album 2',
      uri: 'file:///path/song2.flac',
      duration_ms: 240000,
    },
  ];

  it('calculates total & remaining durations and uses identity display when unfiltered', () => {
    const containerRef = { current: null };
    const { result } = renderHook(() =>
      useQueueVirtualScroll({
        queue: makeQueue(sampleItems, { current_index: 0 }),
        searchQuery: '',
        viewMode: 'queue',
        compactMode: false,
        containerRef,
      }),
    );

    expect(result.current.totalQueueDurationMs).toBe(420000);
    expect(result.current.remainingCount).toBe(1);
    expect(result.current.remainingDurationMs).toBe(240000);
    expect(result.current.displayIndices).toBeNull();
    expect(result.current.displayCount).toBe(2);
    expect(result.current.startIndex).toBe(0);
    expect(result.current.endIndex).toBe(2);
    expect(result.current.rowStride).toBe(QUEUE_ROW_STRIDE_NORMAL);
  });

  it('filters items correctly by title, artist, or album and keeps original index', () => {
    const containerRef = { current: null };
    const { result } = renderHook(() =>
      useQueueVirtualScroll({
        queue: makeQueue(sampleItems),
        searchQuery: 'track',
        viewMode: 'queue',
        compactMode: true,
        containerRef,
      }),
    );

    expect(result.current.rowStride).toBe(QUEUE_ROW_STRIDE_COMPACT);
    expect(result.current.displayCount).toBe(1);
    expect(result.current.getItemAtDisplay(0)).toEqual({
      item: sampleItems[1],
      originalIdx: 1,
    });
  });

  it('follows scrolling when the container mounts after the hook', async () => {
    const items: QueueItem[] = Array.from({ length: 200 }, (_, i) => ({
      ...sampleItems[0],
      id: `late-${i}`,
    }));
    const containerRef: { current: HTMLElement | null } = { current: null };
    const { result, rerender } = renderHook(
      ({ queue }) =>
        useQueueVirtualScroll({
          queue,
          searchQuery: '',
          viewMode: 'queue',
          compactMode: false,
          containerRef,
        }),
      { initialProps: { queue: makeQueue([]) } },
    );

    const scrollEl = document.createElement('div');
    containerRef.current = scrollEl;
    rerender({ queue: makeQueue(items) });

    await act(async () => {
      scrollEl.scrollTop = 100 * QUEUE_ROW_STRIDE_NORMAL;
      scrollEl.dispatchEvent(new Event('scroll'));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });

    expect(result.current.startIndex).toBeGreaterThan(80);
    expect(result.current.endIndex).toBeGreaterThan(100);
  });

  it('bounds mounted slice to a small window even on a 50,000-track queue', () => {
    const bigItems: QueueItem[] = Array.from({ length: 50_000 }, (_, i) => ({
      id: `id-${i}`,
      track_id: i,
      title: `Track ${i}`,
      artist: 'Artist',
      album: null,
      uri: `/music/${i}.flac`,
      duration_ms: 180_000,
    }));

    const scrollEl = document.createElement('div');
    Object.defineProperty(scrollEl, 'clientHeight', { value: 512, configurable: true });
    let scrollTopVal = 0;
    Object.defineProperty(scrollEl, 'scrollTop', {
      get: () => scrollTopVal,
      set: (v: number) => { scrollTopVal = v; },
      configurable: true,
    });
    scrollEl.scrollTo = (opts?: ScrollToOptions | number) => {
      if (typeof opts === 'object' && opts?.top !== undefined) {
        scrollTopVal = opts.top;
      }
    };

    const containerRef = { current: scrollEl };
    const { result } = renderHook(() =>
      useQueueVirtualScroll({
        queue: makeQueue(bigItems, { current_index: 25_000 }),
        searchQuery: '',
        viewMode: 'queue',
        compactMode: false,
        containerRef,
      }),
    );

    expect(result.current.displayCount).toBe(50_000);
    expect(result.current.endIndex - result.current.startIndex).toBeLessThan(30);
    expect(result.current.currentVisibility).toBe('below');

    act(() => {
      result.current.scrollToDisplayIndex(25_000, 'center');
    });
    expect(scrollTopVal).toBeGreaterThan(1_000_000);
  });
});

describe('useQueueVirtualScroll with a larger font', () => {
  it('grows the stride by the extra pixels of each text line', () => {
    localStorage.setItem(FONT_SIZE_KEY, '19');
    const render = (compactMode: boolean) =>
      renderHook(() =>
        useQueueVirtualScroll({
          queue: makeQueue([]),
          searchQuery: '',
          viewMode: 'queue',
          compactMode,
          containerRef: { current: null },
        }),
      ).result.current;

    expect(render(false).rowStride).toBe(QUEUE_ROW_STRIDE_NORMAL + 6);
    expect(render(true).rowStride).toBe(QUEUE_ROW_STRIDE_COMPACT + 3);
    localStorage.removeItem(FONT_SIZE_KEY);
  });
});
