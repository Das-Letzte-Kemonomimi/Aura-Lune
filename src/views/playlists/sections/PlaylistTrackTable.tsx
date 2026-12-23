import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GRIP_GUTTER_PX,
  TrackTableFooter,
  TrackTableHeader,
  TrackTableRow,
  useRowKeyboard,
  useRowSelection,
  useTrackTableFit,
} from '../../../components/track-table';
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
import { useNodeWidth } from '../../../hooks/useElementWidth';
import type { LibraryTableConfigApi } from '../../../hooks/useLibraryTableConfig';
import type { Translations } from '../../../i18n';
import { requestSongCredits, requestSongRadio } from '../../../state/songActions';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import type { Playlist } from '../../../types/playlist';
import { cssVars } from '../../../utils/cssVars';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import type { PlaylistOrigin, PlaylistRef } from '../../../utils/playlistOrigins';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import { LibraryBulkActions } from '../../library/sections/LibraryBulkActions';
import {
  createLibraryCellEnv,
  renderLibraryCell,
  type LibraryCellEnv,
  type LibraryRowActions,
} from '../../library/sections/libraryColumnCells';
import type { LibraryColumnId } from '../../library/sections/libraryColumnsModel';
import type { LibrarySortField } from '../../library/sections/trackModel';
import type { TrackMenuEntry } from '../../library/sections/trackRowParts';
import type { PlaylistTrackEntry, SortDirection } from '../playlistModel';
import { usePlaylistPointerDrag } from './usePlaylistPointerDrag';

export interface PlaylistTrackTableProps {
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
  formatTime: (ms: number) => string;
  onPlayTrackAt: (track: TrackRecord, entryIndex: number, playlistRef: PlaylistRef) => void;
  onPlayTracks: (tracks: TrackRecord[]) => void;
  onQueueTracks: (tracks: TrackRecord[]) => void;
  onAddTracksToPlaylist: (tracks: TrackRecord[]) => void;
  onAddTrackToQueue: (track: TrackRecord, e: React.MouseEvent) => void;
  onAddTrackNext?: (track: TrackRecord, e: React.MouseEvent) => void;
  onToggleFavorite: (trackId: number, e?: React.MouseEvent) => void;
  onSetRating: (trackId: number, stars: number) => void;
  onShowStats: (track: TrackRecord) => void;
  onRemoveEntry: (playlistId: number, entryIndex: number, trackId: number, e: React.MouseEvent) => void;
  onRemoveEntries: (entryIndices: number[]) => void;
  onMoveEntries: (fromIndices: number[], insertSlot: number) => void;
  onOpenAlbum?: (album: AlbumRecord) => void;
  onEditTags: (track: TrackRecord) => void;
  onCreateStemProject?: (track: TrackRecord) => void;
  onOpenContainingFolder: (path: string, e: React.MouseEvent) => void;
  onOpenAddTracks: () => void;
  onClearFilters: () => void;
}

const entryKey = (entry: PlaylistTrackEntry): number => entry.entryIndex;
const sum = (entries: readonly PlaylistTrackEntry[], field: 'duration_ms' | 'file_size'): number =>
  entries.reduce((total, { track }) => total + (track[field] || 0), 0);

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
    formatTime,
    onPlayTrackAt,
    onAddTrackToQueue,
    onToggleFavorite,
    onSetRating,
    onShowStats,
    onMoveEntries,
    onOpenContainingFolder,
  } = props;
  const { cfg } = table;
  const tableRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const [measureEl, setMeasureEl] = useState<HTMLDivElement | null>(null);
  const fit = useTrackTableFit(cfg, useNodeWidth(measureEl), GRIP_GUTTER_PX);
  const { hiddenByFit, shown } = fit;
  useEffect(() => onHiddenByFitChange(hiddenByFit), [hiddenByFit, onHiddenByFitChange]);

  const selection = useRowSelection(entries, entryKey, contentKey);
  const { chosen, selected } = selection;
  const selectedIndices = useMemo(() => new Set(selected.keys()), [selected]);
  const chosenIndices = [...selectedIndices].sort((a, b) => a - b);
  const { isDragging, dragCount, draggedIndices, insertSlot, dragPillRef, handlePointerDown } = usePlaylistPointerDrag({
    enabled: canReorder,
    rowsRef,
    selectedIndices,
    onMove: onMoveEntries,
  });

  // A row moved with the keyboard keeps the focus at its new place, even when swapping identical duplicate tracks.
  const refocus = useRef<number | null>(null);
  const [reorderSeq, setReorderSeq] = useState(0);
  useEffect(() => {
    if (refocus.current === null) return;
    rowsRef.current?.querySelector<HTMLElement>(`[data-row="${refocus.current}"]`)?.focus();
    refocus.current = null;
  }, [contentKey, reorderSeq]);

  const playlistRef: PlaylistRef = { id: playlist.id, name: playlist.name };
  const entryOf = (row: HTMLElement): PlaylistTrackEntry | undefined => entries[Number(row.dataset.row)];
  const { focusRow, rowGroupProps } = useRowKeyboard({
    onPlay: (row) => {
      const entry = entryOf(row);
      if (entry) onPlayTrackAt(entry.track, entry.entryIndex, playlistRef);
    },
    onToggle: (row, range) => {
      const entry = entryOf(row);
      if (entry) selection.toggle(entry.entryIndex, range);
    },
    onReorder: canReorder
      ? (row, delta) => {
          const from = Number(row.dataset.row);
          if (from + delta < 0 || from + delta >= entries.length) return;
          refocus.current = from + delta;
          setReorderSeq((n) => n + 1);
          onMoveEntries([from], delta < 0 ? from - 1 : from + 2);
        }
      : undefined,
    onSelectAll: selection.toggleAll,
    onClear: selection.clear,
    hasSelection: selected.size > 0,
    resetKey: contentKey,
  });

  const [nowSec] = useState(() => Math.floor(Date.now() / 1000));
  const env = useMemo<LibraryCellEnv>(() => {
    const actions: LibraryRowActions = {
      // The row itself plays and builds its menu: both need the position in the playlist.
      play: () => {},
      menuEntries: () => [],
      toggleFavorite: onToggleFavorite,
      addToQueue: onAddTrackToQueue,
      openStats: onShowStats,
      rate: onSetRating,
      openFolder: onOpenContainingFolder,
    };
    return createLibraryCellEnv(loc, actions, formatTime, nowSec);
  }, [formatTime, loc, nowSec, onAddTrackToQueue, onOpenContainingFolder, onSetRating, onShowStats, onToggleFavorite]);

  const menuEntries = (track: TrackRecord, entryIndex: number, album: AlbumRecord | undefined): TrackMenuEntry[] => {
    const { onAddTrackNext, onOpenAlbum, onCreateStemProject } = props;
    const entry = (label: string, Icon: typeof Play, onSelect: TrackMenuEntry['onSelect']): TrackMenuEntry => ({ label, icon: <Icon size={15} />, onSelect });
    return [
      entry(loc.playlists.playFromHere, Play, () => onPlayTrackAt(track, entryIndex, playlistRef)),
      ...(onAddTrackNext ? [entry(loc.queue.playNext, ListPlus, (e) => onAddTrackNext(track, e))] : []),
      ...(canReorder && entryIndex > 0 ? [entry(loc.queue.moveUp, ArrowUp, () => onMoveEntries([entryIndex], entryIndex - 1))] : []),
      ...(canReorder && entryIndex < totalTracksCount - 1 ? [entry(loc.queue.moveDown, ArrowDown, () => onMoveEntries([entryIndex], entryIndex + 2))] : []),
      entry(loc.library.addToPlaylist, FolderPlus, () => props.onAddTracksToPlaylist([track])),
      ...(album && onOpenAlbum ? [entry(album.title, Disc, () => onOpenAlbum(album))] : []),
      entry(loc.library.tagEditorTooltip, TagIcon, () => props.onEditTags(track)),
      ...(onCreateStemProject ? [entry(loc.library.createStemProjectTooltip, Sliders, () => onCreateStemProject(track))] : []),
      entry(loc.discovery.startRadio, Radio, () => requestSongRadio(track.id)),
      entry(loc.credits.menuItem, Users, () => requestSongCredits(track.id)),
      entry(loc.player.trackStats, BarChart3, () => onShowStats(track)),
      entry(loc.library.openContainingFolder, FolderOpen, (e) => onOpenContainingFolder(track.path, e)),
      entry(loc.playlists.removeTrack, Trash2, (e) => props.onRemoveEntry(playlist.id, entryIndex, track.id, e)),
    ];
  };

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

  return (
    <div className="relative -mb-5">
      <div
        ref={tableRef}
        style={cssVars({ '--track-cols': fit.template })}
        className="track-table text-sm data-resizing:cursor-col-resize data-resizing:select-none"
      >
        <div ref={setMeasureEl} aria-hidden="true" />
        <div role="table" aria-rowcount={entries.length + 1} aria-label={playlist.name}>
          <TrackTableHeader
            loc={loc}
            fit={fit}
            tableRef={tableRef}
            selection={{ all: selection.all, some: selection.some, onToggleAll: selection.toggleAll }}
            sort={{ field: sortField, order: sortDir, onSort }}
            onResize={table.resize}
            onMove={table.move}
          />
          <div role="rowgroup" ref={rowsRef} {...rowGroupProps} className="flex flex-col gap-0.5 pt-1.5">
            {entries.map(({ track, entryIndex }, position) => {
              const album = track.album_id != null ? albumsById.get(track.album_id) : undefined;
              const isCurrent = currentId === track.id && (!playsThisPlaylist || nowPlayingPlaylist?.playlistIndex === entryIndex);
              const rowEnv = { ...env, actions: { ...env.actions, menuEntries: () => menuEntries(track, entryIndex, album) } };
              const row = {
                track,
                index: entryIndex,
                album,
                isCurrent,
                compact: cfg.compact,
                showCovers: cfg.showCovers,
                artistShown: shown.includes('artist'),
                albumShown: shown.includes('album'),
              };
              const isLast = position === entries.length - 1;
              return (
                <TrackTableRow
                  key={`${track.id}-${entryIndex}`}
                  position={position}
                  rowIndex={position + 2}
                  selectLabel={fmt(loc.library.selectRow, track.title)}
                  current={isCurrent}
                  selected={selected.has(entryIndex)}
                  focusable={position === Math.min(focusRow, entries.length - 1)}
                  compact={cfg.compact}
                  shown={shown}
                  renderCell={(id) => renderLibraryCell(id, row, rowEnv)}
                  onPlay={() => onPlayTrackAt(track, entryIndex, playlistRef)}
                  onToggle={(range) => selection.toggle(entryIndex, range)}
                  grip={canReorder ? { label: loc.queue.dragHandle, onPointerDown: (e) => handlePointerDown(entryIndex, e) } : undefined}
                  dropSide={!isDragging ? undefined : insertSlot === position ? 'before' : isLast && insertSlot === entries.length ? 'after' : undefined}
                  dragged={isDragging && draggedIndices.has(entryIndex)}
                />
              );
            })}
          </div>
        </div>

        <TrackTableFooter
          loc={loc}
          selectedCount={selected.size}
          selectedSummary={[formatAlbumDuration(sum(chosen, 'duration_ms')), formatBytes(sum(chosen, 'file_size'))].filter(Boolean).join(', ')}
          onClearSelection={selection.clear}
          bulkActions={
            <LibraryBulkActions
              loc={loc}
              tracks={chosen.map((entry) => entry.track)}
              onPlay={props.onPlayTracks}
              onAddToQueue={props.onQueueTracks}
              onAddToPlaylist={props.onAddTracksToPlaylist}
              onRate={(list, stars) => list.forEach((track) => onSetRating(track.id, stars))}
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
              formatAlbumDuration(sum(entries, 'duration_ms')),
              formatBytes(sum(entries, 'file_size')),
            ]
              .filter(Boolean)
              .join(', ')}
          </span>
          {!canReorder && <span className="text-fg-muted">{loc.playlists.dragDisabledHint}</span>}
        </TrackTableFooter>
      </div>

      {isDragging && (
        <div
          ref={dragPillRef}
          className="pointer-events-none fixed top-0 left-0 z-50 rounded-full border border-line-accent bg-modal px-3 py-1 text-xs font-semibold text-fg shadow-modal"
        >
          {fmt(loc.playlists.selectedCount, String(dragCount))}
        </div>
      )}
    </div>
  );
}
