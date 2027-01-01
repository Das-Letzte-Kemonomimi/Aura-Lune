import type React from 'react';
import { useCallback, useState } from 'react';

interface RowKeyboardOptions {
  /** Rows of the list, rendered or not. */
  rowCount: number;
  onPlay: (position: number) => void;
  onToggle: (position: number, range: boolean) => void;
  /** Alt and an arrow key: moves the row by one place. */
  onReorder?: (position: number, delta: -1 | 1) => void;
  /** Shows and focuses a row that is not rendered yet. */
  onReveal: (position: number) => void;
  onSelectAll: () => void;
  onClear: () => void;
  /** When false, Escape is left to parent handlers instead of being swallowed. */
  hasSelection: boolean;
  /** Resets the tab-stop row back to 0 when the page or list changes. */
  resetKey: string;
}

const PAGE_ROWS = 10;

/** Row that a navigation key leads to from `at`, kept inside the list; `null` for any other key. */
export function rowAfterKey(key: string, at: number, rowCount: number): number | null {
  const targets: Record<string, number | undefined> = {
    ArrowDown: at + 1,
    ArrowUp: at - 1,
    PageDown: at + PAGE_ROWS,
    PageUp: at - PAGE_ROWS,
    Home: 0,
    End: rowCount - 1,
  };
  const next = targets[key];
  return next === undefined ? null : Math.min(Math.max(next, 0), rowCount - 1);
}

/**
 * Keyboard use of a track table's rows (elements with `data-row`, their position in the list): one row
 * is in the tab order and the arrows, Home, End and Page keys move from there. Enter plays, Space
 * selects, Ctrl+A selects all and Escape clears. Handled keys never reach the player's own hotkeys.
 */
export function useRowKeyboard(options: RowKeyboardOptions) {
  const { rowCount, onPlay, onToggle, onReorder, onReveal, onSelectAll, onClear, hasSelection, resetKey } = options;
  const [focusState, setFocusState] = useState({ resetKey, row: 0 });
  const focusRow = focusState.resetKey === resetKey ? focusState.row : 0;

  const moveFocus = (list: HTMLElement, from: number, to: number, extend: boolean) => {
    if (extend && to !== from) {
      if (!hasSelection) onToggle(from, false);
      onToggle(to, true);
    }
    const target = list.querySelector<HTMLElement>(`[data-row="${to}"]`);
    if (target) target.focus();
    else onReveal(to);
  };

  /** What the key does on the row at `at`, or `undefined` when it does nothing there. */
  const actionFor = (e: React.KeyboardEvent<HTMLElement>, at: number): (() => void) | undefined => {
    if (e.ctrlKey || e.metaKey) return e.key.toLowerCase() === 'a' ? onSelectAll : undefined;
    if (e.altKey) {
      if (!onReorder || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return undefined;
      return () => onReorder(at, e.key === 'ArrowUp' ? -1 : 1);
    }
    if (e.key === 'Enter') return () => onPlay(at);
    if (e.key === ' ') return () => onToggle(at, e.shiftKey);
    if (e.key === 'Escape') return hasSelection ? onClear : undefined;
    const next = rowAfterKey(e.key, at, rowCount);
    return next === null ? undefined : () => moveFocus(e.currentTarget, at, next, e.shiftKey);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!(e.target instanceof HTMLElement) || !e.target.matches('[data-row]')) return;
    const action = actionFor(e, Number(e.target.dataset.row));
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    action();
  };

  const onFocus = useCallback((e: React.FocusEvent<HTMLElement>) => {
    const row = e.target.closest<HTMLElement>('[data-row]');
    if (row) setFocusState({ resetKey, row: Number(row.dataset.row) });
  }, [resetKey]);

  return { focusRow, rowGroupProps: { onKeyDown, onFocus } };
}
