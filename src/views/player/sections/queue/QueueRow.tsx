import React from 'react';
import { RowGutter } from '../../../../components/track-table/RowGutter';
import { trackTableRowSurface } from '../../../../components/track-table/rowStyles';
import { cn } from '../../../../utils/cn';
import { ALIGN_CLASS } from '../../../library/sections/libraryColumnCells';
import { libraryColumn, type LibraryColumnId } from '../../../library/sections/libraryColumnsModel';
import { resolveQueueTrackMetaFromLookup } from '../../queueTrackMeta';
import { renderQueueCell, type QueueCellEnv, type QueueCellRow } from './queueColumnCells';

export interface QueueRowProps extends Omit<QueueCellRow, 'meta' | 'artistShown' | 'albumShown'> {
  isPlayed: boolean;
  isFocused: boolean;
  isBeingDragged: boolean;
  canDrag: boolean;
  shown: readonly LibraryColumnId[];
  env: QueueCellEnv;
  topPx: number;
  rowHeightPx: number;
}

/**
 * One row of the queue table, styled like a library track row. Its columns follow the table's
 * `--track-cols` grid template, so a resize never re-renders rows.
 */
export const QueueRow = React.memo(function QueueRow({
  isPlayed,
  isFocused,
  isBeingDragged,
  canDrag,
  shown,
  env,
  topPx,
  rowHeightPx,
  ...rest
}: QueueRowProps) {
  const { loc, actions } = env;
  const { item, displayIdx, isCurrent, isSelected } = rest;
  const row: QueueCellRow = {
    ...rest,
    meta: resolveQueueTrackMetaFromLookup(item, env.lookup, env.providerMetaByUri),
    artistShown: shown.includes('artist'),
    albumShown: shown.includes('album'),
  };

  return (
    <div
      role="option"
      aria-selected={isSelected}
      aria-current={isCurrent ? 'true' : undefined}
      tabIndex={isFocused ? 0 : -1}
      data-queue-row-idx={displayIdx}
      onClick={(e) => actions.click(row, e)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        actions.openMenu(row, new DOMRect(e.clientX, e.clientY, 0, 0), false);
      }}
      style={{
        height: rowHeightPx,
        transform: `translate3d(0, ${topPx}px, 0)`,
      }}
      className={cn(
        'group absolute inset-x-0 top-0 grid contain-strict cursor-pointer grid-cols-(--track-cols) items-center overflow-hidden outline-none',
        trackTableRowSurface(isCurrent, isSelected),
        isBeingDragged && 'opacity-45',
        isFocused && 'ring-2 ring-accent-purple ring-inset',
        isPlayed && !isCurrent && !isSelected && 'opacity-70',
      )}
    >
      <RowGutter
        label={loc.queue.selectTrack}
        selected={isSelected}
        onToggle={(range) => actions.toggleSelected(row, range)}
        gripLabel={loc.queue.dragHandle}
        onGripDown={canDrag ? (e) => actions.startDrag(row, e) : undefined}
      />
      {shown.map((columnId) => (
        <div key={columnId} className={cn('flex h-full min-w-0 items-center px-2', ALIGN_CLASS[libraryColumn(columnId).align])}>
          {renderQueueCell(columnId, row, env)}
        </div>
      ))}
    </div>
  );
});
