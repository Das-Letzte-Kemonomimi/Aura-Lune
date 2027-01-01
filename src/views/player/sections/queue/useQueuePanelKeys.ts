import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { rowAfterKey } from '../../../../components/track-table/useRowKeyboard';
import type { useQueueVirtualScroll } from '../../../../hooks/useQueueVirtualScroll';
import type { QueueItem } from '../../../../types/queue';

interface QueuePanelKeysOptions
  extends Pick<
    ReturnType<typeof useQueueVirtualScroll>,
    'currentDisplayIndex' | 'displayCount' | 'startIndex' | 'endIndex' | 'getItemAtDisplay' | 'scrollToDisplayIndex'
  > {
  searchQuery: string;
  onClearSearch: () => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  scrollViewportRef: React.RefObject<HTMLDivElement | null>;
  focusedDisplayIdx: number;
  setFocusedDisplayIdx: (index: number) => void;
  hasSelection: boolean;
  onClearSelection: () => void;
  onToggleSelectAll: () => void;
  onRemoveSelected: () => void;
  onRemove: (id: string) => void;
  onPlay: (originalIdx: number, item: QueueItem) => void;
  /** Moves a shown row by its place in the shown order; left out while the order cannot change. */
  onMove?: (fromDisplayIdx: number, toDisplayIdx: number) => void;
  onJumpToPlaying: () => void;
}

/** Whether the element is, or sits in, a control with its own keys. The row around such a control is not one. */
function isInsideControl(el: Element | null): boolean {
  if (!el || el.hasAttribute('data-queue-row-idx')) return false;
  return el.closest('button, a, select, [role="menu"], [role="separator"]') !== null;
}

/** Keyboard use of the queue panel: search, selection, moving between rows, reordering and removal. */
export function useQueuePanelKeys(options: QueuePanelKeysOptions) {
  const { currentDisplayIndex, displayCount, focusedDisplayIdx, hasSelection, onMove, scrollToDisplayIndex } = options;
  const { scrollViewportRef, searchInputRef, startIndex, endIndex } = options;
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

  const jump = () => {
    takesFocusRef.current = scrollViewportRef.current?.contains(document.activeElement) ?? false;
    options.onJumpToPlaying();
    // A row that is not drawn yet gets the focus once the list has scrolled there.
    if (takesFocusRef.current) focusRow(currentDisplayIndex);
  };

  /** What the key does on the focused row, or `undefined` when it does nothing there. */
  const rowActionFor = (e: React.KeyboardEvent): (() => void) | undefined => {
    const focused = options.getItemAtDisplay(focusedDisplayIdx);
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      if (!onMove || !focused) return undefined;
      return () => {
        const to = focusedDisplayIdx + (e.key === 'ArrowUp' ? -1 : 1);
        if (to < 0 || to >= displayCount) return;
        // The focus follows the row to its new place by itself.
        onMove(focusedDisplayIdx, to);
        scrollToDisplayIndex(to, 'nearest');
      };
    }
    if (e.key === 'Enter') return focused ? () => options.onPlay(focused.originalIdx, focused.item) : undefined;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (hasSelection) return options.onRemoveSelected;
      return () => focused && options.onRemove(focused.item.id);
    }
    const next = rowAfterKey(e.key, focusedDisplayIdx < 0 ? Math.max(0, currentDisplayIndex) : focusedDisplayIdx, displayCount);
    if (next === null) return undefined;
    return () => {
      options.setFocusedDisplayIdx(next);
      scrollToDisplayIndex(next, 'nearest');
    };
  };

  const actionFor = (e: React.KeyboardEvent): (() => void) | undefined => {
    const key = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && key === 'f') {
      return () => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      };
    }
    if (e.target instanceof HTMLInputElement) {
      return e.key === 'Escape' && options.searchQuery ? options.onClearSearch : undefined;
    }
    if (ctrl && key === 'a') return displayCount > 0 ? options.onToggleSelectAll : undefined;
    if (e.key === 'Escape') return hasSelection ? options.onClearSelection : undefined;
    if (key === 'j' && !ctrl && !e.altKey) return currentDisplayIndex >= 0 ? jump : undefined;
    if (displayCount === 0 || !(e.target instanceof Element) || isInsideControl(e.target)) return undefined;
    return rowActionFor(e);
  };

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

  return (e: React.KeyboardEvent) => {
    const action = actionFor(e);
    if (!action) return;
    e.preventDefault();
    action();
  };
}
