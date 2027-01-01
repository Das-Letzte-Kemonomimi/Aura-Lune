import type { PlaybackQueue, QueueItem } from '../../../../types/queue';

export type QueueViewMode = 'queue' | 'upNext';

interface QueueDurationStats {
  totalDurationMs: number;
  remainingCount: number;
  remainingDurationMs: number;
}

/** The queue's indices in the order they play from `position` on; the shuffled order only when it covers the queue. */
export function playOrderFrom(itemCount: number, shuffleOrder: readonly number[] | null, position: number): number[] {
  const start = Math.max(0, position);
  return shuffleOrder ? shuffleOrder.slice(start) : Array.from({ length: Math.max(0, itemCount - start) }, (_, i) => start + i);
}

/** Total length of the queue, and how much of it comes after the current song in play order. */
export function computeQueueDurationStats(
  items: readonly QueueItem[],
  currentIndex: number | null,
  shuffle: boolean,
  shuffleOrder: readonly number[],
  shuffleCursor: number,
): QueueDurationStats {
  const shuffled = shuffle && shuffleOrder.length === items.length;
  const remaining = playOrderFrom(items.length, shuffled ? shuffleOrder : null, (shuffled ? shuffleCursor : (currentIndex ?? -1)) + 1);
  return {
    totalDurationMs: items.reduce((total, item) => total + item.duration_ms, 0),
    remainingCount: remaining.length,
    remainingDurationMs: remaining.reduce((total, index) => total + items[index].duration_ms, 0),
  };
}

/** Builds a pre-lowercased haystack array once per `items` change for fast substring filtering. */
export function buildQueueSearchIndex(items: readonly QueueItem[]): string[] {
  return items.map((it) => `${it.title}\0${it.artist}\0${it.album ?? ''}\0${it.uri}`.toLowerCase());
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
  if (!shuffle || itemCount === 0 || shuffleOrder.length !== itemCount) return null;
  const positions = new Int32Array(itemCount).fill(-1);
  shuffleOrder.forEach((originalIdx, position) => {
    positions[originalIdx] = position;
  });
  return positions;
}

/**
 * Original queue indices to display, in order: the play order, from the current song on for
 * `upNext`, and only what the search finds.
 *
 * Returns `null` for the whole queue in its own order, so callers can index directly into
 * `queue.items` with zero allocation.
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
  const shuffled = shuffle && shuffleOrder.length === items.length;
  if (viewMode === 'queue' && !shuffled && !q) return null;

  const current = shuffled ? shuffleCursor : (currentIndex ?? 0);
  const order = playOrderFrom(items.length, shuffled ? shuffleOrder : null, viewMode === 'upNext' ? current : 0);
  return q ? order.filter((index) => searchIndex[index].includes(q)) : order;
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
  return { id: item.id, displayIdx };
}

/** The queue with its rows rearranged: `oldToNew` gives each old index its new one, `null` for a removed row. */
function withRows(queue: PlaybackQueue, items: QueueItem[], oldToNew: readonly (number | null)[]): PlaybackQueue {
  const current_index = queue.current_index === null ? null : oldToNew[queue.current_index];
  const shuffled = queue.shuffle && queue.shuffle_order.length === queue.items.length;
  const shuffle_order = shuffled ? queue.shuffle_order.flatMap((index) => oldToNew[index] ?? []) : [];
  return { ...queue, items, current_index, shuffle_order, shuffle_cursor: shufflePositionOf(shuffle_order, current_index) };
}

function shufflePositionOf(shuffleOrder: readonly number[], currentIndex: number | null): number {
  return currentIndex === null ? 0 : Math.max(0, shuffleOrder.indexOf(currentIndex));
}

/**
 * Optimistically applies `remove_items` matching the Rust `PlaybackQueue::remove_items` semantics.
 * The playing row may be removed: its song keeps playing outside the rows (the backend keeps it as
 * the current item), so no row is current until the queue moves on.
 */
export function applyOptimisticRemoveIds(queue: PlaybackQueue, ids: ReadonlySet<string>): PlaybackQueue {
  const kept = queue.items.filter((item) => !ids.has(item.id));
  if (kept.length === queue.items.length) return queue;
  let next = 0;
  return withRows(queue, kept, queue.items.map((item) => (ids.has(item.id) ? null : next++)));
}

/**
 * Takes the entries at `fromIndices` out and puts them, in their own order, into the slot between two
 * others (`0..=length`, counted before the move). `null` when that changes nothing.
 */
function moveIntoSlot<T>(
  entries: readonly T[],
  fromIndices: readonly number[],
  insertSlot: number,
): { next: T[]; oldToNew: number[] } | null {
  const moving = new Set(fromIndices.filter((index) => index >= 0 && index < entries.length));
  if (moving.size === 0 || moving.size === entries.length) return null;

  const indices = [...entries.keys()];
  const order = [
    ...indices.filter((index) => index < insertSlot && !moving.has(index)),
    ...indices.filter((index) => moving.has(index)),
    ...indices.filter((index) => index >= insertSlot && !moving.has(index)),
  ];
  const oldToNew: number[] = [];
  order.forEach((oldIndex, newIndex) => {
    oldToNew[oldIndex] = newIndex;
  });
  return { next: order.map((index) => entries[index]), oldToNew };
}

/** Optimistically applies `move_items` matching Rust `PlaybackQueue::move_items` (`insert_slot: 0..=len`). */
export function applyOptimisticMoveItems(
  queue: PlaybackQueue,
  fromIndices: readonly number[],
  insertSlot: number,
): PlaybackQueue {
  const moved = moveIntoSlot(queue.items, fromIndices, insertSlot);
  return moved ? withRows(queue, moved.next, moved.oldToNew) : queue;
}

/** Optimistically applies `move_item` matching Rust `PlaybackQueue::move_item`. */
export function applyOptimisticMoveItem(queue: PlaybackQueue, fromIdx: number, toIdx: number): PlaybackQueue {
  const isRow = (index: number) => index >= 0 && index < queue.items.length;
  if (!isRow(fromIdx) || !isRow(toIdx) || fromIdx === toIdx) return queue;
  return applyOptimisticMoveItems(queue, [fromIdx], toIdx > fromIdx ? toIdx + 1 : toIdx);
}

/** Optimistically applies `move_shuffle_items` matching Rust `PlaybackQueue::move_shuffle_items`. */
export function applyOptimisticMoveShuffleItems(
  queue: PlaybackQueue,
  fromPositions: readonly number[],
  insertSlot: number,
): PlaybackQueue {
  if (!queue.shuffle || queue.shuffle_order.length !== queue.items.length) return queue;
  const moved = moveIntoSlot(queue.shuffle_order, fromPositions, insertSlot);
  if (!moved) return queue;
  return { ...queue, shuffle_order: moved.next, shuffle_cursor: shufflePositionOf(moved.next, queue.current_index) };
}
