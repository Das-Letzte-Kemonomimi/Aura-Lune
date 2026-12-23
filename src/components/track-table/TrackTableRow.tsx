import React from 'react';
import { cn } from '../../utils/cn';
import { ALIGN_CLASS } from '../../views/library/sections/libraryColumnCells';
import { libraryColumn, type LibraryColumnId } from '../../views/library/sections/libraryColumnsModel';
import { Checkbox } from '../ui';
import { GripVertical } from '../ui/icons';
import { trackTableRowHeight, trackTableRowSurface } from './rowStyles';

export interface TrackTableRowProps {
  /** Position in the rendered list, for the keyboard and for reordering. */
  position: number;
  rowIndex: number;
  /** Name of the selection checkbox, e.g. "Select Blue Bird". */
  selectLabel: string;
  current: boolean;
  selected: boolean;
  /** The one row in the tab order. */
  focusable: boolean;
  compact: boolean;
  shown: readonly LibraryColumnId[];
  renderCell: (id: LibraryColumnId) => React.ReactNode;
  onPlay: () => void;
  onToggle: (range: boolean) => void;
  /** Shows a grip that starts a reorder. */
  grip?: { label: string; onPointerDown: (e: React.PointerEvent) => void };
  dropSide?: 'before' | 'after';
  dragged?: boolean;
  /** Exact height (px) for a table that renders only its visible rows. */
  height?: number;
}

/** One row of the Library and Playlists tables. A click plays it; Ctrl or Shift and a click select it. */
export function TrackTableRow({
  position,
  rowIndex,
  selectLabel,
  current,
  selected,
  focusable,
  compact,
  shown,
  renderCell,
  onPlay,
  onToggle,
  grip,
  dropSide,
  dragged,
  height,
}: TrackTableRowProps) {
  return (
    <div
      role="row"
      aria-rowindex={rowIndex}
      aria-current={current || undefined}
      data-row={position}
      data-drop={dropSide}
      tabIndex={focusable ? 0 : -1}
      style={height === undefined ? undefined : { height }}
      onClick={(e) => (e.ctrlKey || e.metaKey || e.shiftKey ? onToggle(e.shiftKey) : onPlay())}
      // Shift+click would also select the text between the two rows.
      onMouseDown={(e) => {
        if (e.shiftKey) e.preventDefault();
      }}
      className={cn(
        'track-row group relative grid scroll-mt-11 cursor-pointer grid-cols-(--track-cols) items-center outline-none focus-visible:ring-2 focus-visible:ring-accent-purple focus-visible:ring-inset',
        compact ? trackTableRowHeight.compact : trackTableRowHeight.normal,
        trackTableRowSurface(current, selected),
        dragged && 'opacity-45',
      )}
    >
      <div role="cell" className="flex items-center gap-1 self-stretch pl-1.5" onClick={(e) => e.stopPropagation()}>
        <Checkbox
          aria-label={selectLabel}
          tabIndex={-1}
          checked={selected}
          onChange={(e) => onToggle((e.nativeEvent as MouseEvent).shiftKey === true)}
          className={cn(!selected && 'opacity-55 group-focus-within:opacity-100 group-hover:opacity-100')}
        />
        {grip && (
          <span
            role="presentation"
            title={grip.label}
            onPointerDown={grip.onPointerDown}
            className="cursor-grab touch-none text-fg-muted group-hover:text-fg active:cursor-grabbing"
          >
            <GripVertical size={14} />
          </span>
        )}
      </div>
      {shown.map((id) => (
        <div key={id} role="cell" className={cn('flex min-w-0 items-center px-2', ALIGN_CLASS[libraryColumn(id).align])}>
          {renderCell(id)}
        </div>
      ))}
    </div>
  );
}
