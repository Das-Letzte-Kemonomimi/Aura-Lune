import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { QueueItem } from '../types/queue';
import { getDocumentZoom } from '../utils/canvasDraw';
import { findDisplayedRow } from '../views/player/sections/queue/queueModel';

export interface UseQueuePointerDragOptions {
  enabled: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
  listboxRef?: React.RefObject<HTMLElement | null>;
  rowStride: number;
  items: readonly QueueItem[];
  displayIndices: readonly number[] | null;
  selectedIds: ReadonlySet<string>;
  onMoveSingle: (fromDisplayIdx: number, toDisplayIdx: number) => void | Promise<void>;
  onMoveBatch: (fromDisplayIndices: number[], insertDisplaySlot: number) => void | Promise<void>;
}

const DRAG_THRESHOLD_PX = 5;
const EDGE_SCROLL_ZONE_PX = 44;
const MAX_SCROLL_STEP_PX = 18;

/** Display positions of the rows with these ids, top to bottom. */
function displayedRows(
  ids: ReadonlySet<string>,
  items: readonly QueueItem[],
  displayIndices: readonly number[] | null,
): number[] {
  const rows: number[] = [];
  const count = displayIndices ? displayIndices.length : items.length;
  for (let d = 0; d < count; d += 1) {
    const item = items[displayIndices ? displayIndices[d] : d];
    if (item && ids.has(item.id)) rows.push(d);
  }
  return rows;
}

export function useQueuePointerDrag({
  enabled,
  containerRef,
  listboxRef,
  rowStride,
  items,
  displayIndices,
  selectedIds,
  onMoveSingle,
  onMoveBatch,
}: UseQueuePointerDragOptions) {
  const [dragState, setDragState] = useState<{
    active: boolean;
    count: number;
    draggedIdSet: ReadonlySet<string>;
  }>({
    active: false,
    count: 0,
    draggedIdSet: new Set(),
  });

  const dropLineRef = useRef<HTMLDivElement | null>(null);
  const dragPillRef = useRef<HTMLDivElement | null>(null);

  const sessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastClientX: number;
    lastClientY: number;
    itemId: string;
    fromIdx: number;
    rowCount: number;
    draggedIdSet: Set<string>;
    activated: boolean;
    insertSlot: number;
  } | null>(null);

  const autoScrollRafRef = useRef<number | null>(null);

  const displayCount = displayIndices ? displayIndices.length : items.length;

  const latestPropsRef = useRef({
    enabled,
    rowStride,
    items,
    displayIndices,
    displayCount,
    onMoveSingle,
    onMoveBatch,
  });
  useLayoutEffect(() => {
    latestPropsRef.current = {
      enabled,
      rowStride,
      items,
      displayIndices,
      displayCount,
      onMoveSingle,
      onMoveBatch,
    };
  }, [enabled, rowStride, items, displayIndices, displayCount, onMoveSingle, onMoveBatch]);

  const updateDropSlotFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const s = sessionRef.current;
      const el = containerRef.current;
      if (!s || !el) return;

      const listEl = listboxRef?.current;
      const relY = listEl
        ? clientY - listEl.getBoundingClientRect().top
        : clientY - el.getBoundingClientRect().top + el.scrollTop;
      const stride = latestPropsRef.current.rowStride;
      const len = latestPropsRef.current.displayCount;
      const slot = Math.max(0, Math.min(len, Math.round(relY / stride)));
      s.insertSlot = slot;

      if (dropLineRef.current) {
        dropLineRef.current.style.transform = `translateY(${slot * stride - 1}px)`;
      }
      if (dragPillRef.current) {
        const zoom = getDocumentZoom();
        dragPillRef.current.style.transform = `translate3d(${Math.round(clientX / zoom + 14)}px, ${Math.round(clientY / zoom + 12)}px, 0)`;
      }
    },
    [containerRef, listboxRef],
  );

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  const stepAutoScroll = useCallback(() => {
    const s = sessionRef.current;
    const el = containerRef.current;
    if (!s || !s.activated || !el) {
      autoScrollRafRef.current = null;
      return;
    }

    const rect = el.getBoundingClientRect();
    let delta = 0;
    if (s.lastClientY < rect.top + EDGE_SCROLL_ZONE_PX) {
      const ratio = Math.min(1, (rect.top + EDGE_SCROLL_ZONE_PX - s.lastClientY) / EDGE_SCROLL_ZONE_PX);
      delta = -Math.ceil(ratio * MAX_SCROLL_STEP_PX);
    } else if (s.lastClientY > rect.bottom - EDGE_SCROLL_ZONE_PX) {
      const ratio = Math.min(1, (s.lastClientY - (rect.bottom - EDGE_SCROLL_ZONE_PX)) / EDGE_SCROLL_ZONE_PX);
      delta = Math.ceil(ratio * MAX_SCROLL_STEP_PX);
    }

    if (delta !== 0) {
      el.scrollTop += delta;
      updateDropSlotFromPointer(s.lastClientX, s.lastClientY);
    }
    autoScrollRafRef.current = requestAnimationFrame(stepAutoScroll);
  }, [containerRef, updateDropSlotFromPointer]);

  const finishSession = useCallback(
    (commit: boolean) => {
      const s = sessionRef.current;
      // The list may have changed since the pointer last moved.
      if (commit && s?.activated) updateDropSlotFromPointer(s.lastClientX, s.lastClientY);
      sessionRef.current = null;
      stopAutoScroll();
      setDragState({ active: false, count: 0, draggedIdSet: new Set() });

      const latest = latestPropsRef.current;
      if (!commit || !s || !s.activated || !latest.enabled) return;

      const { insertSlot } = s;
      if (s.rowCount > 1) {
        const rows = displayedRows(s.draggedIdSet, latest.items, latest.displayIndices);
        // A dragged row left the list during the drag: the drop no longer means what was picked up.
        if (rows.length === s.rowCount) void latest.onMoveBatch(rows, insertSlot);
        return;
      }

      const fromIdx = findDisplayedRow({ id: s.itemId, displayIdx: s.fromIdx }, latest.items, latest.displayIndices);
      if (fromIdx < 0) return;
      // Convert slot (0..=len) into single-item target index (0..len-1)
      const targetIdx = insertSlot > fromIdx ? insertSlot - 1 : insertSlot;
      const clamped = Math.max(0, Math.min(latest.displayCount - 1, targetIdx));
      if (clamped !== fromIdx) void latest.onMoveSingle(fromIdx, clamped);
    },
    [stopAutoScroll, updateDropSlotFromPointer],
  );

  useLayoutEffect(() => {
    if (!dragState.active || !sessionRef.current) return;
    updateDropSlotFromPointer(sessionRef.current.lastClientX, sessionRef.current.lastClientY);
  }, [dragState.active, updateDropSlotFromPointer]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const s = sessionRef.current;
      if (!s || e.pointerId !== s.pointerId) return;
      s.lastClientX = e.clientX;
      s.lastClientY = e.clientY;

      if (!s.activated) {
        const dist = Math.hypot(e.clientX - s.startX, e.clientY - s.startY);
        if (dist < DRAG_THRESHOLD_PX) return;
        s.activated = true;
        setDragState({
          active: true,
          count: s.rowCount,
          draggedIdSet: s.draggedIdSet,
        });
        if (autoScrollRafRef.current === null) {
          autoScrollRafRef.current = requestAnimationFrame(stepAutoScroll);
        }
      }

      updateDropSlotFromPointer(e.clientX, e.clientY);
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

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKeyDown, true);
      stopAutoScroll();
    };
  }, [finishSession, stepAutoScroll, stopAutoScroll, updateDropSlotFromPointer]);

  const handlePointerDown = useCallback(
    (displayIdx: number, itemId: string, e: React.PointerEvent) => {
      if (!latestPropsRef.current.enabled || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      let rowCount = 1;
      let draggedIdSet = new Set([itemId]);
      if (selectedIds.has(itemId) && selectedIds.size > 1) {
        const rows = displayedRows(selectedIds, items, displayIndices);
        rowCount = rows.length;
        draggedIdSet = new Set(rows.map((d) => items[displayIndices ? displayIndices[d] : d].id));
      }

      sessionRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        itemId,
        fromIdx: displayIdx,
        rowCount,
        draggedIdSet,
        activated: false,
        insertSlot: displayIdx,
      };
    },
    [displayIndices, items, selectedIds],
  );

  return {
    isDragging: dragState.active,
    dragCount: dragState.count,
    draggedIdSet: dragState.draggedIdSet,
    dropLineRef,
    dragPillRef,
    handlePointerDown,
  };
}
