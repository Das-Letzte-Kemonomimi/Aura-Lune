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
import { GRIP_GUTTER_PX, useTrackTableFit } from '../../../../components/track-table';
import { createLibraryCellEnv } from '../../../library/sections/libraryColumnCells';
import type { QueueRowMenuTarget } from './QueueRowContextMenu';
import { computeRangeSelection, type QueueViewMode } from './queueModel';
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
  const [focusedDisplayIdx, setFocusedDisplayIdx] = useState<number>(-1);
  const [menuTarget, setMenuTarget] = useState<QueueRowMenuTarget | null>(null);

  const scrollViewportRef = useRef<HTMLDivElement | null>(null);
  const tableRef = useRef<HTMLDivElement | null>(null);
  // The table mounts only once the queue has items, so its width is tracked through the node itself.
  const [measureEl, setMeasureEl] = useState<HTMLDivElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const selectionAnchorRef = useRef<number | null>(null);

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
  }, [queue, displayIndices]);

  const handleDragMoveSingle = useCallback(
    (fromDisplayIdx: number, toDisplayIdx: number) => {
      if (isShuffledOrder) {
        const base = viewMode === 'upNext' ? queueRef.current.shuffle_cursor : 0;
        const fromPos = base + fromDisplayIdx;
        const insertSlot = base + (toDisplayIdx > fromDisplayIdx ? toDisplayIdx + 1 : toDisplayIdx);
        void handleMoveShuffleItems?.([fromPos], insertSlot);
        return;
      }
      const disp = displayIndicesRef.current;
      const base = viewMode === 'upNext' && disp && disp.length > 0 ? disp[0] : 0;
      void handleMoveQueueItem(base + fromDisplayIdx, base + toDisplayIdx);
    },
    [handleMoveQueueItem, handleMoveShuffleItems, isShuffledOrder, viewMode],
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
  }, [currentDisplayIndex, scrollToDisplayIndex]);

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
      if (shiftKey && selectionAnchorRef.current !== null) {
        setSelectedIds((prev) =>
          computeRangeSelection(prev, items, disp, selectionAnchorRef.current!, displayIdx, additive),
        );
        return;
      }
      selectionAnchorRef.current = displayIdx;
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
      setFocusedDisplayIdx(displayIdx);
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
      setFocusedDisplayIdx(displayIdx);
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
  }, [isShuffledOrder, handleMoveShuffleItems, selectedShufflePositions, selectedOriginalIndices, handleMoveQueueItems]);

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
  }, [isShuffledOrder, handleMoveShuffleItems, selectedShufflePositions, selectedOriginalIndices, handleMoveQueueItems]);

  const handleRemoveSelected = useCallback(() => {
    if (validSelectedIds.size === 0) return;
    const ids = Array.from(validSelectedIds);
    setSelectedIds(new Set());
    selectionAnchorRef.current = null;
    void handleRemoveQueueItems(ids);
  }, [validSelectedIds, handleRemoveQueueItems]);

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
  }, [isAllDisplayedSelected, handleClearSelection, displayCount, displayIndices, queue.items]);

  const handlePanelKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (isInput) {
        if (e.key === 'Escape' && searchQuery) {
          e.preventDefault();
          setSearchQuery('');
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        if (displayCount > 0) {
          e.preventDefault();
          handleToggleSelectAllDisplayed();
        }
        return;
      }

      if (e.key === 'Escape') {
        if (menuTarget) {
          setMenuTarget(null);
          return;
        }
        if (validSelectedIds.size > 0) {
          e.preventDefault();
          handleClearSelection();
        }
        return;
      }

      if (e.key.toLowerCase() === 'j' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (currentDisplayIndex >= 0) {
          e.preventDefault();
          handleJumpToPlaying();
        }
        return;
      }

      if (displayCount === 0) return;

      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (!canDragReorder || focusedDisplayIdx < 0 || focusedDisplayIdx >= displayCount) return;
        e.preventDefault();
        const delta = e.key === 'ArrowUp' ? -1 : 1;
        const targetIdx = focusedDisplayIdx + delta;
        if (targetIdx >= 0 && targetIdx < displayCount) {
          handleDragMoveSingle(focusedDisplayIdx, targetIdx);
          setFocusedDisplayIdx(targetIdx);
          scrollToDisplayIndex(targetIdx, 'nearest');
        }
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End' || e.key === 'PageDown' || e.key === 'PageUp') {
        e.preventDefault();
        let next = focusedDisplayIdx < 0 ? Math.max(0, currentDisplayIndex) : focusedDisplayIdx;
        if (e.key === 'ArrowDown') next = Math.min(displayCount - 1, next + 1);
        else if (e.key === 'ArrowUp') next = Math.max(0, next - 1);
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = displayCount - 1;
        else if (e.key === 'PageDown') next = Math.min(displayCount - 1, next + 10);
        else if (e.key === 'PageUp') next = Math.max(0, next - 10);
        setFocusedDisplayIdx(next);
        scrollToDisplayIndex(next, 'nearest');
        return;
      }

      if (e.key === 'Enter' && focusedDisplayIdx >= 0 && focusedDisplayIdx < displayCount) {
        e.preventDefault();
        const resolved = getItemAtDisplay(focusedDisplayIdx);
        if (resolved) handlePlayQueueIndex(resolved.originalIdx, resolved.item);
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (validSelectedIds.size > 0) {
          handleRemoveSelected();
        } else if (focusedDisplayIdx >= 0 && focusedDisplayIdx < displayCount) {
          const resolved = getItemAtDisplay(focusedDisplayIdx);
          if (resolved) void handleRemoveFromQueue(resolved.item.id);
        }
      }
    },
    [
      canDragReorder,
      currentDisplayIndex,
      displayCount,
      focusedDisplayIdx,
      getItemAtDisplay,
      handleClearSelection,
      handleDragMoveSingle,
      handleJumpToPlaying,
      handlePlayQueueIndex,
      handleRemoveFromQueue,
      handleRemoveSelected,
      handleToggleSelectAllDisplayed,
      menuTarget,
      scrollToDisplayIndex,
      searchQuery,
      validSelectedIds.size,
    ],
  );

  // Sync browser focus to newly keyboard-navigated row only when list already holds focus.
  useEffect(() => {
    if (focusedDisplayIdx < 0) return;
    const viewport = scrollViewportRef.current;
    if (!viewport || !viewport.contains(document.activeElement)) return;
    const row = viewport.querySelector<HTMLElement>(`[data-queue-row-idx="${focusedDisplayIdx}"]`);
    row?.focus({ preventScroll: true });
  }, [focusedDisplayIdx, startIndex, endIndex]);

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

  const selectedDurationMs = useMemo(
    () => selectedOriginalIndices.reduce((total, i) => total + (queue.items[i]?.duration_ms ?? 0), 0),
    [queue.items, selectedOriginalIndices],
  );

  return {
    searchQuery,
    setSearchQuery,
    viewMode,
    setViewMode,
    isExpanded,
    validSelectedIds,
    focusedDisplayIdx,
    menuTarget,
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
