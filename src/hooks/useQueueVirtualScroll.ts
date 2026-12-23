import React, { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PlaybackQueue, QueueItem } from '../types/queue';
import { getTranslations, type Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { growRowHeight } from '../utils/typography';
import { useFontDelta } from './useTypography';
import {
  buildQueueSearchIndex,
  buildShufflePositionLookup,
  computeQueueDurationStats,
  resolveDisplayIndices,
  type QueueViewMode,
} from '../views/player/sections/queue/queueModel';

/** Same heights as the library table's rows (`trackTableRowHeight`: min-h-11 and min-h-8). */
export const QUEUE_ROW_HEIGHT_NORMAL = 44;
export const QUEUE_ROW_GAP_NORMAL = 2;
/** Stride at the default font size. */
export const QUEUE_ROW_STRIDE_NORMAL = QUEUE_ROW_HEIGHT_NORMAL + QUEUE_ROW_GAP_NORMAL;

export const QUEUE_ROW_HEIGHT_COMPACT = 32;
export const QUEUE_ROW_GAP_COMPACT = 2;
/** Stride at the default font size. */
export const QUEUE_ROW_STRIDE_COMPACT = QUEUE_ROW_HEIGHT_COMPACT + QUEUE_ROW_GAP_COMPACT;

const QUEUE_OVERSCAN_ROWS = 7;

export type CurrentTrackVisibility = 'visible' | 'above' | 'below' | 'none';

export interface UseQueueVirtualScrollOptions {
  queue: PlaybackQueue;
  searchQuery: string;
  viewMode: QueueViewMode;
  compactMode: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
  loc?: Translations;
}

export function formatTotalDuration(ms: number, t: Translations = getTranslations()): string {
  if (!ms || ms <= 0) return fmt(t.common.durationMinutes, '0');
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return fmt(t.common.durationHoursMinutes, String(hours), String(minutes));
  }
  return fmt(t.common.durationMinutesSeconds, String(minutes), String(seconds));
}

export function useQueueVirtualScroll({
  queue,
  searchQuery,
  viewMode,
  compactMode,
  containerRef,
  loc,
}: UseQueueVirtualScrollOptions) {
  const formatDuration = useCallback((ms: number) => formatTotalDuration(ms, loc), [loc]);
  const deferredSearch = useDeferredValue(searchQuery);

  const fontDelta = useFontDelta();
  // Compact rows hold one line of text, normal rows two.
  const rowHeight = compactMode
    ? growRowHeight(QUEUE_ROW_HEIGHT_COMPACT, fontDelta, 1)
    : growRowHeight(QUEUE_ROW_HEIGHT_NORMAL, fontDelta, 2);
  const rowStride = rowHeight + (compactMode ? QUEUE_ROW_GAP_COMPACT : QUEUE_ROW_GAP_NORMAL);

  const durationStats = useMemo(
    () =>
      computeQueueDurationStats(
        queue.items,
        queue.current_index,
        queue.shuffle,
        queue.shuffle_order,
        queue.shuffle_cursor,
      ),
    [queue.items, queue.current_index, queue.shuffle, queue.shuffle_order, queue.shuffle_cursor],
  );

  const searchIndex = useMemo(() => buildQueueSearchIndex(queue.items), [queue.items]);

  const shufflePosLookup = useMemo(
    () => buildShufflePositionLookup(queue.items.length, queue.shuffle, queue.shuffle_order),
    [queue.items.length, queue.shuffle, queue.shuffle_order],
  );
  const isShuffledOrder = shufflePosLookup !== null;

  const displayIndices = useMemo(
    () =>
      resolveDisplayIndices(
        queue.items,
        searchIndex,
        deferredSearch,
        viewMode,
        queue.current_index,
        queue.shuffle,
        queue.shuffle_order,
        queue.shuffle_cursor,
      ),
    [
      queue.items,
      searchIndex,
      deferredSearch,
      viewMode,
      queue.current_index,
      queue.shuffle,
      queue.shuffle_order,
      queue.shuffle_cursor,
    ],
  );

  const displayCount = displayIndices ? displayIndices.length : queue.items.length;
  const totalHeight = displayCount > 0 ? displayCount * rowStride : 0;

  const currentDisplayIndex = useMemo(() => {
    const cur = queue.current_index;
    if (cur === null || cur < 0 || cur >= queue.items.length) return -1;
    if (!displayIndices) return cur;
    return displayIndices.indexOf(cur);
  }, [queue.current_index, queue.items.length, displayIndices]);

  const [viewport, setViewport] = useState<{ scrollTop: number; clientHeight: number }>({
    scrollTop: 0,
    clientHeight: 520,
  });

  const rafRef = useRef<number | null>(null);

  const measureViewport = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const scrollTop = el.scrollTop;
    const clientHeight = el.clientHeight || 520;
    setViewport((prev) =>
      prev.scrollTop === scrollTop && prev.clientHeight === clientHeight
        ? prev
        : { scrollTop, clientHeight },
    );
  }, [containerRef]);

  // The scroll container can mount after this hook (the panel shows an empty state until the
  // queue loads), and filling a ref re-runs no effect, so track the node itself.
  const [containerEl, setContainerEl] = useState<HTMLElement | null>(null);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs every render on purpose; an unchanged node bails out
  useLayoutEffect(() => {
    setContainerEl(containerRef.current);
  });

  useEffect(() => {
    const el = containerEl;
    if (!el) return;

    const scheduleMeasure = () => {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        measureViewport();
      });
    };

    el.addEventListener('scroll', scheduleMeasure, { passive: true });
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleMeasure);
      resizeObserver.observe(el);
    } else {
      window.addEventListener('resize', scheduleMeasure, { passive: true });
    }

    measureViewport();

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      el.removeEventListener('scroll', scheduleMeasure);
      if (resizeObserver) {
        resizeObserver.disconnect();
      } else {
        window.removeEventListener('resize', scheduleMeasure);
      }
    };
  }, [containerEl, measureViewport]);

  // Re-measure if item count changes (e.g. search collapses scrollHeight).
  useEffect(() => {
    measureViewport();
  }, [displayCount, rowStride, measureViewport]);

  const rawStart = Math.floor(viewport.scrollTop / rowStride);
  const visibleCount = Math.ceil(viewport.clientHeight / rowStride);
  const startIndex = Math.max(0, Math.min(Math.max(0, displayCount - 1), rawStart - QUEUE_OVERSCAN_ROWS));
  const endIndex = Math.min(displayCount, rawStart + visibleCount + QUEUE_OVERSCAN_ROWS);

  const currentVisibility: CurrentTrackVisibility = useMemo(() => {
    if (currentDisplayIndex < 0) return 'none';
    const top = currentDisplayIndex * rowStride;
    const bottom = top + rowHeight;
    if (bottom <= viewport.scrollTop + 4) return 'above';
    if (top >= viewport.scrollTop + viewport.clientHeight - 4) return 'below';
    return 'visible';
  }, [currentDisplayIndex, rowStride, rowHeight, viewport.scrollTop, viewport.clientHeight]);

  const scrollToDisplayIndex = useCallback(
    (displayIdx: number, align: 'center' | 'nearest' | 'start' = 'center') => {
      const el = containerRef.current;
      if (!el || displayIdx < 0 || displayIdx >= displayCount) return;

      const itemTop = displayIdx * rowStride;
      const clientH = el.clientHeight || viewport.clientHeight;
      let targetTop = itemTop;

      if (align === 'center') {
        targetTop = Math.max(0, itemTop - clientH / 2 + rowHeight / 2);
      } else if (align === 'nearest') {
        const curTop = el.scrollTop;
        if (itemTop >= curTop && itemTop + rowHeight <= curTop + clientH) {
          return;
        }
        targetTop = itemTop < curTop ? itemTop : Math.max(0, itemTop + rowHeight - clientH);
      }

      const distance = Math.abs(el.scrollTop - targetTop);
      el.scrollTo({
        top: targetTop,
        behavior: distance > 2400 ? 'auto' : 'smooth',
      });
    },
    [containerRef, displayCount, rowStride, rowHeight, viewport.clientHeight],
  );

  const getItemAtDisplay = useCallback(
    (displayIdx: number): { item: QueueItem; originalIdx: number } | null => {
      const originalIdx = displayIndices ? displayIndices[displayIdx] : displayIdx;
      const item = queue.items[originalIdx];
      return item ? { item, originalIdx } : null;
    },
    [displayIndices, queue.items],
  );

  return {
    totalQueueDurationMs: durationStats.totalDurationMs,
    remainingCount: durationStats.remainingCount,
    remainingDurationMs: durationStats.remainingDurationMs,
    formatTotalDuration: formatDuration,
    isShuffledOrder,
    shufflePosLookup,
    displayIndices,
    displayCount,
    startIndex,
    endIndex,
    totalHeight,
    rowHeight,
    rowStride,
    currentDisplayIndex,
    currentVisibility,
    scrollToDisplayIndex,
    getItemAtDisplay,
    isSearchFiltering: deferredSearch.trim().length > 0,
  };
}
