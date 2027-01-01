import { type RefObject, useMemo, useRef, useState } from 'react';
import { useNodeWidth } from '../../hooks/useElementWidth';
import {
  fitTable,
  gridTemplate,
  type LibraryTableConfig,
  type TableFit,
} from '../../views/library/sections/libraryColumnsModel';

/** Width (px) of the leading track that holds the selection checkbox. */
export const CHECKBOX_GUTTER_PX = 32;
/** Width (px) of the leading track that holds the checkbox and the drag grip. */
export const GRIP_GUTTER_PX = 52;

export interface TrackTableFit extends TableFit {
  /** Width (px) the columns may fill; `0` = not measured yet. */
  available: number;
  /** The gutter's grid track, to put in front of any column template. */
  leadingTrack: string;
  /** `grid-template-columns` of the header and every row. */
  template: string;
  /** The element holding `template` in its `--track-cols` variable. */
  tableRef: RefObject<HTMLDivElement | null>;
}

/**
 * Fits the chosen columns into the table and builds the grid template its rows share. `measureRef`
 * goes on an empty element as wide as the rows; the table may mount later (behind an empty state).
 */
export function useTrackTableFit(cfg: LibraryTableConfig, gutterPx: number, actionsWidthPx?: number) {
  const { visible, widths, order } = cfg;
  const tableRef = useRef<HTMLDivElement>(null);
  const [measureEl, measureRef] = useState<HTMLDivElement | null>(null);
  const width = useNodeWidth(measureEl);
  const fit = useMemo<TrackTableFit>(() => {
    const available = width > 0 ? width - gutterPx : 0;
    const effectiveWidths = actionsWidthPx === undefined ? widths : { ...widths, actions: actionsWidthPx };
    const columns = fitTable({ visible, widths: effectiveWidths, order }, available);
    const leadingTrack = `${gutterPx}px `;
    return { ...columns, available, leadingTrack, template: `${leadingTrack}${gridTemplate(columns.shown, columns.widths)}`, tableRef };
  }, [visible, widths, order, width, gutterPx, actionsWidthPx]);
  return { fit, measureRef };
}
