import React from 'react';
import { Check, GripVertical } from '../../../../components/ui/icons';
import { trackCardRow } from '../../../../components/ui';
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
  hasAnySelection: boolean;
  canDrag: boolean;
  compact: boolean;
  showCovers: boolean;
  shown: readonly LibraryColumnId[];
  env: QueueCellEnv;
  topPx: number;
  rowHeightPx: number;
  onRowClick: (originalIdx: number, displayIdx: number, id: string, e: React.MouseEvent) => void;
  onToggleSelect: (originalIdx: number, displayIdx: number, id: string, e: React.MouseEvent) => void;
  onDragPointerDown: (displayIdx: number, id: string, e: React.PointerEvent) => void;
}

/**
 * One row of the queue table, styled like a library track row. Its columns follow the table's
 * `--q-cols` grid template, so a resize never re-renders rows. The leading gutter holds the selection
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
  hasAnySelection,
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
      className={trackCardRow(
        isCurrent,
        cn(
          'group absolute inset-x-0 top-0 grid contain-strict cursor-pointer items-center overflow-hidden [grid-template-columns:var(--q-cols)]',
          isBeingDragged && 'opacity-35',
          isFocused && 'ring-1 ring-inset ring-accent-cyan/70',
          isSelected && !isCurrent && 'border-accent-purple/60 bg-accent-purple/15 hover:border-accent-purple/60 hover:bg-accent-purple/15',
          isPlayed && !isCurrent && !isSelected && 'opacity-70',
        ),
      )}
    >
      {/* Leading gutter: selection checkbox + drag grip */}
      <div className="flex h-full items-center gap-1 px-3">
        <button
          type="button"
          role="checkbox"
          aria-checked={isSelected}
          aria-label={loc.queue.selectTrack}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(originalIdx, displayIdx, id, e);
          }}
          className={cn(
            'grid size-4 shrink-0 place-items-center rounded-sm border transition-opacity hover:translate-none hover:shadow-none',
            isSelected
              ? 'border-accent-purple bg-accent-purple text-on-accent opacity-100'
              : hasAnySelection
                ? 'border-line-accent bg-black/25 text-transparent opacity-100 hover:border-accent-purple'
                : 'border-line-accent bg-black/25 text-transparent opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:border-accent-purple',
          )}
        >
          <Check size={11} stroke={3} />
        </button>

        {canDrag ? (
          <span
            role="presentation"
            title={loc.queue.dragHandle}
            onPointerDown={(e) => onDragPointerDown(displayIdx, id, e)}
            onClick={(e) => e.stopPropagation()}
            className="grid size-4 shrink-0 cursor-grab place-items-center text-fg-muted opacity-35 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 active:cursor-grabbing"
          >
            <GripVertical size={13} />
          </span>
        ) : (
          <span className="size-4 shrink-0" aria-hidden="true" />
        )}
      </div>

      {shown.map((columnId) => (
        <div key={columnId} className={cn('flex h-full min-w-0 items-center px-3', ALIGN_CLASS[libraryColumn(columnId).align])}>
          {renderQueueCell(columnId, row, env)}
        </div>
      ))}
    </div>
  );
});
