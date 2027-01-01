import type React from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { GRIP_GUTTER_PX, useTrackTableFit } from '../../../components/track-table/useTrackTableFit';
import { TrackTableFooter } from '../../../components/track-table/TrackTableFooter';
import { TrackTableHeader } from '../../../components/track-table/TrackTableHeader';
import { TrackTableRow } from '../../../components/track-table/TrackTableRow';
import { sumTracks, TRACK_ROW_GAP_PX } from '../../../components/track-table/rowStyles';
import { useRowKeyboard } from '../../../components/track-table/useRowKeyboard';
import { useRowSelection } from '../../../components/track-table/useRowSelection';
import { useTrackRows } from '../../../components/track-table/useTrackRows';
import { Button, EmptyState } from '../../../components/ui';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  BarChart3,
  Disc,
  FolderOpen,
  FolderPlus,
  ListMusic,
  ListPlus,
  Play,
  Radio,
  Sliders,
  Tag as TagIcon,
  Trash2,
  Users,
} from '../../../components/ui/icons';
import type { LibraryTableConfigApi } from '../../../hooks/useLibraryTableConfig';
import { useStableCallback } from '../../../hooks/useStableCallback';
import type { Translations } from '../../../i18n';
import { requestSongCredits, requestSongRadio } from '../../../state/songActions';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import type { Playlist } from '../../../types/playlist';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { fmt } from '../../../utils/fmt';
import type { PlaylistOrigin, PlaylistRef } from '../../../utils/playlistOrigins';
import { LibraryBulkActions } from '../../library/sections/LibraryBulkActions';
import { useCellEnv, type TableTrack, type TrackCellEnv } from '../../library/sections/libraryColumnCells';
import type { LibraryColumnId } from '../../library/sections/libraryColumnsModel';
import type { LibrarySortField } from '../../library/sections/trackModel';
import { TrackAction, type TrackMenuEntry } from '../../library/sections/trackRowParts';
import type { PlaylistTrackEntry, SortDirection } from '../playlistModel';
import { usePlaylistPointerDrag } from './usePlaylistPointerDrag';

/** Room for Favourite, Queue, Remove from playlist and More inline icon buttons. */
const PLAYLIST_ACTIONS_WIDTH_PX = 136;

interface PlaylistTrackTableProps {
  playlist: Playlist;
  entries: readonly PlaylistTrackEntry[];
  totalTracksCount: number;
  albumsById: ReadonlyMap<number, AlbumRecord>;
  activeTrackId: number | null;
  currentPlayingTrack: TrackRecord | null;
  nowPlayingPlaylist: PlaylistOrigin | null;
  table: LibraryTableConfigApi;
  onHiddenByFitChange: (hidden: readonly LibraryColumnId[]) => void;
  sortField: LibrarySortField;
  sortDir: SortDirection;
  onSort: (field: LibrarySortField) => void;
  /** Changes with the playlist's songs or their order: rows are known by position, so a selection ends there. */
  contentKey: string;
  canReorder: boolean;
  loc: Translations;
  onPlayTrackAt: (track: TrackRecord, entryIndex: number, playlistRef: PlaylistRef) => void;
  onPlayTracks: (tracks: TrackRecord[]) => void;
  onQueueTracks: (tracks: TrackRecord[]) => void;
  onAddTracksToPlaylist: (tracks: TrackRecord[]) => void;
  onAddTrackToQueue: (track: TrackRecord, e: React.MouseEvent) => void;
  onAddTrackNext: (track: TrackRecord, e: React.MouseEvent) => void;
  onToggleFavorite: (trackId: number, e?: React.MouseEvent) => void;
  onSetRating: (trackId: number, stars: number) => void;
  onShowStats: (track: TrackRecord) => void;
  onRemoveEntry: (playlistId: number, entryIndex: number, trackId: number, e: React.MouseEvent) => void;
  onRemoveEntries: (entryIndices: number[]) => void;
  onMoveEntries: (fromIndices: number[], insertSlot: number) => void;
  onOpenAlbum: (album: AlbumRecord) => void;
  onEditTags: (track: TrackRecord) => void;
  onCreateStemProject: (track: TrackRecord) => void;
  onOpenContainingFolder: (path: string, e: React.MouseEvent) => void;
  onOpenAddTracks: () => void;
  onClearFilters: () => void;
}

const entryKey = (entry: PlaylistTrackEntry): number => entry.entryIndex;

/**
 * Songs of the open playlist in the shared track table. In the playlist's own order the rows can be
 * dragged by their grip, or moved with Alt and the arrow keys.
 */
export function PlaylistTrackTable(props: PlaylistTrackTableProps) {
  const {
    playlist,
    entries,
    totalTracksCount,
    albumsById,
    activeTrackId,
    currentPlayingTrack,
    nowPlayingPlaylist,
    table,
    onHiddenByFitChange,
    sortField,
    sortDir,
    onSort,
    contentKey,
    canReorder,
    loc,
    onMoveEntries,
  } = props;
  const { cfg } = table;
  const { rowsRef, rowHeight, visibleItems, topSpacerHeight, bottomSpacerHeight, scrollAndFocus, focusWhenShown, nearestRendered } =
    useTrackRows({ trackCount: entries.length, compact: cfg.compact });
  const { fit, measureRef } = useTrackTableFit(cfg, GRIP_GUTTER_PX, PLAYLIST_ACTIONS_WIDTH_PX);
  const { hiddenByFit, shown } = fit;
  useEffect(() => onHiddenByFitChange(hiddenByFit), [hiddenByFit, onHiddenByFitChange]);

  const selection = useRowSelection(entries, entryKey, contentKey);
  const { chosen, selected, toggle } = selection;
  const selectedIndices = useMemo(() => new Set(selected.keys()), [selected]);
  const chosenIndices = [...selectedIndices].sort((a, b) => a - b);
  const { drag, dragPillRef, handlePointerDown } = usePlaylistPointerDrag({
    enabled: canReorder,
    rowsRef,
    selectedIndices,
    onMove: onMoveEntries,
  });
  const startDrag = useStableCallback(handlePointerDown);

  const { focusRow, rowGroupProps } = useRowKeyboard({
    rowCount: entries.length,
    onPlay: (position) => {
      const { track, entryIndex } = entries[position];
      props.onPlayTrackAt(track, entryIndex, { id: playlist.id, name: playlist.name });
    },
    onToggle: (position, range) => toggle(entries[position].entryIndex, range),
    onReorder: canReorder
      ? (from, delta) => {
          const to = from + delta;
          if (to < 0 || to >= entries.length) return;
          // The focus follows the row to its new place.
          focusWhenShown(to);
          onMoveEntries([from], delta < 0 ? to : to + 1);
        }
      : undefined,
    onReveal: scrollAndFocus,
    onSelectAll: selection.toggleAll,
    onClear: selection.clear,
    hasSelection: selected.size > 0,
    resetKey: contentKey,
  });

  // Row handlers read the latest props when they run, so the memoised rows do not re-render for them.
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const cellEnv = useCellEnv(loc);
  const env = useMemo<TrackCellEnv>(() => {
    const play = ({ track, index }: TableTrack) => {
      const { onPlayTrackAt, playlist: { id, name } } = latest.current;
      onPlayTrackAt(track, index, { id, name });
    };
    const remove = ({ track, index }: TableTrack, e: React.MouseEvent) =>
      latest.current.onRemoveEntry(latest.current.playlist.id, index, track.id, e);
    const entry = (label: string, Icon: typeof Play, onSelect: TrackMenuEntry['onSelect'], danger?: boolean): TrackMenuEntry => ({
      label,
      icon: <Icon size={15} />,
      danger,
      onSelect,
    });
    return {
      ...cellEnv,
      actions: {
        play,
        toggleSelected: ({ index }, range) => toggle(index, range),
        toggleFavorite: (trackId, e) => latest.current.onToggleFavorite(trackId, e),
        addToQueue: (track, e) => latest.current.onAddTrackToQueue(track, e),
        openStats: (track) => latest.current.onShowStats(track),
        rate: (trackId, stars) => latest.current.onSetRating(trackId, stars),
        openFolder: (path, e) => latest.current.onOpenContainingFolder(path, e),
        extraButton: (row, className) => (
          <TrackAction
            label={loc.playlists.removeTrack}
            tone="neutral"
            onClick={(e) => remove(row, e)}
            className={cn(className, 'hover:text-accent-red')}
          >
            <Trash2 />
          </TrackAction>
        ),
        menuEntries: (row) => {
          const { track, index, album } = row;
          const move = (slot: number) => () => latest.current.onMoveEntries([index], slot);
          return [
            entry(loc.playlists.playFromHere, Play, () => play(row)),
            entry(loc.queue.playNext, ListPlus, (e) => latest.current.onAddTrackNext(track, e)),
            ...(canReorder && index > 0 ? [entry(loc.queue.moveUp, ArrowUp, move(index - 1))] : []),
            ...(canReorder && index < totalTracksCount - 1 ? [entry(loc.queue.moveDown, ArrowDown, move(index + 2))] : []),
            entry(loc.library.addToPlaylist, FolderPlus, () => latest.current.onAddTracksToPlaylist([track])),
            ...(album ? [entry(album.title, Disc, () => latest.current.onOpenAlbum(album))] : []),
            entry(loc.library.tagEditorTooltip, TagIcon, () => latest.current.onEditTags(track)),
            entry(loc.library.createStemProjectTooltip, Sliders, () => latest.current.onCreateStemProject(track)),
            entry(loc.discovery.startRadio, Radio, () => requestSongRadio(track.id)),
            entry(loc.credits.menuItem, Users, () => requestSongCredits(track.id)),
            entry(loc.player.trackStats, BarChart3, () => latest.current.onShowStats(track)),
            entry(loc.library.openContainingFolder, FolderOpen, (e) => latest.current.onOpenContainingFolder(track.path, e)),
            entry(loc.playlists.removeTrack, Trash2, (e) => remove(row, e), true),
          ];
        },
      },
    };
  }, [canReorder, cellEnv, loc, toggle, totalTracksCount]);

  if (totalTracksCount === 0) {
    return (
      <EmptyState
        icon={<ListMusic size={24} />}
        title={loc.playlists.empty}
        description={loc.playlists.emptyHint}
        action={
          <Button onClick={props.onOpenAddTracks}>
            <ListPlus /> {loc.playlists.addTracks}
          </Button>
        }
      />
    );
  }
  if (entries.length === 0) {
    return (
      <EmptyState
        icon={<ListMusic size={22} />}
        title={loc.playlists.noMatchingTracks}
        action={<Button onClick={props.onClearFilters}>{loc.library.clearSearch}</Button>}
      />
    );
  }

  const currentId = currentPlayingTrack?.id ?? activeTrackId;
  const playsThisPlaylist = nowPlayingPlaylist?.playlistId === playlist.id;
  const tabStop = nearestRendered(focusRow);
  const dropSideOf = (position: number): 'before' | 'after' | undefined => {
    if (drag?.insertSlot === position) return 'before';
    return drag?.insertSlot === entries.length && position === entries.length - 1 ? 'after' : undefined;
  };

  return (
    <div className="relative -mb-5">
      <div
        ref={fit.tableRef}
        style={cssVars({ '--track-cols': fit.template })}
        className="track-table text-sm data-resizing:cursor-col-resize data-resizing:select-none"
      >
        <div ref={measureRef} aria-hidden="true" />
        <div role="table" aria-rowcount={entries.length + 1} aria-label={playlist.name}>
          <TrackTableHeader
            loc={loc}
            fit={fit}
            selection={selection}
            sort={{ field: sortField, order: sortDir, onSort }}
            onResize={table.resize}
            onMove={table.move}
          />
          <div role="rowgroup" ref={rowsRef} {...rowGroupProps} className="flex flex-col gap-0.5 pt-1.5">
            {topSpacerHeight > 0 && <div aria-hidden="true" style={{ height: topSpacerHeight - TRACK_ROW_GAP_PX }} />}
            {visibleItems.map(({ position }) => {
              const { track, entryIndex } = entries[position];
              return (
                <TrackTableRow
                  key={`${track.id}-${entryIndex}`}
                  track={track}
                  index={entryIndex}
                  position={position}
                  rowIndex={position + 2}
                  album={track.album_id === null ? undefined : albumsById.get(track.album_id)}
                  isCurrent={currentId === track.id && (!playsThisPlaylist || nowPlayingPlaylist.playlistIndex === entryIndex)}
                  selected={selected.has(entryIndex)}
                  focusable={position === tabStop}
                  dragged={drag?.indices.has(entryIndex)}
                  dropSide={dropSideOf(position)}
                  onDragStart={canReorder ? startDrag : undefined}
                  compact={cfg.compact}
                  showCovers={cfg.showCovers}
                  shown={shown}
                  height={rowHeight}
                  env={env}
                />
              );
            })}
            {bottomSpacerHeight > 0 && <div aria-hidden="true" style={{ height: bottomSpacerHeight - TRACK_ROW_GAP_PX }} />}
          </div>
        </div>

        <TrackTableFooter
          loc={loc}
          selectedCount={selected.size}
          selectedSummary={sumTracks(chosen.map((entry) => entry.track))}
          onClearSelection={selection.clear}
          bulkActions={
            <LibraryBulkActions
              loc={loc}
              tracks={chosen.map((entry) => entry.track)}
              onPlay={props.onPlayTracks}
              onAddToQueue={props.onQueueTracks}
              onAddToPlaylist={props.onAddTracksToPlaylist}
              onRate={(list, stars) => list.forEach((track) => props.onSetRating(track.id, stars))}
              onEditTags={props.onEditTags}
            >
              {canReorder && (
                <Button size="sm" onClick={() => onMoveEntries(chosenIndices, 0)}>
                  <ArrowUpToLine /> {loc.playlists.moveToTop}
                </Button>
              )}
              <Button variant="danger" size="sm" onClick={() => props.onRemoveEntries(chosenIndices)}>
                <Trash2 /> {loc.playlists.removeSelected}
              </Button>
            </LibraryBulkActions>
          }
        >
          <span>
            {[
              entries.length === totalTracksCount
                ? fmt(loc.library.artistTracksCount, String(totalTracksCount))
                : fmt(loc.playlists.showingCount, String(entries.length), String(totalTracksCount)),
              sumTracks(entries.map((entry) => entry.track)),
            ]
              .filter(Boolean)
              .join(', ')}
          </span>
          {!canReorder && <span className="text-fg-muted">{loc.playlists.dragDisabledHint}</span>}
        </TrackTableFooter>
      </div>

      {drag && (
        <div
          ref={dragPillRef}
          className="pointer-events-none fixed top-0 left-0 z-50 rounded-full border border-line-accent bg-modal px-3 py-1 text-xs font-semibold text-fg shadow-modal"
        >
          {fmt(loc.playlists.selectedCount, String(drag.indices.size))}
        </div>
      )}
    </div>
  );
}
