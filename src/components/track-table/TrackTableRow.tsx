import React from 'react';
import { cn } from '../../utils/cn';
import { fmt } from '../../utils/fmt';
import { ALIGN_CLASS, TRACK_CELLS, type TableTrack, type TrackCellEnv } from '../../views/library/sections/libraryColumnCells';
import { libraryColumn, type LibraryColumnId } from '../../views/library/sections/libraryColumnsModel';
import { RowGutter } from './RowGutter';
import { trackTableRowSurface } from './rowStyles';

export interface TrackTableRowProps extends TableTrack {
  /** Position in the rendered list, for the keyboard and for reordering. */
  position: number;
  rowIndex: number;
  shown: readonly LibraryColumnId[];
  isCurrent: boolean;
  selected: boolean;
  /** The one row in the tab order. */
  focusable: boolean;
  compact: boolean;
  showCovers: boolean;
  /** Exact height (px): the table renders only its visible rows. */
  height: number;
  env: TrackCellEnv;
  /** Shows a grip that starts a reorder. */
  onDragStart?: (index: number, e: React.PointerEvent) => void;
  dropSide?: 'before' | 'after';
  dragged?: boolean;
}

/**
 * One row of the Library and Playlists tables. A click plays it; Ctrl or Shift and a click select it.
 * Memoised: a page of rows re-renders only where data changed.
 */
export const TrackTableRow = React.memo(function TrackTableRow({
  track,
  index,
  album,
  position,
  rowIndex,
  shown,
  isCurrent,
  selected,
  focusable,
  compact,
  showCovers,
  height,
  env,
  onDragStart,
  dropSide,
  dragged,
}: TrackTableRowProps) {
  const { loc, actions } = env;
  const row = {
    track,
    index,
    album,
    isCurrent,
    compact,
    showCovers,
    artistShown: shown.includes('artist'),
    albumShown: shown.includes('album'),
  };
  return (
    <div
      role="row"
      aria-rowindex={rowIndex}
      aria-current={isCurrent || undefined}
      data-row={position}
      data-drop={dropSide}
      tabIndex={focusable ? 0 : -1}
      style={{ height }}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) actions.toggleSelected(row, e.shiftKey);
        else actions.play(row);
      }}
      // Shift+click would also select the text between the two rows.
      onMouseDown={(e) => {
        if (e.shiftKey) e.preventDefault();
      }}
      className={cn(
        'track-row group relative grid scroll-mt-11 cursor-pointer grid-cols-(--track-cols) items-center outline-none focus-visible:ring-2 focus-visible:ring-accent-purple focus-visible:ring-inset',
        trackTableRowSurface(isCurrent, selected),
        dragged && 'opacity-45',
      )}
    >
      <RowGutter
        role="cell"
        label={fmt(loc.library.selectRow, track.title)}
        selected={selected}
        onToggle={(range) => actions.toggleSelected(row, range)}
        gripLabel={loc.queue.dragHandle}
        onGripDown={onDragStart && ((e) => onDragStart(index, e))}
      />
      {shown.map((id) => (
        <div key={id} role="cell" className={cn('flex min-w-0 items-center px-2', ALIGN_CLASS[libraryColumn(id).align])}>
          {TRACK_CELLS[id](row, env)}
        </div>
      ))}
    </div>
  );
});
