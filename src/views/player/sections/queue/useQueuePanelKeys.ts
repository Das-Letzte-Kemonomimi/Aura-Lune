import React, { useCallback, useEffect, useRef } from 'react';
import type { useQueueVirtualScroll } from '../../../../hooks/useQueueVirtualScroll';
import type { PlayerQueuePanelProps } from '../PlayerQueuePanel';
import type { QueueRowMenuTarget } from './QueueRowContextMenu';

interface QueuePanelKeysOptions
  extends Pick<PlayerQueuePanelProps, 'handlePlayQueueIndex' | 'handleRemoveFromQueue'>,
    Pick<
      ReturnType<typeof useQueueVirtualScroll>,
      'currentDisplayIndex' | 'displayCount' | 'startIndex' | 'endIndex' | 'getItemAtDisplay' | 'scrollToDisplayIndex'
    > {
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  scrollViewportRef: React.RefObject<HTMLDivElement | null>;
  menuTarget: QueueRowMenuTarget | null;
  setMenuTarget: (target: QueueRowMenuTarget | null) => void;
  canDragReorder: boolean;
  focusedDisplayIdx: number;
  setFocusedDisplayIdx: (index: number) => void;
  selectedCount: number;
  handleClearSelection: () => void;
  handleDragMoveSingle: (fromDisplayIdx: number, toDisplayIdx: number) => void;
  handleJumpToPlaying: () => void;
  handleRemoveSelected: () => void;
  handleToggleSelectAllDisplayed: () => void;
}

/** Whether the element is, or sits in, a control with its own keys. The row around such a control is not one. */
function isInsideControl(el: Element | null): boolean {
  if (!el || el.hasAttribute('data-queue-row-idx')) return false;
  return el.closest('button, a, select, [role="menu"], [role="separator"]') !== null;
}

/** Keyboard use of the queue panel: search, selection, moving between rows, reordering and removal. */
export function useQueuePanelKeys({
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
  selectedCount,
  getItemAtDisplay,
  scrollToDisplayIndex,
  handleClearSelection,
  handleDragMoveSingle,
  handleJumpToPlaying,
  handlePlayQueueIndex,
  handleRemoveFromQueue,
  handleRemoveSelected,
  handleToggleSelectAllDisplayed,
}: QueuePanelKeysOptions) {
  // Set by a jump, which also takes the browser focus off a button in the list.
  const takesFocusRef = useRef(false);

  const focusRow = useCallback(
    (displayIdx: number) => {
      const row = scrollViewportRef.current?.querySelector<HTMLElement>(`[data-queue-row-idx="${displayIdx}"]`);
      if (!row) return;
      takesFocusRef.current = false;
      row.focus({ preventScroll: true });
    },
    [scrollViewportRef],
  );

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
        if (selectedCount > 0) {
          e.preventDefault();
          handleClearSelection();
        }
        return;
      }

      if (e.key.toLowerCase() === 'j' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (currentDisplayIndex >= 0) {
          e.preventDefault();
          takesFocusRef.current = scrollViewportRef.current?.contains(document.activeElement) ?? false;
          handleJumpToPlaying();
          // A row that is not drawn yet gets the focus once the list has scrolled there.
          if (takesFocusRef.current) focusRow(currentDisplayIndex);
        }
        return;
      }

      if (displayCount === 0 || isInsideControl(target)) return;

      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (!canDragReorder || focusedDisplayIdx < 0 || focusedDisplayIdx >= displayCount) return;
        e.preventDefault();
        const delta = e.key === 'ArrowUp' ? -1 : 1;
        const targetIdx = focusedDisplayIdx + delta;
        if (targetIdx >= 0 && targetIdx < displayCount) {
          // The focus follows the row to its new place by itself.
          handleDragMoveSingle(focusedDisplayIdx, targetIdx);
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
        if (selectedCount > 0) {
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
      focusRow,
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
      scrollViewportRef,
      searchQuery,
      selectedCount,
      setMenuTarget,
      setSearchQuery,
      searchInputRef,
      setFocusedDisplayIdx,
    ],
  );

  // Sync browser focus to newly keyboard-navigated row only when list already holds focus.
  useEffect(() => {
    if (focusedDisplayIdx < 0) return;
    if (!takesFocusRef.current) {
      const active = document.activeElement;
      // The list can also shift by itself, which must not pull focus off a button in it.
      if (!scrollViewportRef.current?.contains(active) || isInsideControl(active)) return;
    }
    focusRow(focusedDisplayIdx);
  }, [focusRow, focusedDisplayIdx, startIndex, endIndex, scrollViewportRef]);

  return handlePanelKeyDown;
}
