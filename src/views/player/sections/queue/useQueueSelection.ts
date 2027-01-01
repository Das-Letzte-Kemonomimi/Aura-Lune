import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStableCallback } from '../../../../hooks/useStableCallback';
import type { QueueItem } from '../../../../types/queue';
import { followQueueRow, type QueueRowRef } from './queueModel';

const NOTHING: ReadonlySet<string> = new Set();

/** Selected songs of the queue. A song that leaves the queue leaves the selection too. */
export function useQueueSelection(items: readonly QueueItem[], displayIndices: readonly number[] | null) {
  const [picked, setPicked] = useState(NOTHING);
  // Where a range starts. It stays on its song when the list shifts under it.
  const anchorRef = useRef<QueueRowRef | null>(null);
  useLayoutEffect(() => {
    anchorRef.current = followQueueRow(anchorRef.current, items, displayIndices);
  }, [items, displayIndices]);

  const displayedIds = useMemo(
    () => (displayIndices ? displayIndices.map((index) => items[index]) : items).map((item) => item.id),
    [displayIndices, items],
  );
  const selectedItems = useMemo(() => items.filter((item) => picked.has(item.id)), [items, picked]);
  const selected = useMemo(() => new Set(selectedItems.map((item) => item.id)), [selectedItems]);
  const all = useMemo(
    () => displayedIds.length > 0 && displayedIds.every((id) => selected.has(id)),
    [displayedIds, selected],
  );

  const clear = useStableCallback(() => {
    anchorRef.current = null;
    setPicked(NOTHING);
  });

  /** Turns a row on or off. With `range`, takes every row from the last one turned; `additive` keeps the others. */
  const toggle = useStableCallback((row: QueueRowRef, { range, additive }: { range: boolean; additive: boolean }) => {
    const anchor = anchorRef.current;
    if (range && anchor) {
      const from = Math.min(anchor.displayIdx, row.displayIdx);
      const to = Math.max(anchor.displayIdx, row.displayIdx);
      setPicked(new Set([...(additive ? selected : NOTHING), ...displayedIds.slice(from, to + 1)]));
      return;
    }
    anchorRef.current = row;
    const next = new Set(selected);
    if (!next.delete(row.id)) next.add(row.id);
    setPicked(next);
  });

  const toggleAll = useStableCallback(() => (all ? clear() : setPicked(new Set(displayedIds))));

  return { selected, selectedItems, all, some: selected.size > 0, toggle, toggleAll, clear };
}
