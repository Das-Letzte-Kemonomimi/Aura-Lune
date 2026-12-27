import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { QueueCleanupAction, QueueItem } from '../../../../types/queue';
import type { PlayerQueuePanelProps } from '../PlayerQueuePanel';
import { resolveQueueTrackMetaFromLookup, type QueueTrackMeta } from '../../queueTrackMeta';
import { useQueueProviderMeta } from '../../../../hooks/useQueueProviderMeta';
import { parseBoolean, usePersistedState } from '../../../../hooks/usePersistedState';
import { useNodeWidth } from '../../../../hooks/useElementWidth';
import { useQueueTableConfig } from '../../../../hooks/useQueueTableConfig';
import { useQueueVirtualScroll } from '../../../../hooks/useQueueVirtualScroll';
import { useQueuePointerDrag } from '../../../../hooks/useQueuePointerDrag';
import { GRIP_GUTTER_PX, useTrackTableFit } from '../../../../components/track-table/useTrackTableFit';
import { createLibraryCellEnv } from '../../../library/sections/libraryColumnCells';
import { useQueuePanelKeys } from './useQueuePanelKeys';
import { useQueueSelectionActions } from './useQueueSelectionActions';
import type { QueueRowMenuTarget } from './QueueRowContextMenu';
import { computeRangeSelection, followQueueRow, type QueueRowRef, type QueueViewMode } from './queueModel';
import { QUEUE_LIBRARY_ACTIONS, type QueueCellEnv, type QueueRowActions } from './queueColumnCells';

/**
 * Orchestrates state, virtual scrolling, selection, keyboard navigation, pointer drag-reorder,
 * and row actions for `PlayerQueuePanel`.
 */
export function useQueuePanelController({
  formatTime,
  handleCleanupQueue,
  handleMoveQueueItem,
  handleMoveQueueItems,
  handleMoveShuffleItems,
  handleOpenContainingFolder,
  handlePlayQueueIndex,
  handleRemoveFromQueue,
  handleRemoveQueueItems,
  loc,
  queue,
  queueLookup,
  setIsSaveQueueModalOpen,
}: PlayerQueuePanelProps) {
  const providerMetaByUri = useQueueProviderMeta(queue.items);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<QueueViewMode>('queue');
  const [isExpanded, setIsExpanded] = usePersistedState('auralune_queue_expanded_v1', false, {
    parse: parseBoolean,
  });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [focusedRow, setFocusedRow] = useState<QueueRowRef | null>(null);
  const [menuTarget, setMenuTarget] = useState<QueueRowMenuTarget | null>(null);

  const scrollViewportRef = useRef<HTMLDivElement | null>(null);
  const tableRef = useRef<HTMLDivElement | null>(null);
  // The table mounts only once the queue has items, so its width is tracked through the node itself.
  const [measureEl, setMeasureEl] = useState<HTMLDivElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const selectionAnchorRef = useRef<QueueRowRef | null>(null);

  // Columns: the user's choice, minus what the measured width cannot hold.
  const table = useQueueTableConfig();
  const { cfg } = table;
  const fit = useTrackTableFit(cfg, useNodeWidth(measureEl), GRIP_GUTTER_PX);
  const { shown, hiddenByFit } = fit;

  const {
    totalQueueDurationMs,
    remainingCount,
    remainingDurationMs,
    formatTotalDuration,
    isShuffledOrder,
    shufflePosLookup,
    displayIndices,
    displayCount,
    startIndex,
    endIndex,
    totalHeight,
    rowHeight,
    rowStride,
    currentDisplayIndex,
    currentVisibility,
    scrollToDisplayIndex,
    getItemAtDisplay,
    isSearchFiltering,
  } = useQueueVirtualScroll({
    queue,
    searchQuery,
    viewMode,
    compactMode: cfg.compact,
    containerRef: scrollViewportRef,
    loc,
  });

  // The focus stays on its queue item when the list shifts under it.
  const followedRow = followQueueRow(focusedRow, queue.items, displayIndices);
  if (followedRow !== focusedRow) setFocusedRow(followedRow);
  const focusedDisplayIdx = followedRow && displayCount > 0 ? followedRow.displayIdx : -1;

  const setFocusedDisplayIdx = useCallback(
    (displayIdx: number) => {
      const resolved = getItemAtDisplay(displayIdx);
      setFocusedRow(resolved && { id: resolved.item.id, displayIdx });
    },
    [getItemAtDisplay],
  );

  // Drop selected IDs that are no longer in the queue.
  const validSelectedIds = useMemo(() => {
    if (selectedIds.size === 0) return selectedIds;
    const itemIdSet = new Set(queue.items.map((it) => it.id));
    let changed = false;
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (itemIdSet.has(id)) next.add(id);
      else changed = true;
    }
    return changed ? next : selectedIds;
  }, [queue.items, selectedIds]);

  const canDragReorder = !isSearchFiltering && (!isShuffledOrder || Boolean(handleMoveShuffleItems));

  const queueRef = useRef(queue);
  const displayIndicesRef = useRef(displayIndices);
  useLayoutEffect(() => {
    queueRef.current = queue;
    displayIndicesRef.current = displayIndices;
    selectionAnchorRef.current = followQueueRow(selectionAnchorRef.current, queue.items, displayIndices);
  }, [queue, displayIndices]);

  // Positions in the play order: the shuffled one while shuffle is on, else the queue itself.
  const handleMoveInPlayOrder = useCallback(
    (fromPos: number, toPos: number) => {
      if (!isShuffledOrder) {
        void handleMoveQueueItem(fromPos, toPos);
        return;
      }
      // Shuffle moves take the slot between two entries, counted before the row leaves its place.
      void handleMoveShuffleItems?.([fromPos], toPos > fromPos ? toPos + 1 : toPos);
    },
    [handleMoveQueueItem, handleMoveShuffleItems, isShuffledOrder],
  );

  const handleDragMoveSingle = useCallback(
    (fromDisplayIdx: number, toDisplayIdx: number) => {
      const disp = displayIndicesRef.current;
      let base = 0;
      if (viewMode === 'upNext') base = isShuffledOrder ? queueRef.current.shuffle_cursor : (disp?.[0] ?? 0);
      handleMoveInPlayOrder(base + fromDisplayIdx, base + toDisplayIdx);
    },
    [handleMoveInPlayOrder, isShuffledOrder, viewMode],
  );

  const handleDragMoveBatch = useCallback(
    (fromDisplayIndices: number[], insertDisplaySlot: number) => {
      if (isShuffledOrder) {
        const base = viewMode === 'upNext' ? queueRef.current.shuffle_cursor : 0;
        void handleMoveShuffleItems?.(
          fromDisplayIndices.map((d) => base + d),
          base + insertDisplaySlot,
        );
        return;
      }
      const disp = displayIndicesRef.current;
      const base = viewMode === 'upNext' && disp && disp.length > 0 ? disp[0] : 0;
      void handleMoveQueueItems(
        fromDisplayIndices.map((d) => base + d),
        base + insertDisplaySlot,
      );
    },
    [handleMoveQueueItems, handleMoveShuffleItems, isShuffledOrder, viewMode],
  );

  const {
    isDragging,
    dragCount,
    draggedIdSet,
    dropLineRef,
    dragPillRef,
    handlePointerDown: handleDragPointerDown,
  } = useQueuePointerDrag({
    enabled: canDragReorder,
    containerRef: scrollViewportRef,
    listboxRef,
    rowStride,
    items: queue.items,
    displayIndices,
    selectedIds: validSelectedIds,
    onMoveSingle: handleDragMoveSingle,
    onMoveBatch: handleDragMoveBatch,
  });

  const handleToggleExpand = useCallback(() => {
    setIsExpanded((prev) => !prev);
  }, [setIsExpanded]);

  const handleOpenSaveModal = useCallback(() => {
    setIsSaveQueueModalOpen(true);
  }, [setIsSaveQueueModalOpen]);

  const handleJumpToPlaying = useCallback(() => {
    if (currentDisplayIndex >= 0) {
      setFocusedDisplayIdx(currentDisplayIndex);
      scrollToDisplayIndex(currentDisplayIndex, 'center');
    }
  }, [currentDisplayIndex, scrollToDisplayIndex, setFocusedDisplayIdx]);

  // Opening the queue lands on the playing track instead of the top of a long list: once, when the
  // panel first has a current track (the buttons and the hotkey cover later jumps).
  const didInitialScrollRef = useRef(false);
  useEffect(() => {
    if (didInitialScrollRef.current || currentDisplayIndex < 0) return;
    didInitialScrollRef.current = true;
    scrollToDisplayIndex(currentDisplayIndex, 'center');
  }, [currentDisplayIndex, scrollToDisplayIndex]);

  const handleClearSelection = useCallback(() => {
    selectionAnchorRef.current = null;
    setSelectedIds(new Set());
  }, []);

  const toggleItemSelection = useCallback(
    (displayIdx: number, id: string, shiftKey: boolean, additive: boolean) => {
      const items = queueRef.current.items;
      const disp = displayIndicesRef.current;
      const anchor = selectionAnchorRef.current;
      if (shiftKey && anchor !== null) {
        setSelectedIds((prev) => computeRangeSelection(prev, items, disp, anchor.displayIdx, displayIdx, additive));
        return;
      }
      selectionAnchorRef.current = { id, displayIdx };
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [],
  );

  const handleRowClick = useCallback(
    (originalIdx: number, displayIdx: number, id: string, e: React.MouseEvent) => {
      setFocusedRow({ id, displayIdx });
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        e.preventDefault();
        toggleItemSelection(displayIdx, id, e.shiftKey, e.ctrlKey || e.metaKey);
        return;
      }
      const item = queueRef.current.items[originalIdx];
      handlePlayQueueIndex(originalIdx, item);
    },
    [handlePlayQueueIndex, toggleItemSelection],
  );

  const handleRowToggleSelect = useCallback(
    (displayIdx: number, id: string, range: boolean) => {
      setFocusedRow({ id, displayIdx });
      toggleItemSelection(displayIdx, id, range, true);
    },
    [toggleItemSelection],
  );

  const handlePlayNextSingle = useCallback(
    (originalIdx: number) => {
      if (isShuffledOrder && shufflePosLookup && handleMoveShuffleItems) {
        const shufflePos = shufflePosLookup[originalIdx];
        if (shufflePos === undefined || shufflePos < 0) return;
        const curCursor = queueRef.current.shuffle_cursor;
        if (shufflePos === curCursor || shufflePos === curCursor + 1) return;
        void handleMoveShuffleItems([shufflePos], curCursor + 1);
        return;
      }
      const cur = queueRef.current.current_index;
      if (cur === null) {
        void handleMoveQueueItem(originalIdx, 0);
        return;
      }
      if (originalIdx === cur || originalIdx === cur + 1) return;
      const targetIdx = originalIdx < cur ? cur : cur + 1;
      void handleMoveQueueItem(originalIdx, targetIdx);
    },
    [handleMoveQueueItem, handleMoveShuffleItems, isShuffledOrder, shufflePosLookup],
  );

  const menuPlacement = useMemo(() => {
    const originalIdx = menuTarget?.originalIdx ?? -1;
    const position = shufflePosLookup ? (shufflePosLookup[originalIdx] ?? -1) : originalIdx;
    const current = shufflePosLookup ? queue.shuffle_cursor : queue.current_index;
    return {
      position,
      isCurrent: originalIdx === queue.current_index,
      isAlreadyNext: current !== null && position === current + 1,
    };
  }, [menuTarget, queue.current_index, queue.shuffle_cursor, shufflePosLookup]);

  const handleRemoveSingle = useCallback(
    (id: string, e?: React.MouseEvent) => {
      void handleRemoveFromQueue(id, e);
    },
    [handleRemoveFromQueue],
  );

  const handleOpenFolderSingle = useCallback(
    (uri: string, e?: React.MouseEvent) => {
      handleOpenContainingFolder(uri, e);
    },
    [handleOpenContainingFolder],
  );

  const handleOpenRowMenu = useCallback(
    (
      originalIdx: number,
      _id: string,
      anchorRect: { top: number; bottom: number; left: number; right: number },
      e: React.MouseEvent,
    ) => {
      const item = queueRef.current.items[originalIdx];
      if (!item) return;
      const meta = resolveQueueTrackMetaFromLookup(item, queueLookup, providerMetaByUri);
      // A second click on the ⋮ button closes the menu; a right-click moves it to the pointer.
      const toggles = e.type === 'click';
      setMenuTarget((open) => (toggles && open?.item.id === item.id ? null : { item, originalIdx, meta, anchorRect }));
    },
    [providerMetaByUri, queueLookup],
  );

  const {
    handlePlayNextSelected,
    handleMoveSelectedTop,
    handleMoveSelectedBottom,
    handleRemoveSelected,
    isAllDisplayedSelected,
    handleToggleSelectAllDisplayed,
    selectedDurationMs,
  } = useQueueSelectionActions({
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
  });

  const handlePanelKeyDown = useQueuePanelKeys({
    searchQuery,
    setSearchQuery,
    searchInputRef,
    scrollViewportRef,
    menuTarget,
    setMenuTarget,
    canDragReorder,
    currentDisplayIndex,
    displayCount,
    focusedDisplayIdx,
    setFocusedDisplayIdx,
    startIndex,
    endIndex,
    selectedCount: validSelectedIds.size,
    getItemAtDisplay,
    scrollToDisplayIndex,
    handleClearSelection,
    handleDragMoveSingle,
    handleJumpToPlaying,
    handlePlayQueueIndex,
    handleRemoveFromQueue,
    handleRemoveSelected,
    handleToggleSelectAllDisplayed,
  });

  const handleCleanup = useCallback(
    (action: QueueCleanupAction) => {
      handleClearSelection();
      return handleCleanupQueue(action);
    },
    [handleClearSelection, handleCleanupQueue],
  );

  const [nowSec] = useState(() => Math.floor(Date.now() / 1000));

  // Stable handlers and shared cell inputs, so memoised rows re-render only when their own data changes.
  const rowActions = useMemo<QueueRowActions>(
    () => ({
      playNext: handlePlayNextSingle,
      remove: handleRemoveSingle,
      openFolder: handleOpenFolderSingle,
      openMenu: handleOpenRowMenu,
    }),
    [handleOpenFolderSingle, handleOpenRowMenu, handlePlayNextSingle, handleRemoveSingle],
  );
  const cellEnv = useMemo<QueueCellEnv>(
    () => ({
      loc,
      actions: rowActions,
      library: createLibraryCellEnv(loc, QUEUE_LIBRARY_ACTIONS, formatTime, nowSec),
    }),
    [formatTime, loc, nowSec, rowActions],
  );

  const visibleRows = useMemo(() => {
    const rows: Array<{
      displayIdx: number;
      originalIdx: number;
      item: QueueItem;
      meta: QueueTrackMeta;
    }> = [];
    for (let d = startIndex; d < endIndex; d += 1) {
      const resolved = getItemAtDisplay(d);
      if (!resolved) continue;
      rows.push({
        displayIdx: d,
        originalIdx: resolved.originalIdx,
        item: resolved.item,
        meta: resolveQueueTrackMetaFromLookup(resolved.item, queueLookup, providerMetaByUri),
      });
    }
    return rows;
  }, [startIndex, endIndex, getItemAtDisplay, providerMetaByUri, queueLookup]);

  return {
    searchQuery,
    setSearchQuery,
    viewMode,
    setViewMode,
    isExpanded,
    validSelectedIds,
    focusedDisplayIdx,
    menuTarget,
    menuPlacement,
    setMenuTarget,
    scrollViewportRef,
    tableRef,
    setMeasureEl,
    listboxRef,
    searchInputRef,
    table,
    cfg,
    fit,
    shown,
    hiddenByFit,
    remainingCount,
    isShuffledOrder,
    shufflePosLookup,
    displayCount,
    totalHeight,
    rowHeight,
    rowStride,
    currentVisibility,
    isSearchFiltering,
    canDragReorder,
    isDragging,
    dragCount,
    draggedIdSet,
    dropLineRef,
    dragPillRef,
    handleDragPointerDown,
    handleToggleExpand,
    handleOpenSaveModal,
    handleJumpToPlaying,
    handleClearSelection,
    handleRowClick,
    handleRowToggleSelect,
    handlePlayNextSingle,
    handleMoveInPlayOrder,
    handlePlayNextSelected,
    handleMoveSelectedTop,
    handleMoveSelectedBottom,
    handleRemoveSelected,
    isAllDisplayedSelected,
    handleToggleSelectAllDisplayed,
    handlePanelKeyDown,
    handleCleanup,
    cellEnv,
    visibleRows,
    selectedDurationText: formatTotalDuration(selectedDurationMs),
    totalDurationText: formatTotalDuration(totalQueueDurationMs),
    remainingDurationText: formatTotalDuration(remainingDurationMs),
  };
}
