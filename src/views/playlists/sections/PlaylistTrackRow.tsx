import React, { useMemo } from 'react';
import { TrackTableRow } from '../../../components/track-table';
import type { Translations } from '../../../i18n';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import { renderLibraryCell, type LibraryCellEnv } from '../../library/sections/libraryColumnCells';
import type { LibraryColumnId } from '../../library/sections/libraryColumnsModel';
import type { TrackMenuEntry } from '../../library/sections/trackRowParts';

/** Row handlers that never change, so a row renders again only when its own props do. */
export interface PlaylistRowHandlers {
  play: (track: TrackRecord, entryIndex: number) => void;
  toggle: (entryIndex: number, range: boolean) => void;
  menuEntries: (track: TrackRecord, entryIndex: number, album: AlbumRecord | undefined) => TrackMenuEntry[];
  startDrag: (entryIndex: number, e: React.PointerEvent) => void;
}

export interface PlaylistTrackRowProps {
  track: TrackRecord;
  /** Place in the playlist. */
  entryIndex: number;
  /** Place in the shown list. */
  position: number;
  album: AlbumRecord | undefined;
  current: boolean;
  selected: boolean;
  focusable: boolean;
  dragged: boolean;
  dropSide: 'before' | 'after' | undefined;
  canReorder: boolean;
  compact: boolean;
  showCovers: boolean;
  shown: readonly LibraryColumnId[];
  height: number;
  env: LibraryCellEnv;
  handlers: PlaylistRowHandlers;
  loc: Translations;
}

/** One song of a playlist. */
export const PlaylistTrackRow = React.memo(function PlaylistTrackRow({
  track,
  entryIndex,
  position,
  album,
  current,
  selected,
  focusable,
  dragged,
  dropSide,
  canReorder,
  compact,
  showCovers,
  shown,
  height,
  env,
  handlers,
  loc,
}: PlaylistTrackRowProps) {
  // The menu needs the song's place in the playlist, which the shared cells do not know.
  const rowEnv = useMemo<LibraryCellEnv>(
    () => ({ ...env, actions: { ...env.actions, menuEntries: () => handlers.menuEntries(track, entryIndex, album) } }),
    [album, entryIndex, env, handlers, track],
  );
  const row = {
    track,
    index: entryIndex,
    album,
    isCurrent: current,
    compact,
    showCovers,
    artistShown: shown.includes('artist'),
    albumShown: shown.includes('album'),
  };
  return (
    <TrackTableRow
      position={position}
      rowIndex={position + 2}
      selectLabel={fmt(loc.library.selectRow, track.title)}
      current={current}
      selected={selected}
      focusable={focusable}
      compact={compact}
      shown={shown}
      height={height}
      renderCell={(id) => renderLibraryCell(id, row, rowEnv)}
      onPlay={() => handlers.play(track, entryIndex)}
      onToggle={(range) => handlers.toggle(entryIndex, range)}
      grip={canReorder ? { label: loc.queue.dragHandle, onPointerDown: (e) => handlers.startDrag(entryIndex, e) } : undefined}
      dropSide={dropSide}
      dragged={dragged}
    />
  );
});
