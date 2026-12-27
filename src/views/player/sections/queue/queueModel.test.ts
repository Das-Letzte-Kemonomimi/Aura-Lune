// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { PlaybackQueue, QueueItem } from '../../../../types/queue';
import {
  applyOptimisticMoveItem,
  applyOptimisticMoveItems,
  applyOptimisticMoveShuffleItems,
  applyOptimisticRemoveIds,
  buildQueueSearchIndex,
  buildShufflePositionLookup,
  computeQueueDurationStats,
  computeRangeSelection,
  resolveDisplayIndices,
  findDisplayedRow,
  followQueueRow,
} from './queueModel';

function makeItems(n: number): QueueItem[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `q-${i}`,
    track_id: i + 1,
    uri: `file:///music/track-${i}.flac`,
    title: `Song ${i}`,
    artist: i % 2 === 0 ? 'Even Artist' : 'Odd Artist',
    album: `Album ${Math.floor(i / 10)}`,
    duration_ms: 100_000 + i * 1000,
  }));
}

function makeQueue(n: number, overrides: Partial<PlaybackQueue> = {}): PlaybackQueue {
  return {
    items: makeItems(n),
    current_index: n > 0 ? 0 : null,
    loop_mode: 'None',
    shuffle: false,
    shuffle_order: [],
    shuffle_cursor: 0,
    items_revision: 1,
    ...overrides,
  };
}

describe('queueModel', () => {
  it('computes total and upcoming duration stats in sequential and shuffle modes', () => {
    const q = makeQueue(4, { current_index: 1 });
    // durations: 100s, 101s, 102s, 103s => total 406s; upcoming (idx 2, 3) => 205s
    const seq = computeQueueDurationStats(q.items, q.current_index, false, [], 0);
    expect(seq.totalDurationMs).toBe(406_000);
    expect(seq.remainingCount).toBe(2);
    expect(seq.remainingDurationMs).toBe(205_000);

    // Shuffle: cursor at 1 -> remaining are shuffleOrder[2], shuffleOrder[3] = indices 0, 3 => 100s + 103s = 203s
    const shuf = computeQueueDurationStats(q.items, 1, true, [2, 1, 0, 3], 1);
    expect(shuf.remainingCount).toBe(2);
    expect(shuf.remainingDurationMs).toBe(203_000);
  });

  it('uses zero-allocation identity fast-path when showing unfiltered queue order', () => {
    const items = makeItems(5);
    const searchIndex = buildQueueSearchIndex(items);
    const display = resolveDisplayIndices(items, searchIndex, '   ', 'queue', 0, false, [], 0);
    expect(display).toBeNull();
  });

  it('projects full shuffle order in queue view mode and filters it without jumping', () => {
    const items = makeItems(5);
    const searchIndex = buildQueueSearchIndex(items);
    const display = resolveDisplayIndices(items, searchIndex, '', 'queue', 2, true, [1, 2, 4, 0, 3], 1);
    expect(display).toEqual([1, 2, 4, 0, 3]);

    const filtered = resolveDisplayIndices(items, searchIndex, 'song 4', 'queue', 2, true, [1, 2, 4, 0, 3], 1);
    expect(filtered).toEqual([4]);

    const positions = buildShufflePositionLookup(items.length, true, [1, 2, 4, 0, 3]);
    expect(positions).not.toBeNull();
    expect(positions![1]).toBe(0);
    expect(positions![0]).toBe(3);
  });

  it('projects Up Next in effective shuffle order and filters it', () => {
    const items = makeItems(5);
    const searchIndex = buildQueueSearchIndex(items);
    const display = resolveDisplayIndices(items, searchIndex, '', 'upNext', 2, true, [1, 2, 4, 0, 3], 1);
    expect(display).toEqual([2, 4, 0, 3]);

    const filtered = resolveDisplayIndices(items, searchIndex, 'song 4', 'upNext', 2, true, [1, 2, 4, 0, 3], 1);
    expect(filtered).toEqual([4]);
  });

  it('computes range selections across display indices', () => {
    const items = makeItems(6);
    const sel = computeRangeSelection(new Set(['q-0']), items, [5, 3, 1, 0], 1, 3, true);
    expect(Array.from(sel).sort()).toEqual(['q-0', 'q-1', 'q-3']);

    const replaced = computeRangeSelection(new Set(['q-5']), items, null, 2, 4, false);
    expect(Array.from(replaced).sort()).toEqual(['q-2', 'q-3', 'q-4']);
  });

  it('optimistically removes multiple IDs and updates current_index & shuffle_order', () => {
    const q = makeQueue(5, {
      current_index: 2,
      shuffle: true,
      shuffle_order: [2, 0, 4, 1, 3],
      shuffle_cursor: 0,
    });
    const next = applyOptimisticRemoveIds(q, new Set(['q-2', 'q-0']));
    expect(next.items.map((it) => it.id)).toEqual(['q-1', 'q-3', 'q-4']);
    // q-2 keeps playing outside the rows: no row is current
    expect(next.current_index).toBeNull();
    expect(next.shuffle_order).toEqual([2, 0, 1]);
  });

  it('keeps the playing row current when only other rows are removed', () => {
    const q = makeQueue(5, { current_index: 2 });
    const next = applyOptimisticRemoveIds(q, new Set(['q-0', 'q-4']));
    expect(next.items.map((it) => it.id)).toEqual(['q-1', 'q-2', 'q-3']);
    expect(next.current_index).toBe(1);
  });

  it('leaves no current row when the playing last row is removed', () => {
    const q = makeQueue(3, { current_index: 2 });
    expect(applyOptimisticRemoveIds(q, new Set(['q-2'])).current_index).toBeNull();
  });

  it('optimistically moves single and batch items matching Rust semantics', () => {
    const q = makeQueue(5, { current_index: 2 });
    const single = applyOptimisticMoveItem(q, 0, 3);
    expect(single.items.map((it) => it.id)).toEqual(['q-1', 'q-2', 'q-3', 'q-0', 'q-4']);
    expect(single.current_index).toBe(1);

    // Move [0, 3] right after current_index (slot 3)
    const batch = applyOptimisticMoveItems(q, [0, 3], 3);
    expect(batch.items.map((it) => it.id)).toEqual(['q-1', 'q-2', 'q-0', 'q-3', 'q-4']);
    expect(batch.current_index).toBe(1);
  });

  it('optimistically reorders shuffle_order positions and realigns shuffle_cursor', () => {
    const q = makeQueue(5, {
      current_index: 3,
      shuffle: true,
      shuffle_order: [1, 3, 0, 4, 2],
      shuffle_cursor: 1,
    });
    const next = applyOptimisticMoveShuffleItems(q, [4, 0], 2);
    expect(next.items.map((it) => it.id)).toEqual(q.items.map((it) => it.id));
    expect(next.shuffle_order).toEqual([3, 1, 2, 0, 4]);
    expect(next.current_index).toBe(3);
    expect(next.shuffle_cursor).toBe(0);
  });

  it('handles 50,000-track indexing and search quickly without blowing up', () => {
    const items = makeItems(50_000);
    const searchIndex = buildQueueSearchIndex(items);
    const filtered = resolveDisplayIndices(items, searchIndex, 'song 49999', 'queue', 0, false, [], 0);
    expect(filtered).toEqual([49_999]);
  });
});

describe('remembered queue rows', () => {
  const list = (...ids: string[]) =>
    ids.map((id) => ({ id, track_id: null, uri: 'x', title: '', artist: '', album: null, duration_ms: 0 }));

  it('finds a row in display order and prefers the nearest of equal ids', () => {
    const items = list('a', 'b', 'c', 'a');
    expect(findDisplayedRow({ id: 'b', displayIdx: 0 }, items, [2, 3, 1])).toBe(2);
    expect(findDisplayedRow({ id: 'a', displayIdx: 2 }, items, null)).toBe(3);
    expect(findDisplayedRow({ id: 'a', displayIdx: 99 }, items, null)).toBe(3);
    expect(findDisplayedRow({ id: 'x', displayIdx: 1 }, items, null)).toBe(-1);
  });

  it('takes the nearest row when the item is gone, and keeps the row while the list is empty', () => {
    const row = { id: 'c', displayIdx: 2 };
    expect(followQueueRow(row, list('a', 'b', 'c'), null)).toBe(row);
    expect(followQueueRow(row, list('a', 'b', 'd', 'e'), null)).toEqual({ id: 'd', displayIdx: 2 });
    expect(followQueueRow(row, list('a', 'b'), null)).toEqual({ id: 'b', displayIdx: 1 });
    expect(followQueueRow(row, [], null)).toBe(row);
  });
});
