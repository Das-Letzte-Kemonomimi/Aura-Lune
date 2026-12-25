import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePlaybackQueue } from './usePlaybackQueue';
import { invokeMock } from '../test/ipcMock';
import { getTranslations } from '../i18n';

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

  it('keeps every action stable when the queue changes', async () => {
    const onNotify = vi.fn();
    const { result } = renderHook(() => usePlaybackQueue({ onNotify }));
    await act(() => result.current.refreshQueue());
    const actions = () =>
      Object.fromEntries(Object.entries(result.current).filter(([, value]) => typeof value === 'function'));
    const before = actions();

    act(() => result.current.setQueue((prev) => ({ ...prev, current_index: 1, shuffle_cursor: 1, items_revision: 6 })));

    const after = actions();
    const changed = Object.keys(before).filter((name) => before[name] !== after[name]);
    expect(changed).toEqual([]);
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

  it('fetches the queue again when the clicked track is gone', async () => {
    const onNotify = vi.fn();
    const onTrackSelected = vi.fn();
    const { result } = renderHook(() => usePlaybackQueue({ onNotify, onTrackSelected }));
    await act(() => result.current.refreshQueue());
    const [first, removed] = result.current.queue.items;
    invokeMock.mockClear();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'play_queue_index') {
        throw { code: 'not_found', message: 'This track is no longer in the queue' };
      }
      if (cmd === 'get_queue') return { ...result.current.queue, items: [first], current_index: 0, items_revision: 6 };
      return null;
    });

    let played: unknown;
    await act(async () => {
      played = await result.current.playQueueIndex(1, removed);
    });

    expect(played).toBeNull();
    expect(invokeMock).toHaveBeenCalledWith('get_queue');
    expect(result.current.queue.items.map((i) => i.id)).toEqual(['item-1']);
    expect(result.current.queue.current_index).toBe(0);
    expect(onTrackSelected).not.toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith(
      expect.stringContaining('This track is no longer in the queue'),
      true,
      undefined,
    );
  });

  it.each(['error', 'null'])('keeps the playing row when a click ends in %s and the queue cannot be fetched', async (outcome) => {
    const { result } = renderHook(() => usePlaybackQueue());
    await act(() => result.current.refreshQueue());
    invokeMock.mockClear();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_queue' || outcome === 'error') throw { code: 'not_found', message: 'gone' };
      return null;
    });

    await act(async () => {
      await result.current.playQueueIndex(1);
    });

    expect(invokeMock).toHaveBeenCalledWith('get_queue');
    expect(result.current.queue.current_index).toBe(0);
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

  it('leaves no row current when the playing row is removed, and takes the real order for "play next" then', async () => {
    const { result } = renderHook(() => usePlaybackQueue());

    await act(async () => {
      await result.current.refreshQueue();
    });
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'remove_from_queue') return { items_revision: 6, current_index: null, shuffle_cursor: 0, item_count: 1 };
      if (cmd === 'add_next_to_queue') return { items_revision: 7, current_index: null, shuffle_cursor: 0, item_count: 2 };
      return null;
    });

    await act(async () => {
      await result.current.removeFromQueue('item-1');
    });
    expect(result.current.queue.items.map((i) => i.id)).toEqual(['item-2']);
    expect(result.current.queue.current_index).toBeNull();

    invokeMock.mockClear();
    await act(async () => {
      await result.current.addNextToQueue({
        id: 'item-3',
        track_id: 3,
        uri: '/music/track3.flac',
        title: 'Track 3',
        artist: 'Artist 3',
        album: null,
        duration_ms: 1000,
      });
    });
    expect(invokeMock).toHaveBeenCalledWith('get_queue');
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

describe('usePlaybackQueue undo', () => {
  const rows = ['item-1', 'item-2', 'item-3'].map((id, i) => ({
    id,
    track_id: i + 1,
    uri: `/music/${id}.flac`,
    title: id,
    artist: 'Artist',
    album: null,
    duration_ms: 1000,
  }));
  let revision = 5;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    revision = 5;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_queue') {
        return { items: rows, current_index: 1, loop_mode: 'None', shuffle: false, shuffle_order: [], shuffle_cursor: 0, items_revision: revision };
      }
      if (cmd === 'clear_queue' || cmd === 'remove_from_queue' || cmd === 'remove_queue_items') {
        revision += 1;
        return { items_revision: revision, current_index: null, shuffle_cursor: 0, item_count: 0 };
      }
      if (cmd === 'add_to_queue') {
        revision += 1;
        return { items_revision: revision, current_index: null, shuffle_cursor: 0, item_count: 1 };
      }
      if (cmd === 'restore_queue_items') {
        revision += 1;
        return { items_revision: revision, current_index: 1, shuffle_cursor: 0, item_count: 3 };
      }
      return null;
    });
  });

  async function setup() {
    const notices: { message: string; isError?: boolean; action?: { label: string; onClick: () => void } }[] = [];
    const hook = renderHook(() =>
      usePlaybackQueue({ onNotify: (message, isError, action) => notices.push({ message, isError, action }) }),
    );
    await act(async () => {
      await hook.result.current.refreshQueue();
    });
    return { ...hook, notices };
  }

  it('offers Undo after Clear queue and puts every row back', async () => {
    const { result, notices } = await setup();

    await act(async () => {
      await result.current.clearQueue();
    });
    const toast = notices.at(-1);
    expect(toast?.action?.label).toBe(getTranslations('en').queue.undo);

    invokeMock.mockClear();
    await act(async () => {
      toast?.action?.onClick();
    });

    expect(invokeMock).toHaveBeenCalledWith('restore_queue_items', { items: rows });
    expect(result.current.queue.items.map((i) => i.id)).toEqual(['item-1', 'item-2', 'item-3']);
  });

  it('offers Undo after removing rows from the queue', async () => {
    const { result, notices } = await setup();

    await act(async () => {
      await result.current.removeFromQueue('item-2');
    });
    const single = notices.at(-1);
    expect(single?.action).toBeDefined();
    await act(async () => {
      single?.action?.onClick();
    });
    expect(invokeMock).toHaveBeenCalledWith('restore_queue_items', { items: rows });

    await act(async () => {
      await result.current.removeQueueItems(['item-1', 'item-3']);
    });
    expect(notices.at(-1)?.action).toBeDefined();
  });

  it('refuses to undo once the queue changed, so newer additions are not dropped', async () => {
    const { result, notices } = await setup();
    await act(async () => {
      await result.current.clearQueue();
    });
    const toast = notices.at(-1);
    // Something else changed the queue after the clear.
    await act(async () => {
      await result.current.addToQueue(rows[0]);
    });
    invokeMock.mockClear();

    await act(async () => {
      toast?.action?.onClick();
    });

    expect(invokeMock).not.toHaveBeenCalledWith('restore_queue_items', expect.anything());
    expect(notices.at(-1)?.message).toBe(getTranslations('en').queue.undoUnavailable);
    expect(notices.at(-1)?.isError).toBe(true);
  });

  it('offers no Undo when there was nothing to remove', async () => {
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === 'get_queue'
        ? { items: [], current_index: null, loop_mode: 'None', shuffle: false, shuffle_order: [], shuffle_cursor: 0, items_revision: 1 }
        : { items_revision: 2, current_index: null, shuffle_cursor: 0, item_count: 0 },
    );
    const { result, notices } = await setup();
    await act(async () => {
      await result.current.clearQueue();
    });
    expect(notices.at(-1)?.action).toBeUndefined();
  });
});
