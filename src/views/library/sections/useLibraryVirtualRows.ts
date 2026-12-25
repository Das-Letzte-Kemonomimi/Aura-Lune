import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TRACK_ROW_GAP_PX, trackTableRowHeightPx } from '../../../components/track-table/rowStyles';
import { useFontDelta } from '../../../hooks/useTypography';
import { useVirtualScroll } from '../../../hooks/useVirtualScroll';
import type { LibraryTrackGroup } from '../../../types/library';
import { buildLibraryRows, itemIndexOf, rowOffsets } from './libraryRowsModel';
import { trackGroupRowHeightPx } from './trackGroupRowHeight';

/** Rows kept above and below the visible ones: more than a Page key moves, so only Home and End leave them. */
const OVERSCAN_ROWS = 12;

export interface LibraryVirtualRowsOptions {
  trackCount: number;
  groups: readonly LibraryTrackGroup[];
  compact: boolean;
  /** Group headings show an album cover. */
  groupCovers: boolean;
}

/** The lines of the library table that are near the visible part of the page, and how to get to the others. */
export function useLibraryVirtualRows({ trackCount, groups, compact, groupCovers }: LibraryVirtualRowsOptions) {
  const rowsRef = useRef<HTMLDivElement>(null);
  /** The page's scroller, which the table shares with the library's header. */
  const scrollerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    scrollerRef.current = rowsRef.current?.closest('main') ?? null;
  });

  const fontDelta = useFontDelta();
  const rowHeight = trackTableRowHeightPx(compact, fontDelta);
  const headingHeight = trackGroupRowHeightPx(groupCovers, fontDelta);
  const items = useMemo(() => buildLibraryRows(trackCount, groups), [groups, trackCount]);
  const offsets = useMemo(
    () => rowOffsets(items, rowHeight + TRACK_ROW_GAP_PX, headingHeight + TRACK_ROW_GAP_PX),
    [headingHeight, items, rowHeight],
  );
  const { startIndex, endIndex, topSpacerHeight, bottomSpacerHeight, scrollToIndex } = useVirtualScroll({
    itemCount: items.length,
    itemHeight: rowHeight + TRACK_ROW_GAP_PX,
    offsets,
    containerRef: scrollerRef,
    tableRef: rowsRef,
    overscan: OVERSCAN_ROWS,
  });
  const visibleItems = useMemo(() => items.slice(startIndex, endIndex), [endIndex, items, startIndex]);

  /** Scrolls the track at `position` on this page to the middle of the view. */
  const scrollToRow = useCallback(
    (position: number) => {
      const index = itemIndexOf(items, position);
      if (index >= 0) scrollToIndex(index);
    },
    [items, scrollToIndex],
  );

  // A row that is not rendered yet gets the focus once the list has scrolled there.
  const [pendingFocus, setPendingFocus] = useState<number | null>(null);
  const focusRowAt = useCallback(
    (position: number) => {
      scrollToRow(position);
      setPendingFocus(position);
    },
    [scrollToRow],
  );
  useEffect(() => {
    if (pendingFocus === null) return;
    const row = rowsRef.current?.querySelector<HTMLElement>(`[data-row="${pendingFocus}"]`);
    if (!row) return;
    setPendingFocus(null);
    row.focus();
  }, [pendingFocus, visibleItems]);

  return { rowsRef, rowHeight, headingHeight, visibleItems, topSpacerHeight, bottomSpacerHeight, scrollToRow, focusRowAt };
}
