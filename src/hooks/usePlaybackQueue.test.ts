import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePlaybackQueue } from './usePlaybackQueue';
import { DEFAULT_QUEUE_COLUMNS } from '../types/queue';
import { invokeMock } from '../test/ipcMock';

beforeEach(() => {
  invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
    if (cmd === 'get_queue') {
      return {
        items: [
          {
            id: 'item-1',
            track_id: 1,
            uri: '/music/track1.flac',
            title: 'Track 1',
            artist: 'Artist 1',
            album: 'Album 1',
            duration_ms: 180000,
          },
          {
            id: 'item-2',
            track_id: 2,
            uri: '/music/track2.flac',
            title: 'Track 2',
            artist: 'Artist 2',
            album: 'Album 2',
            duration_ms: 210000,
          },
        ],
        current_index: 0,
        loop_mode: 'None',
        shuffle: false,
        shuffle_order: [],
        shuffle_cursor: 0,
        items_revision: 5,
      };
    }
    if (cmd === 'play_queue_index') {
      const { index } = (args as { index: number }) || { index: 0 };
      return {
        id: `item-${index + 1}`,
        track_id: index + 1,
        uri: `/music/track${index + 1}.flac`,
        title: `Track ${index + 1}`,
        artist: `Artist ${index + 1}`,
        album: `Album ${index + 1}`,
        duration_ms: 180000,
      };
    }
    if (cmd === 'remove_from_queue' || cmd === 'remove_queue_items') {
      return { items_revision: 6, current_index: 0, shuffle_cursor: 0, item_count: 1 };
    }
    if (cmd === 'reorder_queue' || cmd === 'move_queue_items') {
      return { items_revision: 6, current_index: 1, shuffle_cursor: 0, item_count: 2 };
    }
    return null;
  });
});

describe('usePlaybackQueue hook', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('initializes with default state and default columns', () => {
    const { result } = renderHook(() => usePlaybackQueue());

    expect(result.current.isQueueOpen).toBe(false);
    expect(result.current.queue.items).toEqual([]);
    expect(result.current.queueColumns).toEqual(DEFAULT_QUEUE_COLUMNS);
  });

  it('refreshes queue and populates items from Tauri backend', async () => {
    const { result } = renderHook(() => usePlaybackQueue());

    await act(async () => {
      await result.current.refreshQueue();
    });

    expect(result.current.queue.items.length).toBe(2);
    expect(result.current.queue.items[0].title).toBe('Track 1');
    expect(result.current.queue.current_index).toBe(0);
    expect(result.current.queue.items_revision).toBe(5);
  });

  it('toggles column visibility and persists change in localStorage', () => {
    const { result } = renderHook(() => usePlaybackQueue());

    expect(result.current.queueColumns.showPath).toBe(false);

    act(() => {
      result.current.toggleColumn('showPath');
    });

    expect(result.current.queueColumns.showPath).toBe(true);

    const stored = JSON.parse(localStorage.getItem('auralune_queue_columns_v1') || '{}');
    expect(stored.showPath).toBe(true);
  });

  it('notifies on track selected when playing queue index without refetching full queue', async () => {
    const onTrackSelected = vi.fn();
    const { result } = renderHook(() => usePlaybackQueue({ onTrackSelected }));

    await act(async () => {
      await result.current.refreshQueue();
    });
    invokeMock.mockClear();

    await act(async () => {
      await result.current.playQueueIndex(1);
    });

    expect(onTrackSelected).toHaveBeenCalledWith({
      uri: '/music/track2.flac',
      trackId: 2,
      title: 'Track 2',
    });
    expect(invokeMock).not.toHaveBeenCalledWith('get_queue');
  });

  it('guards against negative index playback early', async () => {
    const onTrackSelected = vi.fn();
    const { result } = renderHook(() => usePlaybackQueue({ onTrackSelected }));

    let res: unknown;
    await act(async () => {
      res = await result.current.playQueueIndex(-1);
    });

    expect(res).toBeNull();
    expect(onTrackSelected).not.toHaveBeenCalled();
  });

  it('optimistically reorders and removes items without full-queue get_queue round-trip', async () => {
    const { result } = renderHook(() => usePlaybackQueue());

    await act(async () => {
      await result.current.refreshQueue();
    });
    invokeMock.mockClear();

    await act(async () => {
      await result.current.moveQueueItem(0, 1);
    });

    expect(invokeMock).toHaveBeenCalledWith('reorder_queue', { fromIdx: 0, toIdx: 1 });
    expect(invokeMock).not.toHaveBeenCalledWith('get_queue');
    expect(result.current.queue.items.map((i) => i.id)).toEqual(['item-2', 'item-1']);
    expect(result.current.queue.items_revision).toBe(6);

    await act(async () => {
      await result.current.removeQueueItems(['item-2']);
    });

    expect(invokeMock).toHaveBeenCalledWith('remove_queue_items', { ids: ['item-2'] });
    expect(invokeMock).not.toHaveBeenCalledWith('get_queue');
    expect(result.current.queue.items.map((i) => i.id)).toEqual(['item-1']);
  });

  it('syncs current_index from status in O(1) when items_revision matches, and refetches only when revision differs', async () => {
    const { result } = renderHook(() => usePlaybackQueue());

    await act(async () => {
      await result.current.refreshQueue();
    });
    invokeMock.mockClear();

    act(() => {
      result.current.syncQueueFromStatus({
        currentIndex: 1,
        itemsRevision: 5,
      });
    });

    expect(result.current.queue.current_index).toBe(1);
    expect(invokeMock).not.toHaveBeenCalledWith('get_queue');

    await act(async () => {
      result.current.syncQueueFromStatus({
        currentIndex: 0,
        itemsRevision: 99,
      });
    });

    expect(invokeMock).toHaveBeenCalledWith('get_queue');
  });

  it('adds multiple queue items in a single batch IPC command', async () => {
    const { result } = renderHook(() => usePlaybackQueue());
    invokeMock.mockClear();

    const batch = [
      {
        id: 'b-1',
        track_id: 1,
        uri: '/music/1.flac',
        title: 'One',
        artist: 'A',
        album: null,
        duration_ms: 1000,
      },
      {
        id: 'b-2',
        track_id: 2,
        uri: '/music/2.flac',
        title: 'Two',
        artist: 'B',
        album: null,
        duration_ms: 2000,
      },
    ];
    await act(async () => {
      await result.current.addItemsToQueue(batch);
    });

    expect(invokeMock).toHaveBeenCalledWith('add_items_to_queue', { items: batch });
    expect(invokeMock).not.toHaveBeenCalledWith('add_to_queue', expect.anything());
  });
});
