import React, { useRef } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Disc,
  FolderOpen,
  GripVertical,
  Heart,
  ListMusic,
  ListPlus,
  Play,
  Plus,
  Radio,
  Sliders,
  Tag as TagIcon,
  Trash2,
  Users,
} from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import type { Playlist } from '../../../types/playlist';
import type { PlaylistOrigin, PlaylistRef } from '../../../utils/playlistOrigins';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { requestSongCredits, requestSongRadio } from '../../../state/songActions';
import { Button, Checkbox, EmptyState, EqBars, trackTableRow } from '../../../components/ui';
import {
  TrackAction,
  TrackFormatBadge,
  TrackRowMenu,
  TrackTitleCell,
  type TrackMenuEntry,
} from '../../library/sections/trackRowParts';
import type { PlaylistTrackEntry } from '../playlistModel';
import { usePlaylistPointerDrag } from './usePlaylistPointerDrag';

export interface PlaylistTrackTableProps {
  playlist: Playlist;
  entries: readonly PlaylistTrackEntry[];
  totalTracksCount: number;
  albumsById: ReadonlyMap<number, AlbumRecord>;
  tracksById: ReadonlyMap<number, TrackRecord>;
  activeTrackId: number | null;
  currentPlayingTrack: TrackRecord | null;
  nowPlayingPlaylist: PlaylistOrigin | null;
  selectedIndices: ReadonlySet<number>;
  canReorder: boolean;
  loc: Translations;
  formatTime: (ms: number) => string;
  onToggleRowSelect: (entryIndex: number, shiftKey: boolean) => void;
  onToggleSelectAll: () => void;
  allVisibleSelected: boolean;
  onPlayTrackAt: (track: TrackRecord, entryIndex: number, playlistRef: PlaylistRef) => void;
  onAddTrackToQueue: (track: TrackRecord, e: React.MouseEvent) => void;
  onAddTrackNext?: (track: TrackRecord, e: React.MouseEvent) => void;
  onToggleFavorite?: (trackId: number, e?: React.MouseEvent) => void;
  onRemoveEntry: (playlistId: number, entryIndex: number, trackId: number, e: React.MouseEvent) => void;
  onMoveEntries: (fromIndices: number[], insertSlot: number) => void;
  onOpenAlbum?: (album: AlbumRecord) => void;
  onEditTags?: (track: TrackRecord) => void;
  onCreateStemProject?: (track: TrackRecord) => void;
  onOpenContainingFolder: (path: string, e: React.MouseEvent) => void;
  onOpenAddTracks: () => void;
  onClearFilters: () => void;
}

/** Rich playlist track table with covers, live highlight, drag-and-drop reorder, favorites, and menu. */
export const PlaylistTrackTable: React.FC<PlaylistTrackTableProps> = ({
  playlist,
  entries,
  totalTracksCount,
  albumsById,
  tracksById,
  activeTrackId,
  currentPlayingTrack,
  nowPlayingPlaylist,
  selectedIndices,
  canReorder,
  loc,
  formatTime,
  onToggleRowSelect,
  onToggleSelectAll,
  allVisibleSelected,
  onPlayTrackAt,
  onAddTrackToQueue,
  onAddTrackNext,
  onToggleFavorite,
  onRemoveEntry,
  onMoveEntries,
  onOpenAlbum,
  onEditTags,
  onCreateStemProject,
  onOpenContainingFolder,
  onOpenAddTracks,
  onClearFilters,
}) => {
  const tbodyRef = useRef<HTMLTableSectionElement>(null);

  const {
    isDragging,
    dragCount,
    draggedIndices,
    insertSlot,
    dragPillRef,
    handlePointerDown,
  } = usePlaylistPointerDrag({
    enabled: canReorder,
    tbodyRef,
    totalRows: entries.length,
    selectedIndices,
    onMove: onMoveEntries,
  });

  if (totalTracksCount === 0) {
    return (
      <EmptyState
        icon={<ListMusic size={24} />}
        title={loc.playlists.empty}
        description={loc.playlists.emptyHint}
        action={
          <Button variant="primary" onClick={onOpenAddTracks}>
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
        action={
          <Button onClick={onClearFilters}>
            {loc.playlists.clearFilters}
          </Button>
        }
      />
    );
  }

  const currentId = currentPlayingTrack?.id ?? activeTrackId;
  const playlistRef: PlaylistRef = { id: playlist.id, name: playlist.name };

  const buildMenuEntries = (
    item: TrackRecord,
    entryIndex: number,
    album: AlbumRecord | undefined,
  ): TrackMenuEntry[] => {
    const menu: TrackMenuEntry[] = [];
    if (onAddTrackNext) {
      menu.push({
        label: loc.queue.playNext,
        icon: <Play size={15} className="text-accent-pink" />,
        onSelect: (e) => onAddTrackNext(item, e),
      });
    }
    if (canReorder && entryIndex > 0) {
      menu.push({
        label: loc.queue.moveUp,
        icon: <ArrowUp size={15} className="text-accent-cyan" />,
        onSelect: () => onMoveEntries([entryIndex], entryIndex - 1),
      });
    }
    if (canReorder && entryIndex < totalTracksCount - 1) {
      menu.push({
        label: loc.queue.moveDown,
        icon: <ArrowDown size={15} className="text-accent-cyan" />,
        onSelect: () => onMoveEntries([entryIndex], entryIndex + 2),
      });
    }
    if (album && onOpenAlbum) {
      menu.push({
        label: album.title,
        icon: <Disc size={15} className="text-accent-purple" />,
        onSelect: () => onOpenAlbum(album),
      });
    }
    if (onEditTags) {
      menu.push({
        label: loc.library.tagEditorTooltip,
        icon: <TagIcon size={15} className="text-accent-cyan" />,
        onSelect: () => onEditTags(item),
      });
    }
    if (onCreateStemProject) {
      menu.push({
        label: loc.library.createStemProjectTooltip,
        icon: <Sliders size={15} className="text-accent-pink" />,
        onSelect: () => onCreateStemProject(item),
      });
    }
    menu.push({
      label: loc.discovery.startRadio,
      icon: <Radio size={15} className="text-accent-cyan" />,
      onSelect: () => requestSongRadio(item.id),
    });
    menu.push({
      label: loc.credits.menuItem,
      icon: <Users size={15} className="text-accent-purple" />,
      onSelect: () => requestSongCredits(item.id),
    });
    menu.push({
      label: loc.library.openContainingFolder,
      icon: <FolderOpen size={15} className="text-accent-cyan" />,
      onSelect: (e) => onOpenContainingFolder(item.path, e),
    });
    return menu;
  };

  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-line text-fg-muted">
            <th className="w-9 px-2 py-2.5 text-center">
              <Checkbox
                aria-label={loc.queue.selectAll}
                checked={allVisibleSelected}
                onChange={onToggleSelectAll}
              />
            </th>
            <th className="w-7 px-1 py-2.5" aria-hidden="true" />
            <th className="w-10 px-2 py-2.5 text-center">#</th>
            <th className="px-3 py-2.5">{loc.player.track}</th>
            <th className="hidden px-3 py-2.5 md:table-cell">{loc.player.artist}</th>
            <th className="hidden px-3 py-2.5 lg:table-cell">{loc.player.album}</th>
            <th className="hidden px-3 py-2.5 sm:table-cell">{loc.library.format}</th>
            <th className="px-3 py-2.5 text-right">{loc.queue.duration}</th>
            <th className="w-40 px-2 py-2.5 text-center">{loc.common.edit}</th>
          </tr>
        </thead>
        <tbody ref={tbodyRef}>
          {entries.map(({ track: rawItem, entryIndex }, displayIdx) => {
            const item = tracksById.get(rawItem.id) ?? rawItem;
            const album = item.album_id !== null && item.album_id !== undefined ? albumsById.get(item.album_id) : undefined;
            const isExactOriginMatch =
              nowPlayingPlaylist?.playlistId === playlist.id
                ? nowPlayingPlaylist.playlistIndex === entryIndex
                : false;
            const isCurrent =
              nowPlayingPlaylist?.playlistId === playlist.id
                ? isExactOriginMatch && currentId === item.id
                : currentId === item.id;
            const isSelected = selectedIndices.has(entryIndex);
            const isDragged = isDragging && draggedIndices.has(entryIndex);
            const dropBefore = isDragging && insertSlot === displayIdx;
            const dropAfter = isDragging && displayIdx === entries.length - 1 && insertSlot === entries.length;

            const subline = album?.title
              ? `${item.artist} · ${album.title}`
              : item.artist;

            return (
              <tr
                key={`${item.id}-${entryIndex}`}
                onClick={() => onPlayTrackAt(item, entryIndex, playlistRef)}
                className={cn(
                  trackTableRow(isCurrent),
                  isSelected && 'bg-accent-purple/12',
                  isDragged && 'opacity-45',
                  dropBefore && 'shadow-[inset_0_2px_0_0_var(--color-accent-pink)]',
                  dropAfter && 'shadow-[inset_0_-2px_0_0_var(--color-accent-pink)]',
                )}
              >
                <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    aria-label={item.title}
                    checked={isSelected}
                    onChange={() => onToggleRowSelect(entryIndex, false)}
                    onClick={(e) => {
                      if (e.shiftKey) {
                        e.preventDefault();
                        onToggleRowSelect(entryIndex, true);
                      }
                    }}
                  />
                </td>

                <td
                  className="px-1 py-2 text-center"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    aria-label={canReorder ? loc.queue.dragHint : loc.playlists.dragDisabledHint}
                    title={canReorder ? loc.queue.dragHint : loc.playlists.dragDisabledHint}
                    disabled={!canReorder}
                    onPointerDown={(e) => handlePointerDown(entryIndex, e)}
                    className={cn(
                      'inline-flex size-6 items-center justify-center rounded border-0 bg-transparent p-0 text-fg-muted',
                      canReorder ? 'cursor-grab active:cursor-grabbing hover:text-fg' : 'cursor-not-allowed opacity-30',
                    )}
                  >
                    <GripVertical size={14} />
                  </button>
                </td>

                <td className="px-2 py-2 text-center font-mono tabular-nums text-fg-muted">
                  {isCurrent ? (
                    <span className="inline-flex justify-center">
                      <EqBars />
                    </span>
                  ) : (
                    entryIndex + 1
                  )}
                </td>

                <td className="max-w-xs min-w-0 px-3 py-2">
                  <TrackTitleCell
                    title={item.title}
                    subline={subline}
                    coverSrc={album?.cover_path}
                    showCover
                    compact={false}
                    isCurrent={isCurrent}
                    favorite={item.is_favorite}
                    source={item.source}
                  />
                </td>

                <td className="hidden max-w-44 truncate px-3 py-2 text-fg-secondary md:table-cell">
                  {item.artist}
                </td>

                <td className="hidden max-w-44 truncate px-3 py-2 lg:table-cell">
                  {album ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenAlbum?.(album);
                      }}
                      className="max-w-full truncate border-0 bg-transparent p-0 text-left text-fg-secondary underline-offset-4 hover:text-accent-cyan hover:underline"
                    >
                      {album.title}
                    </button>
                  ) : (
                    <span className="text-fg-muted">—</span>
                  )}
                </td>

                <td className="hidden px-3 py-2 sm:table-cell">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <TrackFormatBadge track={item} />
                    {item.bpm && item.bpm > 0 && (
                      <span className="hidden rounded-md border border-line px-1.5 py-0.5 font-mono text-xxs text-fg-muted xl:inline-flex">
                        {Math.round(item.bpm)} BPM
                      </span>
                    )}
                  </div>
                </td>

                <td className="px-3 py-2 text-right font-mono tabular-nums text-fg-muted">
                  {formatTime(item.duration_ms)}
                </td>

                <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-center gap-1">
                    {onToggleFavorite && (
                      <TrackAction
                        tone={item.is_favorite ? 'pink' : 'neutral'}
                        label={item.is_favorite ? loc.library.removeFromFavorites : loc.library.addToFavorites}
                        onClick={(e) => onToggleFavorite(item.id, e)}
                      >
                        <Heart fill={item.is_favorite ? 'currentColor' : 'none'} />
                      </TrackAction>
                    )}
                    <TrackAction
                      tone="pink"
                      label={loc.playlists.playFromHere}
                      onClick={() => onPlayTrackAt(item, entryIndex, playlistRef)}
                    >
                      <Play />
                    </TrackAction>
                    <TrackAction
                      tone="cyan"
                      label={loc.playlists.addToQueue}
                      onClick={(e) => onAddTrackToQueue(item, e)}
                    >
                      <Plus />
                    </TrackAction>
                    <TrackAction
                      tone="neutral"
                      label={loc.playlists.removeTrack}
                      onClick={(e) => onRemoveEntry(playlist.id, entryIndex, item.id, e)}
                    >
                      <Trash2 />
                    </TrackAction>
                    <TrackRowMenu
                      label={loc.library.moreActions}
                      entries={buildMenuEntries(item, entryIndex, album)}
                    />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {isDragging && (
        <div
          ref={dragPillRef}
          className="pointer-events-none fixed top-0 left-0 z-50 rounded-full border border-accent-pink/50 bg-modal px-3 py-1 text-xs font-semibold text-fg shadow-lg"
        >
          {fmt(loc.playlists.selectedCount, String(dragCount))}
        </div>
      )}
    </div>
  );
};
