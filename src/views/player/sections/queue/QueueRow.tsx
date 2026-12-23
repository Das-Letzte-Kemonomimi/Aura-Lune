import React from 'react';
import { GripVertical } from '../../../../components/ui/icons';
import { trackTableRowSurface } from '../../../../components/track-table';
import { Checkbox } from '../../../../components/ui';
import type { AlbumRecord, TrackRecord } from '../../../../types/library';
import { cn } from '../../../../utils/cn';
import { ALIGN_CLASS } from '../../../library/sections/libraryColumnCells';
import { libraryColumn, type LibraryColumnId } from '../../../library/sections/libraryColumnsModel';
import { renderQueueCell, type QueueCellEnv, type QueueCellRow } from './queueColumnCells';

export interface QueueRowProps {
  id: string;
  displayIdx: number;
  originalIdx: number;
  trackNumber: number;
  title: string;
  artist: string;
  album: string | null;
  uri: string;
  cover: string | null;
  format: string;
  sampleRate: number | undefined;
  bitDepth: number | null | undefined;
  formattedDuration: string;
  track: TrackRecord | undefined;
  albumRecord: AlbumRecord | null | undefined;
  isCurrent: boolean;
  isPlayed: boolean;
  isSelected: boolean;
  isFocused: boolean;
  isBeingDragged: boolean;
  canDrag: boolean;
  compact: boolean;
  showCovers: boolean;
  shown: readonly LibraryColumnId[];
  env: QueueCellEnv;
  topPx: number;
  rowHeightPx: number;
  onRowClick: (originalIdx: number, displayIdx: number, id: string, e: React.MouseEvent) => void;
  onToggleSelect: (displayIdx: number, id: string, range: boolean) => void;
  onDragPointerDown: (displayIdx: number, id: string, e: React.PointerEvent) => void;
}

/**
 * One row of the queue table, styled like a library track row. Its columns follow the table's
 * `--track-cols` grid template, so a resize never re-renders rows. The leading gutter holds the selection
 * checkbox and the drag grip; the rest comes from `renderQueueCell`.
 */
export const QueueRow: React.FC<QueueRowProps> = React.memo(({
  id,
  displayIdx,
  originalIdx,
  trackNumber,
  title,
  artist,
  album,
  uri,
  cover,
  format,
  sampleRate,
  bitDepth,
  formattedDuration,
  track,
  albumRecord,
  isCurrent,
  isPlayed,
  isSelected,
  isFocused,
  isBeingDragged,
  canDrag,
  compact,
  showCovers,
  shown,
  env,
  topPx,
  rowHeightPx,
  onRowClick,
  onToggleSelect,
  onDragPointerDown,
}) => {
  const { loc, actions } = env;
  const row: QueueCellRow = {
    id,
    originalIdx,
    displayIdx,
    trackNumber,
    title,
    artist,
    album,
    uri,
    cover,
    format,
    sampleRate,
    bitDepth,
    formattedDuration,
    track,
    albumRecord,
    isCurrent,
    isSelected,
    compact,
    showCovers,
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
      onClick={(e) => onRowClick(originalIdx, displayIdx, id, e)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        actions.openMenu(originalIdx, id, { top: e.clientY, bottom: e.clientY, left: e.clientX, right: e.clientX }, e);
      }}
      style={{
        height: rowHeightPx,
        transform: `translate3d(0, ${topPx}px, 0)`,
      }}
      className={cn(
        'group absolute inset-x-0 top-0 grid contain-strict cursor-pointer items-center overflow-hidden outline-none [grid-template-columns:var(--track-cols)]',
        trackTableRowSurface(isCurrent, isSelected),
        isBeingDragged && 'opacity-45',
        isFocused && 'ring-2 ring-accent-purple ring-inset',
        isPlayed && !isCurrent && !isSelected && 'opacity-70',
      )}
    >
      {/* Leading gutter: selection checkbox and drag grip */}
      <div className="flex h-full items-center gap-1 pl-1.5" onClick={(e) => e.stopPropagation()}>
        <Checkbox
          aria-label={loc.queue.selectTrack}
          tabIndex={-1}
          checked={isSelected}
          onChange={(e) => onToggleSelect(displayIdx, id, (e.nativeEvent as MouseEvent).shiftKey === true)}
          className={cn(!isSelected && 'opacity-55 group-focus-within:opacity-100 group-hover:opacity-100')}
        />
        {canDrag && (
          <span
            role="presentation"
            title={loc.queue.dragHandle}
            onPointerDown={(e) => onDragPointerDown(displayIdx, id, e)}
            className="cursor-grab touch-none text-fg-muted group-hover:text-fg active:cursor-grabbing"
          >
            <GripVertical size={14} />
          </span>
        )}
      </div>

      {shown.map((columnId) => (
        <div key={columnId} className={cn('flex h-full min-w-0 items-center px-2', ALIGN_CLASS[libraryColumn(columnId).align])}>
          {renderQueueCell(columnId, row, env)}
        </div>
      ))}
    </div>
  );
});
