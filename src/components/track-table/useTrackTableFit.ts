import { useMemo } from 'react';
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
}

/** Fits the chosen columns into a table of `width` px and builds the grid template its rows share. */
export function useTrackTableFit(
  cfg: LibraryTableConfig,
  width: number,
  gutterPx: number,
  actionsWidthPx?: number,
): TrackTableFit {
  const { visible, widths, order } = cfg;
  return useMemo(() => {
    const available = width > 0 ? width - gutterPx : 0;
    const effectiveWidths = actionsWidthPx === undefined ? widths : { ...widths, actions: actionsWidthPx };
    const fit = fitTable({ visible, widths: effectiveWidths, order }, available);
    const leadingTrack = `${gutterPx}px `;
    return { ...fit, available, leadingTrack, template: `${leadingTrack}${gridTemplate(fit.shown, fit.widths)}` };
  }, [visible, widths, order, width, gutterPx, actionsWidthPx]);
}
