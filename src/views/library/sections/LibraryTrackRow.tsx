import React from 'react';
import { TrackTableRow } from '../../../components/track-table/TrackTableRow';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import { renderLibraryCell, type LibraryCellEnv, type LibraryCellRow } from './libraryColumnCells';
import type { LibraryColumnId } from './libraryColumnsModel';

export interface LibraryTrackRowProps {
  track: TrackRecord;
  /** Position in the whole sorted list (0-based). */
  index: number;
  /** Position among the rows on this page. */
  position: number;
  album: AlbumRecord | undefined;
  shown: readonly LibraryColumnId[];
  isCurrent: boolean;
  selected: boolean;
  focusable: boolean;
  compact: boolean;
  showCovers: boolean;
  /** Exact height (px): the table renders only its visible rows. */
  height: number;
  env: LibraryCellEnv;
  onToggle: (trackId: number, range: boolean) => void;
}

/** One row of the library track table. Memoised: a page of rows re-renders only where data changed. */
export const LibraryTrackRow = React.memo(function LibraryTrackRow({
  track,
  index,
  position,
  album,
  shown,
  isCurrent,
  selected,
  focusable,
  compact,
  showCovers,
  height,
  env,
  onToggle,
}: LibraryTrackRowProps) {
  const row: LibraryCellRow = {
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
    <TrackTableRow
      position={position}
      rowIndex={index + 2}
      selectLabel={fmt(env.loc.library.selectRow, track.title)}
      current={isCurrent}
      selected={selected}
      focusable={focusable}
      compact={compact}
      shown={shown}
      height={height}
      renderCell={(id) => renderLibraryCell(id, row, env)}
      onPlay={() => env.actions.play(track)}
      onToggle={(range) => onToggle(track.id, range)}
    />
  );
});
