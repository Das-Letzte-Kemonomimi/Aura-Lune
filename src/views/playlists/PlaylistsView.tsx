import type { Playlist } from '../../types/playlist';
export type { Playlist } from '../../types/playlist';
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { ListMusic, Plus, RotateCcw, Save, Search, Sparkles, Trash2, Upload, X } from '../../components/ui/icons';
import type { Translations } from '../../i18n';
import type { AlbumRecord, TrackRecord } from '../../types/library';
import type { CreatePlaylistInput, UpdatePlaylistDetailsInput } from '../../hooks/usePlaylistManager';
import { usePlaylistTableConfig } from '../../hooks/usePlaylistTableConfig';
import type { SmartPlaylistsApi } from '../../hooks/useSmartPlaylists';
import { requestDescribePlaylist } from '../../state/describePlaylist';
import { fmt } from '../../utils/fmt';
import type { PlaylistOrigin, PlaylistRef } from '../../utils/playlistOrigins';
import { Button, Card, ConfirmDialog, EmptyState, IconButton, TextField, ViewPage } from '../../components/ui';
import { useCanonicalArtistIndex } from '../../hooks/useCanonicalArtistIndex';
import { primaryArtistsByTrack } from '../../utils/trackArtists';
import { PlaylistTracksSkeleton } from '../../components/layout/skeletons/PlaylistsViewSkeleton';
import { LibraryColumnPicker } from '../library/sections/LibraryColumnPicker';
import type { LibraryColumnId } from '../library/sections/libraryColumnsModel';
import type { LibrarySortField } from '../library/sections/trackModel';
import {
  computePlaylistDetailStats,
  deduplicateTrackIds,
  deriveLivePlaylistCovers,
  filterAndSortPlaylistEntries,
  type SortDirection,
} from './playlistModel';
import { PlaylistShelf } from './sections/PlaylistShelf';
import { PlaylistDetailHero } from './sections/PlaylistDetailHero';
import { PlaylistTrackTable } from './sections/PlaylistTrackTable';
import { PlaylistEditorModal, type PlaylistEditorMode } from './sections/PlaylistEditorModal';
import { PlaylistAddTracksModal } from './sections/PlaylistAddTracksModal';

const PlaylistSelectModal = React.lazy(() => import('../../components/modals/PlaylistSelectModal').then((m) => ({ default: m.PlaylistSelectModal })));
const SmartPlaylistEditor = React.lazy(() => import('../library/sections/SmartPlaylistEditor').then((m) => ({ default: m.SmartPlaylistEditor })));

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
  playlistTracks: TrackRecord[];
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
  onAddUrisToQueue?: (uris: string[]) => Promise<void>;
  onToggleFavorite: (trackId: number, e?: React.MouseEvent) => void;
  onSetTrackRating: (trackId: number, stars: number) => void;
  onShowTrackStats: (track: TrackRecord) => void;
  onCreatePlaylistWithTracks: (name: string, trackIds: number[]) => Promise<void>;
  smartPlaylists?: SmartPlaylistsApi;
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
  onEditTags: (track: TrackRecord) => void;
  onCreateStemProject?: (track: TrackRecord) => void;
  onOpenContainingFolder: (path: string, e: React.MouseEvent) => void;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = ({
  loc,
  playlists,
  tracks,
  albums,
  activeTrackId,
  currentPlayingTrack,
  nowPlayingPlaylist,
  selectedPlaylist,
  playlistTracks,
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
  formatTime,
  onAddTrackToQueue,
  onAddTrackNextToQueue,
  onAddUrisToQueue,
  onToggleFavorite,
  onSetTrackRating,
  onShowTrackStats,
  onCreatePlaylistWithTracks,
  smartPlaylists,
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
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<LibrarySortField>('default');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const table = usePlaylistTableConfig();
  const [hiddenByFit, setHiddenByFit] = useState<readonly LibraryColumnId[]>([]);
  const showOwnOrder = useCallback(() => {
    setSortField('default');
    setSortDir('asc');
  }, []);

  const [editorMode, setEditorMode] = useState<PlaylistEditorMode | null>(null);
  const [addTracksOpen, setAddTracksOpen] = useState(false);
  const [tracksForPlaylist, setTracksForPlaylist] = useState<TrackRecord[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<Playlist | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    setSearch('');
    showOwnOrder();
  }, [selectedPlaylist?.id, showOwnOrder]);

  const albumsById = useMemo(() => new Map(albums.map((a) => [a.id, a])), [albums]);
  const tracksById = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);

  const hydratedPlaylistTracks = useMemo(
    () => playlistTracks.map((tr) => tracksById.get(tr.id) ?? tr),
    [playlistTracks, tracksById],
  );

  const artistIndex = useCanonicalArtistIndex(playlistTracks, selectedPlaylist !== null && playlistTracks.length > 0);
  const artistsByTrack = useMemo(() => primaryArtistsByTrack(artistIndex), [artistIndex]);
  const detailStats = useMemo(
    () => computePlaylistDetailStats(hydratedPlaylistTracks, artistsByTrack),
    [artistsByTrack, hydratedPlaylistTracks],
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

  const entries = useMemo(
    () => filterAndSortPlaylistEntries(hydratedPlaylistTracks, albumsById, search, sortField, sortDir),
    [albumsById, hydratedPlaylistTracks, search, sortDir, sortField],
  );
  const contentKey = useMemo(
    () => `${selectedPlaylist?.id}:${playlistTracks.map((track) => track.id).join(',')}`,
    [playlistTracks, selectedPlaylist?.id],
  );
  const isOwnOrder = sortField === 'default';

  const editorPlaylist = useMemo(() => {
    if (!editorMode || editorMode.kind === 'create') return editorMode;
    const fresh = playlists.find((p) => p.id === editorMode.playlist.id);
    return fresh ? { ...editorMode, playlist: fresh } : editorMode;
  }, [editorMode, playlists]);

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
    if (onAddUrisToQueue) {
      await onAddUrisToQueue(targetTracks.map((t) => t.path));
      return;
    }
    await refreshQueue();
  };

  const handleSort = (field: LibrarySortField) => {
    // The # column always shows the playlist's own order.
    if (field === 'default') showOwnOrder();
    else {
      setSortDir(field === sortField && sortDir === 'asc' ? 'desc' : 'asc');
      setSortField(field);
    }
  };

  const handleRemoveDuplicates = (playlist: Playlist) => {
    const uniqueIds = deduplicateTrackIds(hydratedPlaylistTracks);
    const removed = hydratedPlaylistTracks.length - uniqueIds.length;
    if (removed <= 0) return;
    void onReplacePlaylistTracks(playlist.id, uniqueIds, fmt(loc.notifications.playlistDuplicatesRemovedMsg, String(removed)), true);
  };

  const handleSaveOrder = async (playlist: Playlist) => {
    await onReplacePlaylistTracks(
      playlist.id,
      entries.map((entry) => entry.track.id),
      loc.notifications.playlistOrderSavedMsg,
      true,
    );
    showOwnOrder();
  };

  const closePlaylistPicker = () => setTracksForPlaylist([]);

  return (
    <ViewPage>
      <Card variant="panel" padding="md" className="flex flex-col gap-3 short:py-3">
        <PlaylistShelf
          loc={loc}
          playlists={playlists}
          albumsById={albumsById}
          selectedId={selectedPlaylist?.id ?? null}
          playingId={nowPlayingPlaylist?.playlistId ?? null}
          onOpen={onOpenPlaylist}
          onPlay={onPlayPlaylist}
          onShuffle={onShufflePlaylist}
          onAddToQueue={onAddPlaylistToQueue}
          onTogglePin={(pl) => void onTogglePinPlaylist(pl)}
          onEdit={(playlist) => setEditorMode({ kind: 'edit', playlist })}
          onDuplicate={(playlist) => setEditorMode({ kind: 'duplicate', playlist })}
          onExportM3u8={onExportPlaylistM3u8}
          onRequestDelete={setDeleteTarget}
          onCreate={() => setEditorMode({ kind: 'create' })}
          onCreateSmart={smartPlaylists?.openNew}
          onImportM3u8={onImportPlaylistM3u8}
        />
        {playlists.length === 0 && (
          <EmptyState
            icon={<ListMusic size={28} />}
            title={loc.playlists.subtitle}
            description={loc.playlists.emptyLibraryHint}
            action={
              <>
                <Button variant="primary" onClick={() => setEditorMode({ kind: 'create' })}>
                  <Plus /> {loc.playlists.newPlaylist}
                </Button>
                <Button onClick={requestDescribePlaylist}>
                  <Sparkles /> {loc.playlists.describeWithAi}
                </Button>
                <Button onClick={onImportPlaylistM3u8}>
                  <Upload /> {loc.playlists.importM3u8}
                </Button>
              </>
            }
          />
        )}
        {playlists.length > 0 && !selectedPlaylist && <p className="text-ui text-fg-secondary">{loc.playlists.pickOne}</p>}
      </Card>

      {selectedPlaylist && (
        <Card variant="panel" padding="md" className="flex flex-col gap-3">
          <PlaylistDetailHero
            playlist={selectedPlaylist}
            stats={detailStats}
            coverUrls={detailCovers.coverUrls}
            coverAlbumIds={detailCovers.coverAlbumIds}
            albumsById={albumsById}
            isPlaying={nowPlayingPlaylist?.playlistId === selectedPlaylist.id}
            loc={loc}
            onPlay={() => onPlayLibraryTrack(hydratedPlaylistTracks[0], hydratedPlaylistTracks, selectedPlaylist, 0)}
            onShuffle={() => onShuffleAll(hydratedPlaylistTracks, selectedPlaylist)}
            onAddToQueue={() => void handleQueueTracks(hydratedPlaylistTracks)}
            onOpenAddTracks={() => setAddTracksOpen(true)}
            onTogglePin={() => void onTogglePinPlaylist(selectedPlaylist)}
            onOpenEdit={() => setEditorMode({ kind: 'edit', playlist: selectedPlaylist })}
            onOpenDuplicate={() => setEditorMode({ kind: 'duplicate', playlist: selectedPlaylist })}
            onPickCover={() => void onPickPlaylistCover(selectedPlaylist.id)}
            onClearCover={() => void onClearPlaylistCover(selectedPlaylist.id)}
            onExportM3u8={() => onExportPlaylistM3u8(selectedPlaylist)}
            onRemoveDuplicates={() => handleRemoveDuplicates(selectedPlaylist)}
            onRequestDelete={() => setDeleteTarget(selectedPlaylist)}
          />

          {hydratedPlaylistTracks.length > 0 && !isLoadingTracks && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="grow basis-50">
                <TextField
                  icon={<Search size={14} />}
                  aria-label={loc.playlists.searchTracks}
                  placeholder={loc.playlists.searchTracks}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && setSearch('')}
                  endAction={
                    search && (
                      <IconButton size="xs" label={loc.library.clearSearch} onClick={() => setSearch('')}>
                        <X />
                      </IconButton>
                    )
                  }
                />
              </div>
              {!isOwnOrder && (
                <>
                  {/* Saving a filtered list would drop the songs the search hides. */}
                  <Button disabled={search.trim() !== ''} onClick={() => void handleSaveOrder(selectedPlaylist)}>
                    <Save /> {loc.playlists.saveOrder}
                  </Button>
                  <Button onClick={showOwnOrder}>
                    <RotateCcw /> {loc.playlists.customOrder}
                  </Button>
                </>
              )}
              <LibraryColumnPicker loc={loc} table={table} hiddenByFit={hiddenByFit} />
            </div>
          )}

          {isLoadingTracks ? (
            <PlaylistTracksSkeleton label={loc.common.loading} />
          ) : (
            <PlaylistTrackTable
              key={selectedPlaylist.id}
              playlist={selectedPlaylist}
              entries={entries}
              totalTracksCount={hydratedPlaylistTracks.length}
              albumsById={albumsById}
              activeTrackId={activeTrackId}
              currentPlayingTrack={currentPlayingTrack}
              nowPlayingPlaylist={nowPlayingPlaylist}
              table={table}
              onHiddenByFitChange={setHiddenByFit}
              sortField={sortField}
              sortDir={sortDir}
              onSort={handleSort}
              contentKey={contentKey}
              canReorder={isOwnOrder && !search.trim()}
              loc={loc}
              formatTime={formatTime}
              onPlayTrackAt={(track, entryIndex, source) => onPlayLibraryTrack(track, hydratedPlaylistTracks, source, entryIndex)}
              onPlayTracks={(list) => onPlayLibraryTrack(list[0], list)}
              onQueueTracks={(list) => void handleQueueTracks(list)}
              onAddTracksToPlaylist={setTracksForPlaylist}
              onAddTrackToQueue={onAddTrackToQueue}
              onAddTrackNext={onAddTrackNextToQueue}
              onToggleFavorite={onToggleFavorite}
              onSetRating={onSetTrackRating}
              onShowStats={onShowTrackStats}
              onRemoveEntry={onRemoveTrackFromPlaylist}
              onRemoveEntries={(indices) => void onRemoveTracksFromPlaylist(selectedPlaylist.id, indices)}
              onMoveEntries={(fromIndices, insertSlot) => void onMovePlaylistTracks(selectedPlaylist.id, fromIndices, insertSlot)}
              onOpenAlbum={onOpenAlbum}
              onEditTags={onEditTags}
              onCreateStemProject={onCreateStemProject}
              onOpenContainingFolder={onOpenContainingFolder}
              onOpenAddTracks={() => setAddTracksOpen(true)}
              onClearFilters={() => setSearch('')}
            />
          )}
        </Card>
      )}

      {tracksForPlaylist.length > 0 && (
        <Suspense fallback={null}>
          <PlaylistSelectModal
            isOpen
            onClose={closePlaylistPicker}
            trackIds={tracksForPlaylist.map((track) => track.id)}
            title={tracksForPlaylist.length === 1 ? tracksForPlaylist[0].title : undefined}
            playlists={playlists}
            albums={albums}
            onSelectPlaylist={(playlistId, trackIds) => {
              closePlaylistPicker();
              void onAddTracksToPlaylist(playlistId, trackIds);
            }}
            onCreateAndAdd={async (name, trackIds) => {
              await onCreatePlaylistWithTracks(name, trackIds);
              closePlaylistPicker();
            }}
            loc={loc}
          />
        </Suspense>
      )}

      {smartPlaylists?.draft && (
        <Suspense fallback={null}>
          <SmartPlaylistEditor loc={loc} api={smartPlaylists} draft={smartPlaylists.draft} />
        </Suspense>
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
        existingTracks={hydratedPlaylistTracks}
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
