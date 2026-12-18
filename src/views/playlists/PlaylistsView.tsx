import type { Playlist } from '../../types/playlist';
export type { Playlist } from '../../types/playlist';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { ListMusic, Pin, Plus, Sparkles, Trash2, Upload } from '../../components/ui/icons';
import type { Translations } from '../../i18n';
import type { AlbumRecord, TrackRecord } from '../../types/library';
import type { CreatePlaylistInput, UpdatePlaylistDetailsInput } from '../../hooks/usePlaylistManager';
import { parseOneOf, usePersistedState } from '../../hooks/usePersistedState';
import { requestDescribePlaylist } from '../../state/describePlaylist';
import { fmt } from '../../utils/fmt';
import type { PlaylistOrigin, PlaylistRef } from '../../utils/playlistOrigins';
import { Button, Card, ConfirmDialog, EmptyState, ViewPage } from '../../components/ui';
import { PlaylistTracksSkeleton } from '../../components';
import {
  computeCollectionSummary,
  computePlaylistDetailStats,
  deduplicateTrackIds,
  deriveLivePlaylistCovers,
  filterAndSortPlaylistEntries,
  filterAndSortPlaylists,
  type PlaylistLayoutMode,
  type PlaylistSortField,
  type PlaylistTrackSortField,
  type SortDirection,
} from './playlistModel';
import { PlaylistsHeader } from './sections/PlaylistsHeader';
import { PlaylistsToolbar } from './sections/PlaylistsToolbar';
import { PlaylistCard } from './sections/PlaylistCard';
import { PlaylistDetailHero } from './sections/PlaylistDetailHero';
import { PlaylistDetailToolbar } from './sections/PlaylistDetailToolbar';
import { PlaylistTrackTable } from './sections/PlaylistTrackTable';
import { PlaylistEditorModal, type PlaylistEditorMode } from './sections/PlaylistEditorModal';
import { PlaylistAddTracksModal } from './sections/PlaylistAddTracksModal';

export interface PlaylistsViewProps {
  layoutMaxWidth: string;
  loc: Translations;
  playlists: Playlist[];
  tracks: TrackRecord[];
  albums: AlbumRecord[];
  activeTrackId: number | null;
  currentPlayingTrack: TrackRecord | null;
  nowPlayingPlaylist: PlaylistOrigin | null;
  selectedPlaylist: Playlist | null;
  onSelectPlaylist: (playlist: Playlist | null) => void;
  playlistTracks: TrackRecord[];
  onSetPlaylistTracks: (tracks: TrackRecord[]) => void;
  isLoadingTracks?: boolean;
  onCreatePlaylist: (input?: CreatePlaylistInput) => Promise<number | null>;
  onUpdatePlaylistDetails: (playlistId: number, details: UpdatePlaylistDetailsInput) => Promise<boolean>;
  onTogglePinPlaylist: (playlist: Playlist) => Promise<void>;
  onDuplicatePlaylist: (playlist: Playlist, newName: string) => Promise<number | null>;
  onPickPlaylistCover: (playlistId: number) => Promise<void>;
  onClearPlaylistCover: (playlistId: number) => Promise<void>;
  onImportPlaylistM3u8: () => void;
  onExportPlaylistM3u8: (playlist: Playlist) => void;
  onDeletePlaylist: (id: number, name: string) => Promise<void> | void;
  onOpenPlaylist: (playlist: Playlist) => void;
  onPlayPlaylist: (playlist: Playlist) => void;
  onShufflePlaylist: (playlist: Playlist) => void;
  onAddPlaylistToQueue: (playlist: Playlist) => void;
  onPlayLibraryTrack: (
    track: TrackRecord,
    playlist?: TrackRecord[],
    source?: PlaylistRef,
    startIndex?: number,
  ) => void;
  onShuffleAll: (sourceTracks?: TrackRecord[], source?: PlaylistRef) => void;
  refreshQueue: () => Promise<void>;
  showMessage: (msg: string, isError?: boolean) => void;
  formatTime: (ms: number) => string;
  onAddTrackToQueue: (track: TrackRecord, e: React.MouseEvent) => void;
  onAddTrackNextToQueue?: (track: TrackRecord, e: React.MouseEvent) => void;
  onToggleFavorite?: (trackId: number, e?: React.MouseEvent) => void;
  onAddTracksToPlaylist: (playlistId: number, trackIds: number[]) => Promise<void>;
  onRemoveTrackFromPlaylist: (
    playlistId: number,
    entryIndex: number,
    trackId: number,
    e?: React.MouseEvent,
  ) => void;
  onRemoveTracksFromPlaylist: (playlistId: number, entryIndices: number[]) => Promise<void>;
  onMovePlaylistTracks: (playlistId: number, fromIndices: number[], insertSlot: number) => Promise<void>;
  onReplacePlaylistTracks: (
    playlistId: number,
    trackIds: number[],
    toastMessage?: string,
    allowUndo?: boolean,
  ) => Promise<void>;
  onOpenAlbum?: (album: AlbumRecord) => void;
  onEditTags?: (track: TrackRecord) => void;
  onCreateStemProject?: (track: TrackRecord) => void;
  onOpenContainingFolder: (path: string, e: React.MouseEvent) => void;
}

const LAYOUT_MODES = ['showcase', 'compact', 'list'] as const;
const SORT_FIELDS = ['updated', 'name', 'tracks', 'duration', 'created'] as const;

export const PlaylistsView: React.FC<PlaylistsViewProps> = ({
  loc,
  playlists,
  tracks,
  albums,
  activeTrackId,
  currentPlayingTrack,
  nowPlayingPlaylist,
  selectedPlaylist,
  onSelectPlaylist,
  playlistTracks,
  onSetPlaylistTracks,
  isLoadingTracks = false,
  onCreatePlaylist,
  onUpdatePlaylistDetails,
  onTogglePinPlaylist,
  onDuplicatePlaylist,
  onPickPlaylistCover,
  onClearPlaylistCover,
  onImportPlaylistM3u8,
  onExportPlaylistM3u8,
  onDeletePlaylist,
  onOpenPlaylist,
  onPlayPlaylist,
  onShufflePlaylist,
  onAddPlaylistToQueue,
  onPlayLibraryTrack,
  onShuffleAll,
  refreshQueue,
  showMessage,
  formatTime,
  onAddTrackToQueue,
  onAddTrackNextToQueue,
  onToggleFavorite,
  onAddTracksToPlaylist,
  onRemoveTrackFromPlaylist,
  onRemoveTracksFromPlaylist,
  onMovePlaylistTracks,
  onReplacePlaylistTracks,
  onOpenAlbum,
  onEditTags,
  onCreateStemProject,
  onOpenContainingFolder,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = usePersistedState<PlaylistSortField>(
    'auralune_playlists_sort_field',
    'updated',
    { parse: parseOneOf(SORT_FIELDS) },
  );
  const [layoutMode, setLayoutMode] = usePersistedState<PlaylistLayoutMode>(
    'auralune_playlists_layout_mode',
    'showcase',
    { parse: parseOneOf(LAYOUT_MODES) },
  );

  const [detailSearch, setDetailSearch] = useState('');
  const [detailSortField, setDetailSortField] = useState<PlaylistTrackSortField>('custom');
  const [detailSortDir, setDetailSortDir] = useState<SortDirection>('asc');
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const lastSelectedEntryRef = useRef<number | null>(null);

  const [editorMode, setEditorMode] = useState<PlaylistEditorMode | null>(null);
  const [addTracksOpen, setAddTracksOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Playlist | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    setDetailSearch('');
    setDetailSortField('custom');
    setDetailSortDir('asc');
    setSelectedIndices(new Set());
    lastSelectedEntryRef.current = null;
  }, [selectedPlaylist?.id]);

  const albumsById = useMemo(() => new Map(albums.map((a) => [a.id, a])), [albums]);
  const tracksById = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);

  const collectionSummary = useMemo(() => computeCollectionSummary(playlists), [playlists]);

  const visiblePlaylists = useMemo(
    () => filterAndSortPlaylists(playlists, searchQuery, sortField),
    [playlists, searchQuery, sortField],
  );

  const hydratedPlaylistTracks = useMemo(
    () => playlistTracks.map((tr) => tracksById.get(tr.id) ?? tr),
    [playlistTracks, tracksById],
  );

  const detailStats = useMemo(
    () => computePlaylistDetailStats(hydratedPlaylistTracks),
    [hydratedPlaylistTracks],
  );

  const detailCovers = useMemo(
    () =>
      selectedPlaylist
        ? deriveLivePlaylistCovers(
            selectedPlaylist,
            isLoadingTracks ? null : hydratedPlaylistTracks,
            albumsById,
          )
        : { coverUrls: [], coverAlbumIds: [] },
    [albumsById, hydratedPlaylistTracks, isLoadingTracks, selectedPlaylist],
  );

  const visibleDetailEntries = useMemo(
    () =>
      filterAndSortPlaylistEntries(
        hydratedPlaylistTracks,
        albumsById,
        detailSearch,
        detailSortField,
        detailSortDir,
      ),
    [albumsById, detailSearch, detailSortDir, detailSortField, hydratedPlaylistTracks],
  );

  const existingTrackIdSet = useMemo(
    () => new Set(hydratedPlaylistTracks.map((t) => t.id)),
    [hydratedPlaylistTracks],
  );

  const editorPlaylist = useMemo(() => {
    if (!editorMode || editorMode.kind === 'create') return editorMode;
    const fresh = playlists.find((p) => p.id === editorMode.playlist.id);
    return fresh ? { ...editorMode, playlist: fresh } : editorMode;
  }, [editorMode, playlists]);

  const gridClass =
    layoutMode === 'list'
      ? 'flex flex-col gap-3'
      : layoutMode === 'compact'
        ? 'grid grid-cols-[repeat(auto-fill,minmax(--spacing(48),1fr))] gap-4'
        : 'grid grid-cols-[repeat(auto-fill,minmax(--spacing(64),1fr))] gap-5';

  const hasPinnedSplit =
    !searchQuery.trim() &&
    visiblePlaylists.some((p) => p.pinned) &&
    visiblePlaylists.some((p) => !p.pinned);
  const pinnedPlaylists = hasPinnedSplit ? visiblePlaylists.filter((p) => p.pinned) : [];
  const otherPlaylists = hasPinnedSplit ? visiblePlaylists.filter((p) => !p.pinned) : visiblePlaylists;

  const handleToggleRowSelect = (entryIndex: number, shiftKey: boolean) => {
    if (shiftKey && lastSelectedEntryRef.current !== null) {
      const visibleOrder = visibleDetailEntries.map((e) => e.entryIndex);
      const startPos = visibleOrder.indexOf(lastSelectedEntryRef.current);
      const endPos = visibleOrder.indexOf(entryIndex);
      if (startPos >= 0 && endPos >= 0) {
        const [lo, hi] = startPos < endPos ? [startPos, endPos] : [endPos, startPos];
        setSelectedIndices((prev) => {
          const next = new Set(prev);
          for (let i = lo; i <= hi; i++) next.add(visibleOrder[i]);
          return next;
        });
        lastSelectedEntryRef.current = entryIndex;
        return;
      }
    }
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(entryIndex)) next.delete(entryIndex);
      else next.add(entryIndex);
      return next;
    });
    lastSelectedEntryRef.current = entryIndex;
  };

  const allVisibleSelected =
    visibleDetailEntries.length > 0 &&
    visibleDetailEntries.every((entry) => selectedIndices.has(entry.entryIndex));

  const handleToggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIndices(new Set());
      return;
    }
    setSelectedIndices(new Set(visibleDetailEntries.map((entry) => entry.entryIndex)));
  };

  const selectedTrackEntries = useMemo(() => {
    const ordered = [...selectedIndices].sort((a, b) => a - b);
    return ordered
      .map((idx) => hydratedPlaylistTracks[idx])
      .filter((tr): tr is TrackRecord => Boolean(tr));
  }, [hydratedPlaylistTracks, selectedIndices]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await onDeletePlaylist(deleteTarget.id, deleteTarget.name);
      setDeleteTarget(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleQueueTracks = async (targetTracks: readonly TrackRecord[]) => {
    if (targetTracks.length === 0) return;
    try {
      await invoke('add_uris_to_queue', { uris: targetTracks.map((t) => t.path) });
      await refreshQueue();
      showMessage(fmt(loc.notifications.loadedTracksToQueueMsg, String(targetTracks.length)));
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  };

  const renderCard = (pl: Playlist) => (
    <PlaylistCard
      key={pl.id}
      playlist={pl}
      layout={layoutMode}
      albumsById={albumsById}
      isPlaying={nowPlayingPlaylist?.playlistId === pl.id}
      loc={loc}
      onOpen={onOpenPlaylist}
      onPlay={onPlayPlaylist}
      onShuffle={onShufflePlaylist}
      onAddToQueue={onAddPlaylistToQueue}
      onTogglePin={onTogglePinPlaylist}
      onEdit={(target) => setEditorMode({ kind: 'edit', playlist: target })}
      onDuplicate={(target) => setEditorMode({ kind: 'duplicate', playlist: target })}
      onExportM3u8={onExportPlaylistM3u8}
      onRequestDelete={setDeleteTarget}
    />
  );

  return (
    <ViewPage>
      <PlaylistsHeader
        loc={loc}
        summary={collectionSummary}
        onOpenCreate={() => setEditorMode({ kind: 'create' })}
        onImportM3u8={onImportPlaylistM3u8}
      />

      {selectedPlaylist ? (
        <div className="flex flex-col gap-5">
          <PlaylistDetailHero
            playlist={selectedPlaylist}
            stats={detailStats}
            coverUrls={detailCovers.coverUrls}
            coverAlbumIds={detailCovers.coverAlbumIds}
            albumsById={albumsById}
            isPlaying={nowPlayingPlaylist?.playlistId === selectedPlaylist.id}
            loc={loc}
            onBack={() => {
              onSelectPlaylist(null);
              onSetPlaylistTracks([]);
            }}
            onPlay={() =>
              hydratedPlaylistTracks.length > 0 &&
              onPlayLibraryTrack(hydratedPlaylistTracks[0], hydratedPlaylistTracks, selectedPlaylist, 0)
            }
            onShuffle={() =>
              hydratedPlaylistTracks.length > 0 &&
              onShuffleAll(hydratedPlaylistTracks, selectedPlaylist)
            }
            onAddToQueue={() => void handleQueueTracks(hydratedPlaylistTracks)}
            onOpenAddTracks={() => setAddTracksOpen(true)}
            onTogglePin={() => void onTogglePinPlaylist(selectedPlaylist)}
            onOpenEdit={() => setEditorMode({ kind: 'edit', playlist: selectedPlaylist })}
            onOpenDuplicate={() => setEditorMode({ kind: 'duplicate', playlist: selectedPlaylist })}
            onPickCover={() => void onPickPlaylistCover(selectedPlaylist.id)}
            onClearCover={() => void onClearPlaylistCover(selectedPlaylist.id)}
            onExportM3u8={() => onExportPlaylistM3u8(selectedPlaylist)}
            onRemoveDuplicates={() => {
              const uniqueIds = deduplicateTrackIds(hydratedPlaylistTracks);
              const removedCount = hydratedPlaylistTracks.length - uniqueIds.length;
              if (removedCount <= 0) return;
              void onReplacePlaylistTracks(
                selectedPlaylist.id,
                uniqueIds,
                fmt(loc.notifications.playlistDuplicatesRemovedMsg, String(removedCount)),
                true,
              );
            }}
            onRequestDelete={() => setDeleteTarget(selectedPlaylist)}
          />

          <Card variant="panel" padding="md">
            {hydratedPlaylistTracks.length > 0 && !isLoadingTracks && (
              <PlaylistDetailToolbar
                loc={loc}
                totalCount={hydratedPlaylistTracks.length}
                visibleCount={visibleDetailEntries.length}
                searchQuery={detailSearch}
                onSearchChange={setDetailSearch}
                sortField={detailSortField}
                onSortFieldChange={(field) => {
                  setDetailSortField(field);
                  setSelectedIndices(new Set());
                }}
                sortDir={detailSortDir}
                onToggleSortDir={() => setDetailSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                onSaveSortedOrder={() => {
                  const orderedIds = visibleDetailEntries.map((entry) => entry.track.id);
                  void onReplacePlaylistTracks(
                    selectedPlaylist.id,
                    orderedIds,
                    loc.notifications.playlistOrderSavedMsg,
                    true,
                  ).then(() => {
                    setDetailSortField('custom');
                    setDetailSearch('');
                  });
                }}
                onResetSort={() => setDetailSortField('custom')}
                selectedCount={selectedIndices.size}
                allVisibleSelected={allVisibleSelected}
                canMoveToTop={detailSortField === 'custom' && !detailSearch.trim()}
                onToggleSelectAll={handleToggleSelectAll}
                onClearSelection={() => setSelectedIndices(new Set())}
                onPlaySelected={() => {
                  if (selectedTrackEntries.length > 0) {
                    onPlayLibraryTrack(selectedTrackEntries[0], selectedTrackEntries);
                  }
                }}
                onQueueSelected={() => void handleQueueTracks(selectedTrackEntries)}
                onMoveSelectedToTop={() => {
                  const fromIndices = [...selectedIndices].sort((a, b) => a - b);
                  setSelectedIndices(new Set());
                  void onMovePlaylistTracks(selectedPlaylist.id, fromIndices, 0);
                }}
                onRemoveSelected={() => {
                  const indices = [...selectedIndices].sort((a, b) => a - b);
                  setSelectedIndices(new Set());
                  void onRemoveTracksFromPlaylist(selectedPlaylist.id, indices);
                }}
              />
            )}

            {isLoadingTracks ? (
              <PlaylistTracksSkeleton label={loc.common.loading} />
            ) : (
              <PlaylistTrackTable
                playlist={selectedPlaylist}
                entries={visibleDetailEntries}
                totalTracksCount={hydratedPlaylistTracks.length}
                albumsById={albumsById}
                tracksById={tracksById}
                activeTrackId={activeTrackId}
                currentPlayingTrack={currentPlayingTrack}
                nowPlayingPlaylist={nowPlayingPlaylist}
                selectedIndices={selectedIndices}
                canReorder={detailSortField === 'custom' && !detailSearch.trim()}
                loc={loc}
                formatTime={formatTime}
                onToggleRowSelect={handleToggleRowSelect}
                onToggleSelectAll={handleToggleSelectAll}
                allVisibleSelected={allVisibleSelected}
                onPlayTrackAt={(track, entryIndex, source) =>
                  onPlayLibraryTrack(track, hydratedPlaylistTracks, source, entryIndex)
                }
                onAddTrackToQueue={onAddTrackToQueue}
                onAddTrackNext={onAddTrackNextToQueue}
                onToggleFavorite={onToggleFavorite}
                onRemoveEntry={(plId, entryIdx, trId, e) => {
                  setSelectedIndices((prev) => {
                    if (!prev.has(entryIdx)) return prev;
                    const next = new Set(prev);
                    next.delete(entryIdx);
                    return next;
                  });
                  onRemoveTrackFromPlaylist(plId, entryIdx, trId, e);
                }}
                onMoveEntries={(fromIndices, insertSlot) => {
                  setSelectedIndices(new Set());
                  void onMovePlaylistTracks(selectedPlaylist.id, fromIndices, insertSlot);
                }}
                onOpenAlbum={onOpenAlbum}
                onEditTags={onEditTags}
                onCreateStemProject={onCreateStemProject}
                onOpenContainingFolder={onOpenContainingFolder}
                onOpenAddTracks={() => setAddTracksOpen(true)}
                onClearFilters={() => setDetailSearch('')}
              />
            )}
          </Card>
        </div>
      ) : (
        <Card variant="panel" padding="md" className="flex flex-col gap-5">
          {playlists.length === 0 ? (
            <EmptyState
              icon={<ListMusic size={28} />}
              title={loc.playlists.empty}
              description={loc.playlists.emptyLibraryHint}
              action={
                <>
                  <Button variant="primary" onClick={() => setEditorMode({ kind: 'create' })}>
                    <Plus /> {loc.playlists.newPlaylist}
                  </Button>
                  <Button variant="tinted" tone="purple" onClick={requestDescribePlaylist}>
                    <Sparkles /> {loc.playlists.describeWithAi}
                  </Button>
                  <Button onClick={onImportPlaylistM3u8}>
                    <Upload className="text-accent-cyan" /> {loc.playlists.importM3u8}
                  </Button>
                </>
              }
            />
          ) : (
            <>
              <PlaylistsToolbar
                loc={loc}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                sortField={sortField}
                onSortChange={setSortField}
                layoutMode={layoutMode}
                onLayoutChange={setLayoutMode}
              />

              {visiblePlaylists.length === 0 ? (
                <EmptyState
                  icon={<ListMusic size={22} />}
                  title={fmt(loc.playlists.noMatchingPlaylists, searchQuery.trim())}
                  action={
                    <Button onClick={() => setSearchQuery('')}>{loc.playlists.clearFilters}</Button>
                  }
                />
              ) : hasPinnedSplit ? (
                <div className="flex flex-col gap-6">
                  <section className="flex flex-col gap-3">
                    <h3 className="flex items-center gap-2 text-xs font-bold tracking-wider text-fg-muted uppercase">
                      <Pin size={13} className="text-accent-amber" />
                      {loc.playlists.pinnedSection} ({pinnedPlaylists.length})
                    </h3>
                    <div className={gridClass}>{pinnedPlaylists.map(renderCard)}</div>
                  </section>

                  <section className="flex flex-col gap-3">
                    <h3 className="flex items-center gap-2 text-xs font-bold tracking-wider text-fg-muted uppercase">
                      <ListMusic size={13} className="text-accent-pink" />
                      {loc.playlists.allPlaylistsSection} ({otherPlaylists.length})
                    </h3>
                    <div className={gridClass}>{otherPlaylists.map(renderCard)}</div>
                  </section>
                </div>
              ) : (
                <div className={gridClass}>{visiblePlaylists.map(renderCard)}</div>
              )}
            </>
          )}
        </Card>
      )}

      <PlaylistEditorModal
        mode={editorPlaylist}
        albumsById={albumsById}
        loc={loc}
        onClose={() => setEditorMode(null)}
        onCreate={(input) => onCreatePlaylist(input)}
        onUpdate={onUpdatePlaylistDetails}
        onDuplicate={onDuplicatePlaylist}
        onPickCover={onPickPlaylistCover}
        onClearCover={onClearPlaylistCover}
      />

      <PlaylistAddTracksModal
        isOpen={addTracksOpen}
        playlist={selectedPlaylist}
        existingTrackIds={existingTrackIdSet}
        allTracks={tracks}
        albums={albums}
        albumsById={albumsById}
        loc={loc}
        formatTime={formatTime}
        onClose={() => setAddTracksOpen(false)}
        onAddTracks={onAddTracksToPlaylist}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => !deleteBusy && setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        title={loc.playlists.deleteConfirmTitle}
        message={deleteTarget ? fmt(loc.playlists.deleteConfirmMessage, deleteTarget.name) : ''}
        confirmLabel={loc.playlists.delete}
        cancelLabel={loc.common.cancel}
        icon={<Trash2 size={18} />}
        busy={deleteBusy}
      />
    </ViewPage>
  );
};
