import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { QueueItem } from '../types/queue';
import { clientPointToLocal, getDocumentZoom } from '../utils/canvasDraw';
import { findDisplayedRow } from '../views/player/sections/queue/queueModel';
import { useStableCallback } from './useStableCallback';
import { useWindowEvent } from './useWindowEvent';

export interface UseQueuePointerDragOptions {
  enabled: boolean;
  /** What scrolls. */
  containerRef: React.RefObject<HTMLElement | null>;
  /** What holds the rows, whose top is the first row. */
  listboxRef: React.RefObject<HTMLElement | null>;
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

const NOTHING_DRAGGED: ReadonlySet<string> = new Set();

/** One press on a drag handle, until the pointer is released. */
interface DragSession {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  itemId: string;
  fromIdx: number;
  draggedIds: ReadonlySet<string>;
  /** Whether the pointer has moved far enough to be a drag. */
  activated: boolean;
}

/** How far to scroll per frame while the pointer is near the upper or lower edge. */
function edgeScrollStep(clientY: number, { top, bottom }: DOMRect): number {
  const above = top + EDGE_SCROLL_ZONE_PX - clientY;
  const below = clientY - (bottom - EDGE_SCROLL_ZONE_PX);
  const depth = Math.min(1, Math.max(above, below) / EDGE_SCROLL_ZONE_PX);
  if (depth <= 0) return 0;
  return Math.sign(below - above) * Math.ceil(depth * MAX_SCROLL_STEP_PX);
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
  const [draggedIdSet, setDraggedIdSet] = useState(NOTHING_DRAGGED);
  const isDragging = draggedIdSet.size > 0;
  const dropLineRef = useRef<HTMLDivElement | null>(null);
  const dragPillRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<DragSession | null>(null);
  const scrollFrameRef = useRef(0);

  const displayCount = displayIndices ? displayIndices.length : items.length;

  /** Display positions of the rows with these ids, top to bottom. */
  const displayedRows = (ids: ReadonlySet<string>): number[] => {
    const order = displayIndices ?? items.map((_, index) => index);
    return order.flatMap((index, row) => (ids.has(items[index].id) ? [row] : []));
  };

  /** The gap the pointer is over, counted from 0 above the first row; also moves the line and the label there. */
  const showDropSlot = ({ lastX, lastY }: DragSession): number | null => {
    const list = listboxRef.current;
    if (!list) return null;
    const { y } = clientPointToLocal(list, lastX, lastY);
    const slot = Math.max(0, Math.min(displayCount, Math.round(y / rowStride)));
    if (dropLineRef.current) {
      dropLineRef.current.style.transform = `translateY(${slot * rowStride - 1}px)`;
    }
    if (dragPillRef.current) {
      const zoom = getDocumentZoom();
      dragPillRef.current.style.transform = `translate3d(${Math.round(lastX / zoom + 14)}px, ${Math.round(lastY / zoom + 12)}px, 0)`;
    }
    return slot;
  };

  const scrollAtEdge = useStableCallback(() => {
    const session = sessionRef.current;
    const container = containerRef.current;
    if (!session || !container) return;
    const step = edgeScrollStep(session.lastY, container.getBoundingClientRect());
    if (step !== 0) {
      container.scrollTop += step;
      showDropSlot(session);
    }
    scrollFrameRef.current = requestAnimationFrame(scrollAtEdge);
  });
  useEffect(() => () => cancelAnimationFrame(scrollFrameRef.current), []);

  const endSession = () => {
    sessionRef.current = null;
    cancelAnimationFrame(scrollFrameRef.current);
    setDraggedIdSet(NOTHING_DRAGGED);
  };

  const drop = (session: DragSession) => {
    // The list may have changed since the pointer last moved.
    const slot = showDropSlot(session);
    if (slot === null || !enabled) return;
    if (session.draggedIds.size > 1) {
      const rows = displayedRows(session.draggedIds);
      // A dragged row left the list during the drag: the drop no longer means what was picked up.
      if (rows.length === session.draggedIds.size) void onMoveBatch(rows, slot);
      return;
    }
    const from = findDisplayedRow({ id: session.itemId, displayIdx: session.fromIdx }, items, displayIndices);
    if (from < 0) return;
    // A row that moves down leaves its own place empty above the gap.
    const to = Math.min(displayCount - 1, slot > from ? slot - 1 : slot);
    if (to !== from) void onMoveSingle(from, to);
  };

  // The line and the label are only there from the first render of the drag on.
  const placeMarks = useStableCallback(() => {
    if (sessionRef.current) showDropSlot(sessionRef.current);
  });
  useLayoutEffect(() => {
    if (isDragging) placeMarks();
  }, [isDragging, placeMarks]);

  useWindowEvent('pointermove', (e) => {
    const session = sessionRef.current;
    if (e.pointerId !== session?.pointerId) return;
    session.lastX = e.clientX;
    session.lastY = e.clientY;
    if (!session.activated) {
      if (Math.hypot(e.clientX - session.startX, e.clientY - session.startY) < DRAG_THRESHOLD_PX) return;
      session.activated = true;
      setDraggedIdSet(session.draggedIds);
      scrollFrameRef.current = requestAnimationFrame(scrollAtEdge);
    }
    showDropSlot(session);
  });
  useWindowEvent('pointerup', (e) => {
    const session = sessionRef.current;
    if (e.pointerId !== session?.pointerId) return;
    endSession();
    if (session.activated) drop(session);
  });
  useWindowEvent('pointercancel', (e) => {
    if (e.pointerId === sessionRef.current?.pointerId) endSession();
  });
  useWindowEvent(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !sessionRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      endSession();
    },
    { capture: true },
  );

  const handlePointerDown = useStableCallback((displayIdx: number, itemId: string, e: React.PointerEvent) => {
    if (!enabled || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const draggedIds = selectedIds.has(itemId)
      ? new Set(displayedRows(selectedIds).map((row) => items[displayIndices ? displayIndices[row] : row].id))
      : new Set([itemId]);
    sessionRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      itemId,
      fromIdx: displayIdx,
      draggedIds,
      activated: false,
    };
  });

  return { isDragging, dragCount: draggedIdSet.size, draggedIdSet, dropLineRef, dragPillRef, handlePointerDown };
}
