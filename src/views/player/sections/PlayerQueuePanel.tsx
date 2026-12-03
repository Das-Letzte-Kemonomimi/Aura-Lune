import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, FolderOpen, Image as ImageIcon, ListMusic, Music } from '../../../components/ui/icons';
import { getQueueGridTemplate, type QueueCleanupAction, type QueueItem } from '../../../types/queue';
import type { PlayerViewProps } from '../PlayerView';
import { resolveQueueTrackMetaFromLookup, type QueueTrackLookup, type QueueTrackMeta } from '../queueTrackMeta';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { parseBoolean, usePersistedState } from '../../../hooks/usePersistedState';
import { useQueueVirtualScroll } from '../../../hooks/useQueueVirtualScroll';
import { useQueuePointerDrag } from '../../../hooks/useQueuePointerDrag';
import { Button, Card, EmptyState } from '../../../components/ui';
import { QueueHeader } from './queue/QueueHeader';
import { QueueControlRail } from './queue/QueueControlRail';
import { QueueBulkActionBar } from './queue/QueueBulkActionBar';
import { QueueRow } from './queue/QueueRow';
import { QueueRowContextMenu, type QueueRowMenuTarget } from './queue/QueueRowContextMenu';
import { computeRangeSelection, type QueueViewMode } from './queue/queueModel';

export type PlayerQueuePanelProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'queue'
  | 'handleCycleLoopMode'
  | 'handleToggleShuffle'
  | 'handleToggleInfinityQueue'
  | 'infinityQueue'
  | 'handleToggleStopAfterCurrent'
  | 'queueColumns'
  | 'toggleQueueColumn'
  | 'resetQueueColumns'
  | 'handlePickFiles'
  | 'setIsSaveQueueModalOpen'
  | 'handleClearQueue'
  | 'setActiveTab'
  | 'handlePlayQueueIndex'
  | 'handleOpenCoverPicker'
  | 'handleUploadCustomCoverDirect'
  | 'handleOpenContainingFolder'
  | 'handleOpenAlbumInLibrary'
  | 'setStatsModalTrack'
  | 'setTrackToAddToPlaylist'
  | 'setShowPlaylistModal'
  | 'formatTime'
  | 'handleMoveQueueItem'
  | 'handleMoveQueueItems'
  | 'handleMoveShuffleItems'
  | 'handleCleanupQueue'
  | 'handleRemoveFromQueue'
  | 'handleRemoveQueueItems'
> & {
  isPlaybackPlaying: boolean;
  stopAfterCurrent: boolean;
  queueLookup: QueueTrackLookup;
};

export const PlayerQueuePanel: React.FC<PlayerQueuePanelProps> = React.memo(({
  formatTime,
  handleCleanupQueue,
  handleClearQueue,
  handleCycleLoopMode,
  handleMoveQueueItem,
  handleMoveQueueItems,
  handleMoveShuffleItems,
  handleOpenAlbumInLibrary,
  handleOpenContainingFolder,
  handleOpenCoverPicker,
  handlePickFiles,
  handlePlayQueueIndex,
  handleRemoveFromQueue,
  handleRemoveQueueItems,
  handleToggleInfinityQueue,
  handleToggleShuffle,
  handleToggleStopAfterCurrent,
  handleUploadCustomCoverDirect,
  infinityQueue,
  isPlaybackPlaying,
  loc,
  queue,
  queueColumns,
  queueLookup,
  resetQueueColumns,
  setActiveTab,
  setIsSaveQueueModalOpen,
  setShowPlaylistModal,
  setStatsModalTrack,
  setTrackToAddToPlaylist,
  stopAfterCurrent,
  toggleQueueColumn,
}) => {
  const t = loc;
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<QueueViewMode>('queue');
  const [isExpanded, setIsExpanded] = usePersistedState('auralune_queue_expanded_v1', false, {
    parse: parseBoolean,
  });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [focusedDisplayIdx, setFocusedDisplayIdx] = useState<number>(-1);
  const [menuTarget, setMenuTarget] = useState<QueueRowMenuTarget | null>(null);

  const scrollViewportRef = useRef<HTMLDivElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const selectionAnchorRef = useRef<number | null>(null);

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
    compactMode: queueColumns.compactMode,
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
      if (itemIdSet.has(id)) {
        next.add(id);
      } else {
        changed = true;
      }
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

  const gridTemplateColumns = useMemo(() => getQueueGridTemplate(queueColumns), [queueColumns]);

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
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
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
    (_originalIdx: number, displayIdx: number, id: string, e: React.MouseEvent) => {
      setFocusedDisplayIdx(displayIdx);
      toggleItemSelection(displayIdx, id, e.shiftKey, true);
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
      const meta = resolveQueueTrackMetaFromLookup(item, queueLookup);
      // A second click on the ⋮ button closes the menu; a right-click moves it to the pointer.
      const toggles = e.type === 'click';
      setMenuTarget((open) => (toggles && open?.item.id === item.id ? null : { item, originalIdx, meta, anchorRect }));
    },
    [queueLookup],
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
        meta: resolveQueueTrackMetaFromLookup(resolved.item, queueLookup),
      });
    }
    return rows;
  }, [startIndex, endIndex, getItemAtDisplay, queueLookup]);

  const totalDurationText = formatTotalDuration(totalQueueDurationMs);
  const remainingDurationText = formatTotalDuration(remainingDurationMs);

  return (
    <Card
      variant="panel"
      onKeyDown={handlePanelKeyDown}
      className="@container relative flex flex-col gap-3.5"
    >
      <QueueHeader
        loc={loc}
        totalCount={queue.items.length}
        remainingCount={remainingCount}
        totalDurationText={totalDurationText}
        remainingDurationText={remainingDurationText}
        currentIndex={queue.current_index}
        currentVisibility={currentVisibility}
        isExpanded={isExpanded}
        onToggleExpand={handleToggleExpand}
        onJumpToPlaying={handleJumpToPlaying}
        onPickFiles={handlePickFiles}
        onOpenSaveModal={handleOpenSaveModal}
        onCleanupQueue={handleCleanup}
        onClearQueue={handleClearQueue}
      />

      <QueueControlRail
        loc={loc}
        loopMode={queue.loop_mode}
        shuffle={queue.shuffle}
        infinityQueue={infinityQueue}
        stopAfterCurrent={stopAfterCurrent}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchInputRef={searchInputRef}
        totalCount={queue.items.length}
        displayCount={displayCount}
        isSearchFiltering={isSearchFiltering}
        queueColumns={queueColumns}
        onToggleQueueColumn={toggleQueueColumn}
        onResetQueueColumns={resetQueueColumns}
        onCycleLoopMode={handleCycleLoopMode}
        onToggleShuffle={handleToggleShuffle}
        onToggleInfinityQueue={handleToggleInfinityQueue}
        onToggleStopAfterCurrent={handleToggleStopAfterCurrent}
      />

      <QueueBulkActionBar
        loc={loc}
        selectedCount={validSelectedIds.size}
        onPlayNextSelected={handlePlayNextSelected}
        onMoveSelectedTop={handleMoveSelectedTop}
        onMoveSelectedBottom={handleMoveSelectedBottom}
        onRemoveSelected={handleRemoveSelected}
        onClearSelection={handleClearSelection}
      />

      {queue.items.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={26} className="text-accent-pink" />}
          title={t.queue.empty}
          description={t.queue.emptyHint}
          className="rounded-2xl border-2 border-dashed border-line bg-black/15 py-12"
          action={
            <div className="mt-1.5 flex gap-2.5">
              <Button variant="primary" onClick={() => setActiveTab('library')}>
                <Music size={15} />
                {t.queue.browseLibrary}
              </Button>
              <Button onClick={handlePickFiles}>
                <FolderOpen size={15} />
                {t.queue.pickFromDisk}
              </Button>
            </div>
          }
        />
      ) : (
        <div
          ref={scrollViewportRef}
          className={cn(
            'relative min-h-60 overflow-x-hidden overflow-y-auto rounded-xl border border-line bg-black/15 pr-1 will-change-scroll',
            isExpanded ? 'h-[min(78vh,56rem)]' : 'h-[min(60vh,36rem)]',
          )}
        >
          {/* Sticky column header bar */}
          <div
            className="sticky top-0 z-10 grid items-center gap-3 border-b border-line bg-surface/95 px-3 py-2 text-xs font-bold tracking-wider text-fg-muted uppercase"
            style={{ gridTemplateColumns }}
          >
            <div className="flex items-center gap-1">
              <button
                type="button"
                role="checkbox"
                aria-checked={isAllDisplayedSelected}
                aria-label={t.queue.selectAll}
                onClick={handleToggleSelectAllDisplayed}
                className={cn(
                  'grid size-4 shrink-0 place-items-center rounded-sm border',
                  isAllDisplayedSelected
                    ? 'border-accent-purple bg-accent-purple text-on-accent'
                    : 'border-line-accent bg-black/25 text-transparent hover:border-accent-purple',
                )}
              >
                <Check size={11} stroke={3} />
              </button>
              <span className="size-4 shrink-0" aria-hidden="true" />
              {queueColumns.showIndex && <span className="min-w-6 text-center">{t.queue.headerIndex}</span>}
            </div>
            {queueColumns.showCover && (
              <span
                className={cn(
                  'flex items-center justify-center',
                  queueColumns.compactMode ? 'w-8' : 'w-10',
                )}
                title={t.queue.headerCover}
              >
                <ImageIcon size={14} className="opacity-70" />
              </span>
            )}
            <span>{t.queue.headerTitleArtist}</span>
            {queueColumns.showAlbum && <span>{t.queue.headerAlbum}</span>}
            {queueColumns.showFormatBadge && <span>{t.queue.headerQuality}</span>}
            {queueColumns.showPath && <span>{t.queue.headerPath}</span>}
            {queueColumns.showDuration && <span className="text-right">{t.queue.headerTime}</span>}
            <span className="pr-1 text-right">{t.queue.headerActions}</span>
          </div>

          {displayCount === 0 ? (
            <div className="p-10 text-center text-sm text-fg-muted">
              {searchQuery.trim()
                ? fmt(t.queue.noMatch, searchQuery.trim())
                : t.queue.upNextEmpty}
            </div>
          ) : (
            <div
              ref={listboxRef}
              role="listbox"
              aria-label={t.queue.title}
              aria-multiselectable="true"
              className="relative m-1.5"
              style={{ height: totalHeight }}
            >
              {visibleRows.map(({ displayIdx, originalIdx, item, meta }) => {
                const isCurrent = originalIdx === queue.current_index;
                const isPlaying = isCurrent && isPlaybackPlaying;
                const shufflePos = shufflePosLookup ? shufflePosLookup[originalIdx] : -1;
                const isPlayed = isShuffledOrder
                  ? viewMode === 'queue' && shufflePos >= 0 && shufflePos < queue.shuffle_cursor
                  : viewMode === 'queue' && queue.current_index !== null && originalIdx < queue.current_index;
                const trackNumber = shufflePos >= 0 ? shufflePos + 1 : originalIdx + 1;
                const isSelected = validSelectedIds.has(item.id);
                const isFocused = displayIdx === focusedDisplayIdx;

                return (
                  <QueueRow
                    key={item.id}
                    id={item.id}
                    displayIdx={displayIdx}
                    originalIdx={originalIdx}
                    trackNumber={trackNumber}
                    title={item.title}
                    artist={item.artist}
                    album={meta.album?.title || item.album}
                    uri={item.uri}
                    cover={meta.cover}
                    format={meta.format}
                    bitDepth={meta.bitDepth}
                    formattedDuration={formatTime(item.duration_ms)}
                    isCurrent={isCurrent}
                    isPlaying={isPlaying}
                    isPlayed={isPlayed}
                    isSelected={isSelected}
                    isFocused={isFocused}
                    isBeingDragged={isDragging && draggedIdSet.has(item.id)}
                    hasAnySelection={validSelectedIds.size > 0}
                    canDrag={canDragReorder}
                    compactMode={queueColumns.compactMode}
                    showIndex={queueColumns.showIndex}
                    showCover={queueColumns.showCover}
                    showArtist={queueColumns.showArtist}
                    showAlbum={queueColumns.showAlbum}
                    showFormatBadge={queueColumns.showFormatBadge}
                    showPath={queueColumns.showPath}
                    showDuration={queueColumns.showDuration}
                    gridTemplateColumns={gridTemplateColumns}
                    topPx={displayIdx * rowStride}
                    rowHeightPx={rowHeight}
                    unknownArtistLabel={t.player.unknownArtist}
                    selectLabel={t.queue.selectTrack}
                    dragLabel={t.queue.dragHandle}
                    playNextLabel={t.queue.playNext}
                    removeLabel={t.queue.remove}
                    moreLabel={t.queue.moreActions}
                    openFolderTitle={`${item.uri.replace(/^file:\/\//, '')} • ${t.queue.openContainingFolder}`}
                    onRowClick={handleRowClick}
                    onToggleSelect={handleRowToggleSelect}
                    onDragPointerDown={handleDragPointerDown}
                    onPlayNext={handlePlayNextSingle}
                    onRemove={handleRemoveSingle}
                    onOpenFolder={handleOpenFolderSingle}
                    onOpenMenu={handleOpenRowMenu}
                  />
                );
              })}

              {isDragging && (
                <div
                  ref={dropLineRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-1 top-0 z-20 h-0.5 rounded-full bg-accent-pink shadow-halo shadow-accent-pink/70"
                />
              )}
            </div>
          )}
        </div>
      )}

      {isDragging && (
        <div
          ref={dragPillRef}
          aria-hidden="true"
          className="pointer-events-none fixed top-0 left-0 z-50 rounded-lg border border-accent-pink/50 bg-modal px-2.5 py-1 text-xs font-semibold text-fg shadow-modal"
        >
          {dragCount > 1
            ? fmt(t.queue.movingTracks, String(dragCount))
            : t.queue.movingTrack}
        </div>
      )}

      <QueueRowContextMenu
        loc={loc}
        target={menuTarget}
        totalCount={queue.items.length}
        currentIndex={queue.current_index}
        onClose={() => setMenuTarget(null)}
        onPlayIndex={(idx, item) => handlePlayQueueIndex(idx, item)}
        onPlayNext={handlePlayNextSingle}
        onMoveItem={(from, to) => void handleMoveQueueItem(from, to)}
        onOpenAlbum={(meta) => {
          if (meta.album) handleOpenAlbumInLibrary(meta.album);
        }}
        onOpenStats={(meta) => {
          if (meta.track) setStatsModalTrack(meta.track);
        }}
        onAddToPlaylist={(meta) => {
          if (meta.track) {
            setTrackToAddToPlaylist(meta.track);
            setShowPlaylistModal(true);
          }
        }}
        onMatchCover={(meta) => {
          if (meta.album) handleOpenCoverPicker(meta.album);
          else handleUploadCustomCoverDirect(null);
        }}
        onOpenFolder={(uri) => handleOpenContainingFolder(uri)}
        onRemove={(id) => void handleRemoveFromQueue(id)}
      />
    </Card>
  );
});
