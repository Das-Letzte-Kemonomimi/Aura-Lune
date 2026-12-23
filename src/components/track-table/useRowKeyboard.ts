import type React from 'react';
import { useCallback, useState } from 'react';

export interface RowKeyboardOptions {
  onPlay: (row: HTMLElement) => void;
  onToggle: (row: HTMLElement, range: boolean) => void;
  /** Alt and an arrow key: moves the row by one place. */
  onReorder?: (row: HTMLElement, delta: -1 | 1) => void;
  onSelectAll: () => void;
  onClear: () => void;
  /** When false, Escape is left to parent handlers instead of being swallowed. */
  hasSelection?: boolean;
  /** Resets the tab-stop row back to 0 when the page or list changes. */
  resetKey?: string;
  /** For a list that renders only its visible rows: how many rows it has, and how to get to one that is not rendered. */
  virtual?: {
    rowCount: number;
    /** Shows and focuses the row at `position`; with `range` it also extends the selection to it. */
    reveal: (position: number, range: boolean) => void;
  };
}

const PAGE_ROWS = 10;

/**
 * Keyboard use of a track table's rows (elements with `data-row`): one row is in the tab order and the
 * arrows, Home, End and Page keys move from there. Enter plays, Space selects, Ctrl+A selects all and
 * Escape clears. Handled keys never reach the player's own hotkeys.
 */
export function useRowKeyboard({ onPlay, onToggle, onReorder, onSelectAll, onClear, hasSelection = true, resetKey = '', virtual }: RowKeyboardOptions) {
  const [focusState, setFocusState] = useState({ resetKey, row: 0 });
  const focusRow = focusState.resetKey === resetKey ? focusState.row : 0;

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const row = e.target as HTMLElement;
    if (!row.matches('[data-row]')) return;
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-row]'));
    const at = virtual ? Number(row.dataset.row) : rows.indexOf(row);
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      done();
      onSelectAll();
      return;
    }
    if (e.ctrlKey || e.metaKey) return;
    if (e.altKey) {
      if (!onReorder || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      done();
      onReorder(row, e.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (e.key === 'Enter') {
      done();
      onPlay(row);
      return;
    }
    if (e.key === ' ') {
      done();
      onToggle(row, e.shiftKey);
      return;
    }
    if (e.key === 'Escape') {
      if (!hasSelection) return;
      done();
      onClear();
      return;
    }
    const last = (virtual?.rowCount ?? rows.length) - 1;
    const next =
      e.key === 'ArrowDown' ? at + 1
      : e.key === 'ArrowUp' ? at - 1
      : e.key === 'PageDown' ? at + PAGE_ROWS
      : e.key === 'PageUp' ? at - PAGE_ROWS
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null;
    if (next === null) return;
    done();
    const position = Math.min(Math.max(next, 0), last);
    const target = virtual ? rows.find((candidate) => candidate.dataset.row === String(position)) : rows[position];
    if (!target) {
      if (e.shiftKey && !hasSelection) onToggle(row, false);
      virtual?.reveal(position, e.shiftKey);
      return;
    }
    if (e.shiftKey && target !== row) {
      if (!hasSelection) onToggle(row, false);
      onToggle(target, true);
    }
    target.focus();
  };

  const onFocus = useCallback((e: React.FocusEvent<HTMLElement>) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-row]');
    if (row) setFocusState({ resetKey, row: Number(row.dataset.row) });
  }, [resetKey]);

  return { focusRow, rowGroupProps: { onKeyDown, onFocus } };
}
