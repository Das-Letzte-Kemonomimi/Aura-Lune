import React, { useRef, useState } from 'react';
import { cn } from '../../../utils/cn';
import {
  columnWidth,
  gridTemplate,
  libraryColumn,
  resizeColumn,
  type LibraryColumnId,
  type LibraryColumnWidths,
} from './libraryColumnsModel';

/** Arrow-key resize steps in px (Shift = coarse). */
const KEY_STEP_PX = 8;
const KEY_STEP_COARSE_PX = 32;
/** A drag that big jumps straight to the column's limit (Home / End). */
const TO_LIMIT_PX = 100_000;

export interface ColumnResizeHandleProps {
  id: LibraryColumnId;
  /** Accessible name, e.g. "Resize column: Artist". */
  label: string;
  /** Edge of the header cell the handle sits on: `end` left of Title, `start` right of Title. */
  edge: 'start' | 'end';
  shown: readonly LibraryColumnId[];
  /** Committed widths; a drag measures from these. */
  widths: LibraryColumnWidths;
  /** Width the columns may fill (px); `0` = not measured, only the column limits apply. */
  available: number;
  /** The table root holding the grid-template variable. */
  tableRef: React.RefObject<HTMLElement | null>;
  /** Fixed grid track(s) in front of the columns (e.g. `64px `), kept while resizing. */
  leadingTrack?: string;
  /** Saves new widths (one call per finished drag or key press). */
  onCommit: (widths: LibraryColumnWidths) => void;
}

interface DragState {
  pointerId: number;
  startX: number;
  next: LibraryColumnWidths;
  frame: number | null;
}

/**
 * Drag handle on a column boundary of a track table. While dragging it only rewrites the
 * table's `--track-cols` variable (once per frame), so neither the header nor the rows re-render; the
 * widths are committed once, on release. The divider appears while the pointer or the keyboard is in
 * the header and brightens on the edge in use. Double-click resets the column; ←/→ resize it by 8px
 * (Shift: 32px) and Home/End jump to its limits.
 */
export function ColumnResizeHandle({
  id,
  label,
  edge,
  shown,
  widths,
  available,
  tableRef,
  leadingTrack = '',
  onCommit,
}: ColumnResizeHandleProps) {
  const dragRef = useRef<DragState | null>(null);
  const [dragging, setDragging] = useState(false);
  const def = libraryColumn(id);

  const applyTemplate = (next: LibraryColumnWidths) => {
    tableRef.current?.style.setProperty('--track-cols', `${leadingTrack}${gridTemplate(shown, next)}`);
  };

  const finish = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (drag.frame !== null) cancelAnimationFrame(drag.frame);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    tableRef.current?.removeAttribute('data-resizing');
    setDragging(false);
    if (drag.next === widths) return;
    // Leave the final value in place so nothing flickers before React re-renders with the commit.
    applyTemplate(drag.next);
    onCommit(drag.next);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, next: widths, frame: null };
    tableRef.current?.setAttribute('data-resizing', '');
    setDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    drag.next = resizeColumn(shown, widths, id, e.clientX - drag.startX, available);
    if (drag.frame !== null) return;
    drag.frame = requestAnimationFrame(() => {
      drag.frame = null;
      applyTemplate(drag.next);
    });
  };

  const commitBy = (dx: number) => {
    const next = resizeColumn(shown, widths, id, dx, available);
    if (next !== widths) onCommit(next);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? KEY_STEP_COARSE_PX : KEY_STEP_PX;
    // The arrows move the boundary; Home/End shrink and grow the column, whichever side it is on.
    const growDx = edge === 'end' ? TO_LIMIT_PX : -TO_LIMIT_PX;
    const dx =
      e.key === 'ArrowRight' ? step
      : e.key === 'ArrowLeft' ? -step
      : e.key === 'Home' ? -growDx
      : e.key === 'End' ? growDx
      : 0;
    if (dx === 0) return;
    e.preventDefault();
    e.stopPropagation();
    commitBy(dx);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (widths[id] === undefined) return;
    const rest = { ...widths };
    delete rest[id];
    onCommit(rest);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={columnWidth(widths, id)}
      aria-valuemin={def.minWidth}
      aria-valuemax={def.maxWidth}
      tabIndex={0}
      data-resizing={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      className={cn(
        'group/resize absolute inset-y-1 z-1 w-2 cursor-col-resize touch-none rounded-sm focus-visible:outline-2 focus-visible:outline-accent-purple',
        edge === 'end' ? '-right-1' : '-left-1',
      )}
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-line-accent opacity-0 transition group-focus-within/head:opacity-100 group-hover/head:opacity-100 group-hover/resize:bg-accent-purple group-focus-visible/resize:bg-accent-purple group-data-resizing/resize:bg-accent-purple group-data-resizing/resize:opacity-100"
      />
    </div>
  );
}
