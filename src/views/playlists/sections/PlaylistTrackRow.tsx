import React from 'react';
import { TrackTableRow } from '../../../components/track-table/TrackTableRow';
import { Heart, Plus, Trash2 } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { renderLibraryCell, type LibraryCellEnv } from '../../library/sections/libraryColumnCells';
import type { LibraryColumnId } from '../../library/sections/libraryColumnsModel';
import { TrackAction, TrackRowMenu, type TrackMenuEntry } from '../../library/sections/trackRowParts';

/** Row handlers that never change, so a row renders again only when its own props do. */
export interface PlaylistRowHandlers {
  play: (track: TrackRecord, entryIndex: number) => void;
  toggle: (entryIndex: number, range: boolean) => void;
  menuEntries: (track: TrackRecord, entryIndex: number, album: AlbumRecord | undefined) => TrackMenuEntry[];
  startDrag: (entryIndex: number, e: React.PointerEvent) => void;
  remove: (entryIndex: number, trackId: number, e: React.MouseEvent) => void;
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
  const dim = current ? undefined : 'opacity-45 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100';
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
      renderCell={(id) =>
        id === 'actions' ? (
          <div className="flex items-center justify-center gap-0.5">
            <TrackAction
              label={track.is_favorite ? loc.library.removeFromFavorites : loc.library.addToFavorites}
              tone={track.is_favorite ? 'pink' : 'neutral'}
              onClick={(e) => env.actions.toggleFavorite(track.id, e)}
              className={track.is_favorite ? undefined : dim}
            >
              <Heart fill={track.is_favorite ? 'currentColor' : 'none'} />
            </TrackAction>
            <TrackAction label={loc.library.addToQueue} tone="neutral" onClick={(e) => env.actions.addToQueue(track, e)} className={dim}>
              <Plus />
            </TrackAction>
            <TrackAction
              label={loc.playlists.removeTrack}
              tone="neutral"
              onClick={(e) => handlers.remove(entryIndex, track.id, e)}
              className={cn(dim, 'hover:text-accent-red')}
            >
              <Trash2 />
            </TrackAction>
            <TrackRowMenu label={loc.library.moreActions} entries={handlers.menuEntries(track, entryIndex, album)} className={dim} />
          </div>
        ) : (
          renderLibraryCell(id, row, env)
        )
      }
      onPlay={() => handlers.play(track, entryIndex)}
      onToggle={(range) => handlers.toggle(entryIndex, range)}
      grip={canReorder ? { label: loc.queue.dragHandle, onPointerDown: (e) => handlers.startDrag(entryIndex, e) } : undefined}
      dropSide={dropSide}
      dragged={dragged}
    />
  );
});
