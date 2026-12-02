import React from 'react';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import { cn } from '../../../utils/cn';
import { ALIGN_CLASS, renderLibraryCell, type LibraryCellEnv, type LibraryCellRow } from './libraryColumnCells';
import { libraryColumn, type LibraryColumnId } from './libraryColumnsModel';

export interface LibraryTrackRowProps {
  track: TrackRecord;
  /** Position in the whole sorted list (0-based). */
  index: number;
  album: AlbumRecord | undefined;
  shown: readonly LibraryColumnId[];
  isCurrent: boolean;
  isPlaying: boolean;
  compact: boolean;
  showCovers: boolean;
  env: LibraryCellEnv;
}

/**
 * One row of the library track table, styled like a Now Playing queue row. Its columns follow the
 * table's `--lib-cols` grid template, so a resize never re-renders rows. Clicking the row plays it.
 */
export const LibraryTrackRow = React.memo(function LibraryTrackRow({
  track,
  index,
  album,
  shown,
  isCurrent,
  isPlaying,
  compact,
  showCovers,
  env,
}: LibraryTrackRowProps) {
  const row: LibraryCellRow = {
    track,
    index,
    album,
    isCurrent,
    isPlaying,
    compact,
    showCovers,
    artistShown: shown.includes('artist'),
    albumShown: shown.includes('album'),
  };

  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      aria-current={isCurrent || undefined}
      onClick={() => env.actions.play(track)}
      className={cn(
        'group grid scroll-mt-11 cursor-pointer items-center rounded-xl border transition-colors duration-150 [grid-template-columns:var(--lib-cols)]',
        compact ? 'h-11' : 'h-14',
        isCurrent
          ? 'border-accent-pink/70 bg-linear-to-r from-accent-pink/20 via-accent-purple/10 to-transparent'
          : 'border-line bg-white/3 hover:border-line-accent hover:bg-surface-hover',
      )}
    >
      {shown.map((id) => (
        <div key={id} role="cell" className={cn('flex h-full min-w-0 items-center px-3', ALIGN_CLASS[libraryColumn(id).align])}>
          {renderLibraryCell(id, row, env)}
        </div>
      ))}
    </div>
  );
});
