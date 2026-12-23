import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getDocumentZoom } from '../../../utils/canvasDraw';

export interface UsePlaylistPointerDragOptions {
  enabled: boolean;
  /** Element that holds the rendered rows (`data-row` = position in the playlist), in order. */
  rowsRef: React.RefObject<HTMLElement | null>;
  selectedIndices: ReadonlySet<number>;
  onMove: (fromIndices: number[], insertSlot: number) => void | Promise<void>;
}

const DRAG_THRESHOLD_PX = 5;

/**
 * Pointer-capture drag-reorder hook for playlist track rows, supporting single and multi-row
 * selections without external DnD dependencies.
 */
export function usePlaylistPointerDrag({
  enabled,
  rowsRef,
  selectedIndices,
  onMove,
}: UsePlaylistPointerDragOptions) {
  const [dragState, setDragState] = useState<{
    active: boolean;
    count: number;
    draggedIndices: ReadonlySet<number>;
    insertSlot: number | null;
  }>({
    active: false,
    count: 0,
    draggedIndices: new Set(),
    insertSlot: null,
  });

  const dragPillRef = useRef<HTMLDivElement | null>(null);

  const sessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastClientX: number;
    lastClientY: number;
    fromIndices: number[];
    draggedIndices: Set<number>;
    activated: boolean;
    insertSlot: number;
  } | null>(null);

  const latestPropsRef = useRef({ enabled, onMove });
  useLayoutEffect(() => {
    latestPropsRef.current = { enabled, onMove };
  }, [enabled, onMove]);

  const computeSlot = useCallback(
    (clientX: number, clientY: number) => {
      const s = sessionRef.current;
      const list = rowsRef.current;
      if (!s || !list) return;

      let slot = 0;
      for (const row of list.querySelectorAll<HTMLElement>('[data-row]')) {
        const position = Number(row.dataset.row);
        const rect = row.getBoundingClientRect();
        if (clientY < rect.top + rect.height / 2) {
          slot = position;
          break;
        }
        slot = position + 1;
      }
      if (s.insertSlot !== slot) {
        s.insertSlot = slot;
        setDragState((prev) => (prev.active ? { ...prev, insertSlot: slot } : prev));
      }
      if (dragPillRef.current) {
        const zoom = getDocumentZoom();
        dragPillRef.current.style.transform = `translate3d(${Math.round(clientX / zoom + 14)}px, ${Math.round(clientY / zoom + 12)}px, 0)`;
      }
    },
    [rowsRef],
  );

  const finishSession = useCallback((commit: boolean) => {
    const s = sessionRef.current;
    sessionRef.current = null;
    setDragState({ active: false, count: 0, draggedIndices: new Set(), insertSlot: null });
    if (!commit || !s || !s.activated || !latestPropsRef.current.enabled) return;
    if (s.fromIndices.length === 0) return;
    // Skip no-op drop right beside a single dragged item
    if (
      s.fromIndices.length === 1 &&
      (s.insertSlot === s.fromIndices[0] || s.insertSlot === s.fromIndices[0] + 1)
    ) {
      return;
    }
    void latestPropsRef.current.onMove(s.fromIndices, s.insertSlot);
  }, []);

  useLayoutEffect(() => {
    if (!dragState.active || !sessionRef.current) return;
    computeSlot(sessionRef.current.lastClientX, sessionRef.current.lastClientY);
  }, [dragState.active, computeSlot]);

  useEffect(() => {
    const onMoveEvent = (e: PointerEvent) => {
      const s = sessionRef.current;
      if (!s || e.pointerId !== s.pointerId) return;
      s.lastClientX = e.clientX;
      s.lastClientY = e.clientY;

      if (!s.activated) {
        if (Math.hypot(e.clientX - s.startX, e.clientY - s.startY) < DRAG_THRESHOLD_PX) return;
        s.activated = true;
        setDragState({
          active: true,
          count: s.fromIndices.length,
          draggedIndices: s.draggedIndices,
          insertSlot: s.insertSlot,
        });
      }
      computeSlot(e.clientX, e.clientY);
    };

    const onUp = (e: PointerEvent) => {
      const s = sessionRef.current;
      if (!s || e.pointerId !== s.pointerId) return;
      finishSession(true);
    };

    const onCancel = (e: PointerEvent) => {
      const s = sessionRef.current;
      if (!s || e.pointerId !== s.pointerId) return;
      finishSession(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sessionRef.current) {
        e.preventDefault();
        e.stopPropagation();
        finishSession(false);
      }
    };

    window.addEventListener('pointermove', onMoveEvent);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointermove', onMoveEvent);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [computeSlot, finishSession]);

  const handlePointerDown = useCallback(
    (entryIndex: number, e: React.PointerEvent) => {
      if (!latestPropsRef.current.enabled || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const fromIndices =
        selectedIndices.has(entryIndex) && selectedIndices.size > 1
          ? [...selectedIndices].sort((a, b) => a - b)
          : [entryIndex];

      sessionRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        fromIndices,
        draggedIndices: new Set(fromIndices),
        activated: false,
        insertSlot: entryIndex,
      };
    },
    [selectedIndices],
  );

  return {
    isDragging: dragState.active,
    dragCount: dragState.count,
    draggedIndices: dragState.draggedIndices,
    insertSlot: dragState.insertSlot,
    dragPillRef,
    handlePointerDown,
  };
}
