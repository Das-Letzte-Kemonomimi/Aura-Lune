import React, { useCallback, useMemo } from 'react';
import type { useQueueVirtualScroll } from '../../../../hooks/useQueueVirtualScroll';
import type { PlayerQueuePanelProps } from '../PlayerQueuePanel';

interface QueueSelectionOptions
  extends Pick<
      PlayerQueuePanelProps,
      'queue' | 'handleMoveQueueItems' | 'handleMoveShuffleItems' | 'handleRemoveQueueItems'
    >,
    Pick<ReturnType<typeof useQueueVirtualScroll>, 'isShuffledOrder' | 'displayCount' | 'displayIndices'> {
  queueRef: React.RefObject<PlayerQueuePanelProps['queue']>;
  validSelectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  selectionAnchorRef: React.RefObject<number | null>;
  handleClearSelection: () => void;
}

/** What the toolbar does with the selected rows of the queue. */
export function useQueueSelectionActions({
  queue,
  queueRef,
  validSelectedIds,
  setSelectedIds,
  selectionAnchorRef,
  isShuffledOrder,
  displayCount,
  displayIndices,
  handleClearSelection,
  handleMoveQueueItems,
  handleMoveShuffleItems,
  handleRemoveQueueItems,
}: QueueSelectionOptions) {
  const selectedOriginalIndices = useMemo(() => {
    if (validSelectedIds.size === 0) return [];
    const out: number[] = [];
    for (let i = 0; i < queue.items.length; i += 1) {
      if (validSelectedIds.has(queue.items[i].id)) out.push(i);
    }
    return out;
  }, [queue.items, validSelectedIds]);

  const selectedShufflePositions = useMemo(() => {
    if (!isShuffledOrder || validSelectedIds.size === 0) return [];
    const out: number[] = [];
    const { items, shuffle_order } = queue;
    for (let pos = 0; pos < shuffle_order.length; pos += 1) {
      const item = items[shuffle_order[pos]];
      if (item && validSelectedIds.has(item.id)) out.push(pos);
    }
    return out;
  }, [isShuffledOrder, queue, validSelectedIds]);

  const handlePlayNextSelected = useCallback(() => {
    if (isShuffledOrder && handleMoveShuffleItems) {
      if (selectedShufflePositions.length === 0) return;
      void handleMoveShuffleItems(selectedShufflePositions, queueRef.current.shuffle_cursor + 1);
      return;
    }
    if (selectedOriginalIndices.length === 0) return;
    const insertSlot = queueRef.current.current_index !== null ? queueRef.current.current_index + 1 : 0;
    void handleMoveQueueItems(selectedOriginalIndices, insertSlot);
  }, [isShuffledOrder, handleMoveShuffleItems, selectedShufflePositions, selectedOriginalIndices, handleMoveQueueItems, queueRef.current.current_index, queueRef.current.shuffle_cursor]);

  const handleMoveSelectedTop = useCallback(() => {
    if (isShuffledOrder && handleMoveShuffleItems) {
      if (selectedShufflePositions.length === 0) return;
      void handleMoveShuffleItems(selectedShufflePositions, 0);
      return;
    }
    if (selectedOriginalIndices.length === 0) return;
    void handleMoveQueueItems(selectedOriginalIndices, 0);
  }, [isShuffledOrder, handleMoveShuffleItems, selectedShufflePositions, selectedOriginalIndices, handleMoveQueueItems]);

  const handleMoveSelectedBottom = useCallback(() => {
    if (isShuffledOrder && handleMoveShuffleItems) {
      if (selectedShufflePositions.length === 0) return;
      void handleMoveShuffleItems(selectedShufflePositions, queueRef.current.shuffle_order.length);
      return;
    }
    if (selectedOriginalIndices.length === 0) return;
    void handleMoveQueueItems(selectedOriginalIndices, queueRef.current.items.length);
  }, [isShuffledOrder, handleMoveShuffleItems, selectedShufflePositions, selectedOriginalIndices, handleMoveQueueItems, queueRef.current.shuffle_order.length, queueRef.current.items.length]);

  const handleRemoveSelected = useCallback(() => {
    if (validSelectedIds.size === 0) return;
    const ids = Array.from(validSelectedIds);
    setSelectedIds(new Set());
    selectionAnchorRef.current = null;
    void handleRemoveQueueItems(ids);
  }, [validSelectedIds, handleRemoveQueueItems, selectionAnchorRef, setSelectedIds]);

  const isAllDisplayedSelected = useMemo(() => {
    if (displayCount === 0 || validSelectedIds.size < displayCount) return false;
    for (let d = 0; d < displayCount; d += 1) {
      const orig = displayIndices ? displayIndices[d] : d;
      const item = queue.items[orig];
      if (item && !validSelectedIds.has(item.id)) return false;
    }
    return true;
  }, [displayCount, displayIndices, queue.items, validSelectedIds]);

  const handleToggleSelectAllDisplayed = useCallback(() => {
    if (isAllDisplayedSelected) {
      handleClearSelection();
      return;
    }
    const next = new Set<string>();
    for (let d = 0; d < displayCount; d += 1) {
      const orig = displayIndices ? displayIndices[d] : d;
      const item = queue.items[orig];
      if (item) next.add(item.id);
    }
    setSelectedIds(next);
  }, [isAllDisplayedSelected, handleClearSelection, displayCount, displayIndices, queue.items, setSelectedIds]);

  const selectedDurationMs = useMemo(
    () => selectedOriginalIndices.reduce((total, i) => total + (queue.items[i]?.duration_ms ?? 0), 0),
    [queue.items, selectedOriginalIndices],
  );

  return {
    handlePlayNextSelected,
    handleMoveSelectedTop,
    handleMoveSelectedBottom,
    handleRemoveSelected,
    isAllDisplayedSelected,
    handleToggleSelectAllDisplayed,
    selectedDurationMs,
  };
}
