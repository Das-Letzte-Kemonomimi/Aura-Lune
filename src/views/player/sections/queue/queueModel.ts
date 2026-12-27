import type { PlaybackQueue, QueueItem } from '../../../../types/queue';

export type QueueViewMode = 'queue' | 'upNext';

export interface QueueDurationStats {
  totalDurationMs: number;
  remainingCount: number;
  remainingDurationMs: number;
}

/**
 * Computes total and upcoming (after current) track count & duration in a single pass.
 * When shuffle is active and `shuffleOrder` covers the queue, remaining tracks follow `shuffleOrder`.
 */
export function computeQueueDurationStats(
  items: readonly QueueItem[],
  currentIndex: number | null,
  shuffle: boolean,
  shuffleOrder: readonly number[],
  shuffleCursor: number,
): QueueDurationStats {
  let totalDurationMs = 0;
  for (let i = 0; i < items.length; i += 1) {
    totalDurationMs += items[i].duration_ms || 0;
  }

  if (items.length === 0) {
    return { totalDurationMs: 0, remainingCount: 0, remainingDurationMs: 0 };
  }

  if (shuffle && shuffleOrder.length === items.length) {
    const start = Math.min(shuffleOrder.length, Math.max(0, shuffleCursor + 1));
    let remainingDurationMs = 0;
    for (let i = start; i < shuffleOrder.length; i += 1) {
      const idx = shuffleOrder[i];
      if (idx >= 0 && idx < items.length) {
        remainingDurationMs += items[idx].duration_ms || 0;
      }
    }
    return {
      totalDurationMs,
      remainingCount: shuffleOrder.length - start,
      remainingDurationMs,
    };
  }

  const startIdx = currentIndex !== null && currentIndex >= 0 ? Math.min(items.length, currentIndex + 1) : 0;
  let remainingDurationMs = 0;
  for (let i = startIdx; i < items.length; i += 1) {
    remainingDurationMs += items[i].duration_ms || 0;
  }
  return {
    totalDurationMs,
    remainingCount: items.length - startIdx,
    remainingDurationMs,
  };
}

/** Builds a pre-lowercased haystack array once per `items` change for fast substring filtering. */
export function buildQueueSearchIndex(items: readonly QueueItem[]): string[] {
  const index = new Array<string>(items.length);
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    index[i] = `${it.title}\0${it.artist}\0${it.album ?? ''}\0${it.uri}`.toLowerCase();
  }
  return index;
}

/**
 * Maps each original queue index to its position in `shuffleOrder` so played-state lookups
 * stay O(1) even while search-filtering a 50k-track shuffled queue.
 */
export function buildShufflePositionLookup(
  itemCount: number,
  shuffle: boolean,
  shuffleOrder: readonly number[],
): Int32Array | null {
  if (!shuffle || itemCount === 0 || shuffleOrder.length !== itemCount) {
    return null;
  }
  const positions = new Int32Array(itemCount);
  positions.fill(-1);
  for (let pos = 0; pos < shuffleOrder.length; pos += 1) {
    const origIdx = shuffleOrder[pos];
    if (origIdx >= 0 && origIdx < itemCount) {
      positions[origIdx] = pos;
    }
  }
  return positions;
}

/**
 * Resolves the ordered list of original queue indices to display.
 *
 * Returns `null` when showing the full queue unfiltered in sequential order (`Queue Order`
 * without shuffle and empty search) so callers can index directly into `queue.items`
 * with zero allocation. When shuffle is active, projects the live `shuffleOrder`.
 */
export function resolveDisplayIndices(
  items: readonly QueueItem[],
  searchIndex: readonly string[],
  searchQuery: string,
  viewMode: QueueViewMode,
  currentIndex: number | null,
  shuffle: boolean,
  shuffleOrder: readonly number[],
  shuffleCursor: number,
): number[] | null {
  const q = searchQuery.trim().toLowerCase();
  const hasShuffleOrder = shuffle && shuffleOrder.length === items.length;
  const isDefaultOrder = viewMode === 'queue' && !hasShuffleOrder;

  if (isDefaultOrder && !q) {
    return null;
  }

  let baseOrder: number[] | null = null;

  if (viewMode === 'upNext') {
    if (hasShuffleOrder) {
      const start = Math.min(shuffleOrder.length, Math.max(0, shuffleCursor));
      baseOrder = [];
      for (let i = start; i < shuffleOrder.length; i += 1) {
        const idx = shuffleOrder[i];
        if (idx >= 0 && idx < items.length) {
          baseOrder.push(idx);
        }
      }
    } else {
      const start = currentIndex !== null && currentIndex >= 0 ? Math.min(items.length, currentIndex) : 0;
      baseOrder = new Array<number>(items.length - start);
      for (let i = start; i < items.length; i += 1) {
        baseOrder[i - start] = i;
      }
    }
  } else if (hasShuffleOrder) {
    baseOrder = [];
    for (let i = 0; i < shuffleOrder.length; i += 1) {
      const idx = shuffleOrder[i];
      if (idx >= 0 && idx < items.length) {
        baseOrder.push(idx);
      }
    }
  }

  if (!q) {
    return baseOrder;
  }

  const out: number[] = [];
  if (baseOrder) {
    for (let i = 0; i < baseOrder.length; i += 1) {
      const originalIdx = baseOrder[i];
      if (searchIndex[originalIdx]?.includes(q)) {
        out.push(originalIdx);
      }
    }
  } else {
    for (let i = 0; i < items.length; i += 1) {
      if (searchIndex[i]?.includes(q)) {
        out.push(i);
      }
    }
  }
  return out;
}

/** A remembered row: its queue item, and where it was shown last. */
export interface QueueRowRef {
  id: string;
  displayIdx: number;
}

/**
 * Where the row is shown now, or -1. Searches outwards from its last place, so a row that did not
 * move costs one comparison, and of two rows with the same id the nearest one wins.
 */
export function findDisplayedRow(
  row: QueueRowRef,
  items: readonly QueueItem[],
  displayIndices: readonly number[] | null,
): number {
  const count = displayIndices ? displayIndices.length : items.length;
  if (count === 0) return -1;
  const idAt = (d: number) => items[displayIndices ? displayIndices[d] : d]?.id;
  const start = Math.max(0, Math.min(count - 1, row.displayIdx));
  for (let up = start, down = start + 1; up >= 0 || down < count; up -= 1, down += 1) {
    if (up >= 0 && idAt(up) === row.id) return up;
    if (down < count && idAt(down) === row.id) return down;
  }
  return -1;
}

/** The remembered row in the current list; when its item is gone, the row now nearest to its place. */
export function followQueueRow<T extends QueueRowRef | null>(
  row: T,
  items: readonly QueueItem[],
  displayIndices: readonly number[] | null,
): T | QueueRowRef {
  const count = displayIndices ? displayIndices.length : items.length;
  if (row === null || count === 0) return row;
  const found = findDisplayedRow(row, items, displayIndices);
  if (found === row.displayIdx) return row;
  if (found >= 0) return { id: row.id, displayIdx: found };
  const displayIdx = Math.max(0, Math.min(count - 1, row.displayIdx));
  const item = items[displayIndices ? displayIndices[displayIdx] : displayIdx];
  return item ? { id: item.id, displayIdx } : row;
}

/** Computes an inclusive range selection across visible display order (works across virtualized rows). */
export function computeRangeSelection(
  baseSelection: ReadonlySet<string>,
  items: readonly QueueItem[],
  displayIndices: readonly number[] | null,
  anchorDisplayPos: number,
  targetDisplayPos: number,
  additive: boolean,
): Set<string> {
  const len = displayIndices ? displayIndices.length : items.length;
  if (len === 0) return new Set(baseSelection);
  const lo = Math.max(0, Math.min(anchorDisplayPos, targetDisplayPos));
  const hi = Math.min(len - 1, Math.max(anchorDisplayPos, targetDisplayPos));
  const next = additive ? new Set(baseSelection) : new Set<string>();
  for (let d = lo; d <= hi; d += 1) {
    const origIdx = displayIndices ? displayIndices[d] : d;
    const item = items[origIdx];
    if (item) next.add(item.id);
  }
  return next;
}

function alignShuffleCursor(
  shuffleOrder: readonly number[],
  currentIndex: number | null,
): number {
  if (currentIndex === null) return 0;
  const pos = shuffleOrder.indexOf(currentIndex);
  return pos >= 0 ? pos : 0;
}

/** Optimistically applies `remove_items` matching the Rust `PlaybackQueue::remove_items` semantics. */
export function applyOptimisticRemoveIds(queue: PlaybackQueue, ids: ReadonlySet<string>): PlaybackQueue {
  if (ids.size === 0 || queue.items.length === 0) return queue;
  const oldLen = queue.items.length;
  const oldToNew = new Array<number | null>(oldLen);
  const kept: QueueItem[] = [];

  for (let i = 0; i < oldLen; i += 1) {
    const item = queue.items[i];
    if (ids.has(item.id)) {
      oldToNew[i] = null;
    } else {
      oldToNew[i] = kept.length;
      kept.push(item);
    }
  }

  if (kept.length === oldLen) return queue;

  // The playing row may be removed: its song keeps playing outside the rows (the backend keeps it as
  // the current item), so no row is current until the queue moves on.
  const cur = queue.current_index;
  const nextCurrent = cur !== null && kept.length > 0 && cur < oldLen ? oldToNew[cur] : null;

  let nextShuffleOrder: number[] = [];
  let nextShuffleCursor = 0;
  if (queue.shuffle && queue.shuffle_order.length === oldLen) {
    for (let i = 0; i < queue.shuffle_order.length; i += 1) {
      const mapped = oldToNew[queue.shuffle_order[i]];
      if (mapped !== null) nextShuffleOrder.push(mapped);
    }
    nextShuffleCursor = alignShuffleCursor(nextShuffleOrder, nextCurrent);
  }

  return {
    ...queue,
    items: kept,
    current_index: nextCurrent,
    shuffle_order: nextShuffleOrder,
    shuffle_cursor: nextShuffleCursor,
  };
}

/** Optimistically applies `move_item` matching Rust `PlaybackQueue::move_item`. */
export function applyOptimisticMoveItem(queue: PlaybackQueue, fromIdx: number, toIdx: number): PlaybackQueue {
  const len = queue.items.length;
  if (fromIdx < 0 || toIdx < 0 || fromIdx >= len || toIdx >= len || fromIdx === toIdx) {
    return queue;
  }
  const items = queue.items.slice();
  const [moved] = items.splice(fromIdx, 1);
  items.splice(toIdx, 0, moved);

  let currentIndex = queue.current_index;
  if (currentIndex !== null) {
    if (currentIndex === fromIdx) {
      currentIndex = toIdx;
    } else if (fromIdx < currentIndex && toIdx >= currentIndex) {
      currentIndex -= 1;
    } else if (fromIdx > currentIndex && toIdx <= currentIndex) {
      currentIndex += 1;
    }
  }

  let shuffleOrder = queue.shuffle_order;
  let shuffleCursor = queue.shuffle_cursor;
  if (queue.shuffle && queue.shuffle_order.length === len) {
    shuffleOrder = queue.shuffle_order.map((idx) => {
      if (idx === fromIdx) return toIdx;
      if (fromIdx < toIdx && idx > fromIdx && idx <= toIdx) return idx - 1;
      if (fromIdx > toIdx && idx >= toIdx && idx < fromIdx) return idx + 1;
      return idx;
    });
    shuffleCursor = alignShuffleCursor(shuffleOrder, currentIndex);
  }

  return {
    ...queue,
    items,
    current_index: currentIndex,
    shuffle_order: shuffleOrder,
    shuffle_cursor: shuffleCursor,
  };
}

function partitionAndMove<T>(
  arr: readonly T[],
  fromIndices: readonly number[],
  insertSlot: number,
): { next: T[]; oldToNew: number[] } | null {
  const len = arr.length;
  if (len === 0 || fromIndices.length === 0) return null;

  const selected = new Uint8Array(len);
  let selectedCount = 0;
  for (let i = 0; i < fromIndices.length; i += 1) {
    const idx = fromIndices[i];
    if (idx >= 0 && idx < len && selected[idx] === 0) {
      selected[idx] = 1;
      selectedCount += 1;
    }
  }
  if (selectedCount === 0 || selectedCount === len) return null;

  const clampedSlot = Math.max(0, Math.min(len, insertSlot));
  let restBefore = 0;
  for (let i = 0; i < clampedSlot; i += 1) {
    if (selected[i] === 0) restBefore += 1;
  }

  const moving: T[] = [];
  const rest: T[] = [];
  const oldToNew = new Array<number>(len);

  for (let i = 0; i < len; i += 1) {
    if (selected[i] === 1) {
      oldToNew[i] = restBefore + moving.length;
      moving.push(arr[i]);
    } else {
      const posInRest = rest.length;
      oldToNew[i] = posInRest < restBefore ? posInRest : posInRest + selectedCount;
      rest.push(arr[i]);
    }
  }

  const next = [
    ...rest.slice(0, restBefore),
    ...moving,
    ...rest.slice(restBefore),
  ];
  return { next, oldToNew };
}

/** Optimistically applies `move_items` matching Rust `PlaybackQueue::move_items` (`insert_slot: 0..=len`). */
export function applyOptimisticMoveItems(
  queue: PlaybackQueue,
  fromIndices: readonly number[],
  insertSlot: number,
): PlaybackQueue {
  const len = queue.items.length;
  const moved = partitionAndMove(queue.items, fromIndices, insertSlot);
  if (!moved) return queue;

  const { next: nextItems, oldToNew } = moved;
  const nextCurrent = queue.current_index !== null ? oldToNew[queue.current_index] : null;
  let nextShuffleOrder = queue.shuffle_order;
  let nextShuffleCursor = queue.shuffle_cursor;
  if (queue.shuffle && queue.shuffle_order.length === len) {
    nextShuffleOrder = queue.shuffle_order.map((idx) => oldToNew[idx] ?? idx);
    nextShuffleCursor = alignShuffleCursor(nextShuffleOrder, nextCurrent);
  }

  return {
    ...queue,
    items: nextItems,
    current_index: nextCurrent,
    shuffle_order: nextShuffleOrder,
    shuffle_cursor: nextShuffleCursor,
  };
}

/** Optimistically applies `move_shuffle_items` matching Rust `PlaybackQueue::move_shuffle_items`. */
export function applyOptimisticMoveShuffleItems(
  queue: PlaybackQueue,
  fromPositions: readonly number[],
  insertSlot: number,
): PlaybackQueue {
  if (!queue.shuffle || queue.shuffle_order.length !== queue.items.length) {
    return queue;
  }
  const moved = partitionAndMove(queue.shuffle_order, fromPositions, insertSlot);
  if (!moved) return queue;

  const nextShuffleOrder = moved.next;
  const nextShuffleCursor = alignShuffleCursor(nextShuffleOrder, queue.current_index);

  return {
    ...queue,
    shuffle_order: nextShuffleOrder,
    shuffle_cursor: nextShuffleCursor,
  };
}
