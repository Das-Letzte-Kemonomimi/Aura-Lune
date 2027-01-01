import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFontDelta } from '../../hooks/useTypography';
import { useVirtualScroll } from '../../hooks/useVirtualScroll';
import type { LibraryTrackGroup } from '../../types/library';
import { growRowHeight } from '../../utils/typography';
import { buildLibraryRows, itemIndexOf, rowOffsets } from '../../views/library/sections/libraryRowsModel';
import { TRACK_ROW_GAP_PX, trackTableRowHeightPx } from './rowStyles';

/** Rows kept above and below the visible ones: more than a Page key moves, so only Home and End leave them. */
const OVERSCAN_ROWS = 12;
/** Heights (px) of a group heading at the default font size, with and without an album cover. */
const HEADING_HEIGHT_PX = { cover: 70, text: 62 } as const;
const NO_GROUPS: readonly LibraryTrackGroup[] = [];

interface TrackRowsOptions {
  trackCount: number;
  compact: boolean;
  groups?: readonly LibraryTrackGroup[];
  /** Group headings show an album cover. */
  groupCovers?: boolean;
}

/** The lines of a track table that are near the visible part of the page, and how to get to the others. */
export function useTrackRows({ trackCount, compact, groups = NO_GROUPS, groupCovers = false }: TrackRowsOptions) {
  const rowsRef = useRef<HTMLDivElement>(null);
  /** The page's scroller, which the table shares with the header of its view. */
  const scrollerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    scrollerRef.current = rowsRef.current?.closest('main') ?? null;
  });

  const fontDelta = useFontDelta();
  const rowHeight = trackTableRowHeightPx(compact, fontDelta);
  // Counts three lines for its two, to leave room for their line height.
  const headingHeight = growRowHeight(HEADING_HEIGHT_PX[groupCovers ? 'cover' : 'text'], fontDelta, 3);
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

  /** Scrolls the track at `position` to the middle of the view. */
  const scrollToRow = useCallback(
    (position: number) => {
      const index = itemIndexOf(items, position);
      if (index >= 0) scrollToIndex(index);
    },
    [items, scrollToIndex],
  );

  // A row that is not rendered yet gets the focus once the list has scrolled there.
  const [pendingFocus, focusWhenShown] = useState<number | null>(null);
  useEffect(() => {
    if (pendingFocus === null) return;
    const row = rowsRef.current?.querySelector<HTMLElement>(`[data-row="${pendingFocus}"]`);
    if (!row) return;
    focusWhenShown(null);
    row.focus();
  }, [pendingFocus, visibleItems]);

  const scrollAndFocus = useCallback(
    (position: number) => {
      scrollToRow(position);
      focusWhenShown(position);
    },
    [scrollToRow],
  );

  /** The rendered row nearest to `position`: the tab stop has to be one, so Tab always reaches the list. */
  const nearestRendered = (position: number): number => {
    const tracks = visibleItems.filter((item) => item.kind === 'track');
    return Math.min(Math.max(position, tracks.at(0)?.position ?? 0), tracks.at(-1)?.position ?? 0);
  };

  return {
    rowsRef,
    rowHeight,
    headingHeight,
    visibleItems,
    topSpacerHeight,
    bottomSpacerHeight,
    scrollToRow,
    scrollAndFocus,
    focusWhenShown,
    nearestRendered,
  };
}
