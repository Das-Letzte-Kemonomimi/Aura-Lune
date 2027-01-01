import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePlaybackQueue, type UsePlaybackQueueOptions } from './usePlaybackQueue';
import { invokeMock } from '../test/ipcMock';
import { getTranslations } from '../i18n';
import type { TrackRecord } from '../types/library';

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

const track3 = { id: 3, path: '/music/track3.flac', title: 'Track 3', artist: 'Artist 3', album_id: null } as TrackRecord;

function renderQueue(overrides: Partial<UsePlaybackQueueOptions> = {}) {
  const options: UsePlaybackQueueOptions = {
    onTrackSelected: vi.fn(),
    albums: [],
    onPlaylistSaved: vi.fn().mockResolvedValue(undefined),
    showMessage: vi.fn(),
    loc: getTranslations('en'),
    ...overrides,
  };
  return renderHook(() => usePlaybackQueue(options));
}

describe('usePlaybackQueue hook', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('refreshes queue and populates items from Tauri backend', async () => {
    const { result } = renderQueue();

    await act(async () => {
      await result.current.refreshQueue();
    });

    expect(result.current.queue.items.length).toBe(2);
    expect(result.current.queue.items[0].title).toBe('Track 1');
    expect(result.current.queue.current_index).toBe(0);
    expect(result.current.queue.items_revision).toBe(5);
  });

  it('keeps every action stable when the queue changes', async () => {
    const { result } = renderQueue();
    await act(() => result.current.refreshQueue());
    const actions = () =>
      Object.fromEntries(Object.entries(result.current).filter(([, value]) => typeof value === 'function'));
    const before = actions();

    act(() => result.current.syncQueueFromStatus({ current_index: 1, shuffle_cursor: 1 }));
    expect(result.current.queue.current_index).toBe(1);

    const after = actions();
    const changed = Object.keys(before).filter((name) => before[name] !== after[name]);
    expect(changed).toEqual([]);
  });

  it('notifies on track selected when playing queue index without refetching full queue', async () => {
    const onTrackSelected = vi.fn();
    const { result } = renderQueue({ onTrackSelected });

    await act(async () => {
      await result.current.refreshQueue();
    });
    invokeMock.mockClear();

    await act(async () => {
      await result.current.playQueueIndex(1);
    });

    expect(onTrackSelected).toHaveBeenCalledWith(
      expect.objectContaining({ uri: '/music/track2.flac', track_id: 2, title: 'Track 2' }),
    );
    expect(invokeMock).not.toHaveBeenCalledWith('get_queue');
  });

  it('fetches the queue again when the clicked track is gone', async () => {
    const showMessage = vi.fn();
    const onTrackSelected = vi.fn();
    const { result } = renderQueue({ showMessage, onTrackSelected });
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
    expect(showMessage).toHaveBeenCalledWith(
      expect.stringContaining('This track is no longer in the queue'),
      true,
    );
  });

  it.each(['error', 'null'])('keeps the playing row when a click ends in %s and the queue cannot be fetched', async (outcome) => {
    const { result } = renderQueue();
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
    const { result } = renderQueue({ onTrackSelected });

    let res: unknown;
    await act(async () => {
      res = await result.current.playQueueIndex(-1);
    });

    expect(res).toBeNull();
    expect(onTrackSelected).not.toHaveBeenCalled();
  });

  it('optimistically reorders and removes items without full-queue get_queue round-trip', async () => {
    const { result } = renderQueue();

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
    const { result } = renderQueue();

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
      await result.current.addTrackNextToQueue(track3);
    });
    expect(invokeMock).toHaveBeenCalledWith('get_queue');
  });

  it('syncs current_index from status in O(1) when items_revision matches, and refetches only when revision differs', async () => {
    const { result } = renderQueue();

    await act(async () => {
      await result.current.refreshQueue();
    });
    invokeMock.mockClear();

    act(() => {
      result.current.syncQueueFromStatus({
        current_index: 1,
        items_revision: 5,
      });
    });

    expect(result.current.queue.current_index).toBe(1);
    expect(invokeMock).not.toHaveBeenCalledWith('get_queue');

    await act(async () => {
      result.current.syncQueueFromStatus({
        current_index: 0,
        items_revision: 99,
      });
    });

    expect(invokeMock).toHaveBeenCalledWith('get_queue');
  });

  it('adds multiple queue items in a single batch IPC command', async () => {
    const { result } = renderQueue();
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

describe('usePlaybackQueue with several edits at once', () => {
  it('shows both songs that were added before the first one was confirmed', async () => {
    const { result } = renderQueue();
    await act(() => result.current.refreshQueue());
    let confirm = () => {};
    const confirmed = new Promise<void>((resolve) => (confirm = resolve));
    let itemCount = 2;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd !== 'add_to_queue') return null;
      const ack = { items_revision: 4 + itemCount, current_index: 0, shuffle_cursor: 0, item_count: ++itemCount };
      await confirmed;
      return ack;
    });

    act(() => {
      void result.current.addTrackToQueue(track3);
      void result.current.addTrackToQueue({ ...track3, id: 4, title: 'Track 4' });
    });
    expect(result.current.queue.items.map((item) => item.title)).toEqual(['Track 1', 'Track 2', 'Track 3', 'Track 4']);

    await act(async () => confirm());
    expect(result.current.queue.items).toHaveLength(4);
    expect(result.current.queue.items_revision).toBe(7);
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
    const hook = renderQueue({
      showMessage: (message, isError, action) => notices.push({ message, isError, action }),
    });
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
      await result.current.addTrackToQueue(track3);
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

describe('usePlaybackQueue reloads that overlap an edit', () => {
  const row = (id: string) => ({ id, track_id: null, uri: id, title: id, artist: '', album: null, duration_ms: 1 });
  /** The backend: rows and revision as of now, and get_queue replies that wait for `release`. */
  let backend: { ids: string[]; revision: number };
  let waiting: (() => void)[];
  let hold: boolean;
  let holdEdit: Promise<void> | null;
  let failEdit: boolean;
  let reloads: number;

  beforeEach(() => {
    vi.clearAllMocks();
    backend = { ids: ['a', 'b', 'c'], revision: 1 };
    waiting = [];
    hold = false;
    holdEdit = null;
    failEdit = false;
    reloads = 0;
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'get_queue') {
        reloads += 1;
        const reply = {
          items: backend.ids.map(row),
          current_index: 0,
          loop_mode: 'None',
          shuffle: false,
          shuffle_order: [],
          shuffle_cursor: 0,
          items_revision: backend.revision,
        };
        if (hold) await new Promise<void>((resolve) => waiting.push(resolve));
        return reply;
      }
      if (cmd !== 'reorder_queue') return null;
      if (failEdit) {
        await holdEdit;
        throw new Error('refused');
      }
      const { fromIdx, toIdx } = args as { fromIdx: number; toIdx: number };
      const [moved] = backend.ids.splice(fromIdx, 1);
      backend.ids.splice(toIdx, 0, moved);
      backend.revision += 1;
      const ack = { items_revision: backend.revision, current_index: 0, shuffle_cursor: 0, item_count: backend.ids.length };
      await holdEdit;
      return ack;
    });
  });

  async function setup() {
    const hook = renderQueue();
    await act(() => hook.result.current.refreshQueue());
    reloads = 0;
    return { ...hook, ids: () => hook.result.current.queue.items.map((i) => i.id) };
  }

  it('drops the older reply when it arrives while the edit is pending, and reloads after the edit', async () => {
    const { result, ids } = await setup();
    let finishEdit = () => {};
    holdEdit = new Promise((resolve) => (finishEdit = resolve));
    hold = true;
    act(() => void result.current.refreshQueue());
    act(() => void result.current.moveQueueItem(2, 0));
    hold = false;
    await act(async () => waiting[0]());
    expect(ids()).toEqual(['c', 'a', 'b']);
    expect(reloads).toBe(1);

    await act(async () => finishEdit());
    expect(ids()).toEqual(['c', 'a', 'b']);
    expect(reloads).toBe(2);
  });

  it('drops the older reply when it arrives after the edit was confirmed, and reloads once', async () => {
    const { result, ids } = await setup();
    hold = true;
    act(() => void result.current.refreshQueue());
    await act(() => result.current.moveQueueItem(2, 0));
    hold = false;
    await act(async () => waiting[0]());
    expect(ids()).toEqual(['c', 'a', 'b']);
    expect(result.current.queue.items_revision).toBe(2);
    expect(reloads).toBe(2);
  });

  it('still shows rows added by the reload when the overlapping edit fails', async () => {
    const { result, ids } = await setup();
    backend = { ids: ['a', 'b', 'c', 'd'], revision: 2 };
    failEdit = true;
    hold = true;
    act(() => void result.current.refreshQueue());
    await act(async () => {
      const edit = result.current.moveQueueItem(2, 0);
      hold = false;
      waiting[0]();
      await edit;
    });
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('does not lose a reload that arrived before the edit failed', async () => {
    const { result, ids } = await setup();
    let finishEdit = () => {};
    holdEdit = new Promise((resolve) => (finishEdit = resolve));
    failEdit = true;
    act(() => void result.current.moveQueueItem(2, 0));
    backend = { ids: ['a', 'b', 'c', 'd'], revision: 2 };
    await act(() => result.current.refreshQueue());
    await act(async () => finishEdit());
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('asks again on the next status when the reload after an edit failed', async () => {
    const { result, ids } = await setup();
    hold = true;
    act(() => void result.current.refreshQueue());
    await act(() => result.current.moveQueueItem(2, 0));
    const working = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async () => {
      throw new Error('busy');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await act(async () => waiting[0]());
    warn.mockRestore();

    hold = false;
    invokeMock.mockImplementation(working);
    backend.ids = ['c', 'b', 'a'];
    await act(async () => result.current.syncQueueFromStatus({ items_revision: 2 }));
    expect(ids()).toEqual(['c', 'b', 'a']);
  });

  it('does not put an older shuffle order over a newer move', async () => {
    const { result } = await setup();
    let sendOrder = () => {};
    const working = invokeMock.getMockImplementation()!;
    const shuffled = { ...result.current.queue, shuffle: true, shuffle_order: [0, 1, 2] };
    invokeMock.mockResolvedValueOnce(shuffled);
    await act(() => result.current.refreshQueue());
    invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'get_queue_shuffle_order') {
        await new Promise<void>((resolve) => (sendOrder = resolve));
        return { shuffle_order: [0, 1, 2], shuffle_cursor: 0, items_revision: 1 };
      }
      if (cmd === 'move_shuffle_items') {
        return { items_revision: 2, current_index: 0, shuffle_cursor: 0, item_count: 3 };
      }
      if (cmd === 'get_queue') {
        const queue = (await working(cmd, args)) as object;
        return { ...queue, shuffle: true, shuffle_order: [0, 2, 1], items_revision: 2 };
      }
      return working(cmd, args);
    });
    act(() => void result.current.refreshShuffleOrder());
    let move: Promise<void> | undefined;
    act(() => void (move = result.current.moveShuffleItems([2], 1)));
    await act(async () => {
      sendOrder();
      await move;
    });
    expect(result.current.queue.shuffle_order).toEqual([0, 2, 1]);
  });
});
