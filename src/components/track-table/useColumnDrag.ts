import type React from 'react';
import { useRef, useState } from 'react';
import { isLibraryColumnId, type LibraryColumnId } from '../../views/library/sections/libraryColumnsModel';

/** Pointer travel (px) that turns a click on a header into a drag. */
const DRAG_THRESHOLD_PX = 6;

/**
 * Drags a column header to another place. Pointer events instead of HTML drag and drop: the app
 * window handles file drops natively, which turns HTML drag and drop off inside it on Windows.
 */
export function useColumnDrag(onMove: (id: LibraryColumnId, target: LibraryColumnId) => void) {
  const session = useRef<{ id: LibraryColumnId; pointerId: number; startX: number; active: boolean; over: LibraryColumnId | null } | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<{ id: LibraryColumnId; over: LibraryColumnId | null } | null>(null);

  const end = (commit: boolean) => {
    const current = session.current;
    session.current = null;
    if (!current?.active) return;
    // The click that follows the release would sort by the column that was just moved.
    // Clear on the next task if no click fires (e.g. pointer released outside the button) so a later
    // keyboard Enter/Space on the same header is never swallowed.
    if (commit) {
      suppressClick.current = true;
      queueMicrotask(() => {
        suppressClick.current = false;
      });
      if (current.over && current.over !== current.id) onMove(current.id, current.over);
    }
    setDrag(null);
  };

  const handlers = (id: LibraryColumnId) => ({
    onPointerDown: (e: React.PointerEvent) => {
      suppressClick.current = false;
      if (e.button !== 0) return;
      session.current = { id, pointerId: e.pointerId, startX: e.clientX, active: false, over: null };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const current = session.current;
      if (!current || current.pointerId !== e.pointerId) return;
      if (!current.active) {
        // Released off the header: no event said so, and hovering back must not drag.
        if (!(e.buttons & 1)) {
          session.current = null;
          return;
        }
        if (Math.abs(e.clientX - current.startX) < DRAG_THRESHOLD_PX) return;
        current.active = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      const header = e.currentTarget.closest('[data-track-header]');
      const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-column]');
      const over = cell && header?.contains(cell) ? cell.getAttribute('data-column') : null;
      // Off the header the last target stays, so the pointer does not have to follow a thin strip.
      const target = isLibraryColumnId(over) && over !== 'actions' ? over : current.over;
      current.over = target;
      setDrag((prev) => (prev?.id === id && prev.over === target ? prev : { id, over: target }));
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
    onLostPointerCapture: () => end(false),
    onClickCapture: (e: React.MouseEvent) => {
      if (!suppressClick.current) return;
      suppressClick.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  });

  return { drag, handlers };
}
