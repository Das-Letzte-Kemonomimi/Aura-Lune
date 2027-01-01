import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStableCallback } from '../../../hooks/useStableCallback';
import { getDocumentZoom } from '../../../utils/canvasDraw';

interface PlaylistPointerDragOptions {
  enabled: boolean;
  /** Element that holds the rendered rows (`data-row` = position in the playlist), in order. */
  rowsRef: React.RefObject<HTMLElement | null>;
  selectedIndices: ReadonlySet<number>;
  onMove: (fromIndices: number[], insertSlot: number) => void;
}

const DRAG_THRESHOLD_PX = 5;

/** The place between two rows (0 = before the first) that the pointer is nearest to. */
function slotAt(list: HTMLElement | null, clientY: number): number {
  let slot = 0;
  for (const row of list?.querySelectorAll<HTMLElement>('[data-row]') ?? []) {
    const rect = row.getBoundingClientRect();
    if (clientY < rect.top + rect.height / 2) return Number(row.dataset.row);
    slot = Number(row.dataset.row) + 1;
  }
  return slot;
}

/** Reorders playlist rows by their grip: the pressed row, or all selected ones when it is one of them. */
export function usePlaylistPointerDrag({ enabled, rowsRef, selectedIndices, onMove }: PlaylistPointerDragOptions) {
  const [drag, setDrag] = useState<{ indices: ReadonlySet<number>; insertSlot: number } | null>(null);
  const dragPillRef = useRef<HTMLDivElement | null>(null);
  const pointerRef = useRef({ x: 0, y: 0 });
  const sessionRef = useRef<AbortController | null>(null);
  useEffect(() => () => sessionRef.current?.abort(), []);

  const placePill = () => {
    if (!dragPillRef.current) return;
    const zoom = getDocumentZoom();
    const { x, y } = pointerRef.current;
    dragPillRef.current.style.transform = `translate3d(${Math.round(x / zoom + 14)}px, ${Math.round(y / zoom + 12)}px, 0)`;
  };
  const isDragging = drag !== null;
  useLayoutEffect(placePill, [isDragging]);

  const drop = useStableCallback((from: number[], slot: number) => {
    const staysInPlace = from.length === 1 && (slot === from[0] || slot === from[0] + 1);
    if (enabled && !staysInPlace) onMove(from, slot);
  });

  const handlePointerDown = (entryIndex: number, e: React.PointerEvent) => {
    if (!enabled || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const from = selectedIndices.has(entryIndex) ? [...selectedIndices].sort((a, b) => a - b) : [entryIndex];
    const indices = new Set(from);
    const { pointerId, clientX: startX, clientY: startY } = e;
    // Set once the pointer has moved far enough to be a drag and not a click.
    let slot: number | null = null;

    sessionRef.current?.abort();
    const session = new AbortController();
    sessionRef.current = session;
    const finish = (commit: boolean) => {
      session.abort();
      setDrag(null);
      if (commit && slot !== null) drop(from, slot);
    };
    const onPointer = (type: 'pointermove' | 'pointerup' | 'pointercancel', handler: (event: PointerEvent) => void) =>
      window.addEventListener(type, (event) => event.pointerId === pointerId && handler(event), { signal: session.signal });

    onPointer('pointermove', ({ clientX, clientY }) => {
      if (slot === null && Math.hypot(clientX - startX, clientY - startY) < DRAG_THRESHOLD_PX) return;
      pointerRef.current = { x: clientX, y: clientY };
      placePill();
      const next = slotAt(rowsRef.current, clientY);
      if (next === slot) return;
      slot = next;
      setDrag({ indices, insertSlot: next });
    });
    onPointer('pointerup', () => finish(true));
    onPointer('pointercancel', () => finish(false));
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      },
      { capture: true, signal: session.signal },
    );
  };

  return { drag, dragPillRef, handlePointerDown };
}
