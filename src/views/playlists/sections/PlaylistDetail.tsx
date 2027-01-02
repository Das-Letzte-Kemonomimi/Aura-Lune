import { useMemo, useState } from 'react';
import { RotateCcw, Save, Search, X } from '../../../components/ui/icons';
import { Button, Card, IconButton, TextField } from '../../../components/ui';
import { PlaylistTracksSkeleton } from '../../../components/layout/skeletons/PlaylistsViewSkeleton';
import { usePlaylistTableConfig } from '../../../hooks/usePlaylistTableConfig';
import { usePrimaryArtists } from '../../../hooks/usePrimaryArtists';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import type { Playlist } from '../../../types/playlist';
import { fmt } from '../../../utils/fmt';
import { LibraryColumnPicker } from '../../library/sections/LibraryColumnPicker';
import type { LibraryColumnId } from '../../library/sections/libraryColumnsModel';
import type { LibrarySortField } from '../../library/sections/trackModel';
import {
  computePlaylistDetailStats,
  deduplicateTrackIds,
  deriveLivePlaylistCovers,
  filterAndSortPlaylistEntries,
  type SortDirection,
} from '../playlistModel';
import type { PlaylistsViewProps } from '../PlaylistsView';
import { PlaylistAddTracksModal } from './PlaylistAddTracksModal';
import { PlaylistDetailHero } from './PlaylistDetailHero';
import type { PlaylistEditorMode } from './PlaylistEditorModal';
import { PlaylistTrackTable } from './PlaylistTrackTable';

interface PlaylistDetailProps extends PlaylistsViewProps {
  playlist: Playlist;
  albumsById: Map<number, AlbumRecord>;
  onEdit: (mode: PlaylistEditorMode) => void;
  /** Asks which playlist these songs should be added to. */
  onPickPlaylistFor: (tracks: TrackRecord[]) => void;
  onRequestDelete: (playlist: Playlist) => void;
}

/** The open playlist: its hero, the search and sort row, and its songs. */
export function PlaylistDetail(props: PlaylistDetailProps) {
  const { loc, playlist, albums, albumsById, nowPlayingPlaylist, playlistTracks, isLoadingTracks } = props;
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<LibrarySortField>('default');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const table = usePlaylistTableConfig();
  const [hiddenByFit, setHiddenByFit] = useState<readonly LibraryColumnId[]>([]);
  const [addTracksOpen, setAddTracksOpen] = useState(false);
  const showOwnOrder = () => {
    setSortField('default');
    setSortDir('asc');
  };

  const artistsByTrack = usePrimaryArtists(playlistTracks);
  const detailStats = useMemo(
    () => computePlaylistDetailStats(playlistTracks, artistsByTrack),
    [artistsByTrack, playlistTracks],
  );

  const detailCovers = useMemo(
    () => deriveLivePlaylistCovers(playlist, isLoadingTracks ? null : playlistTracks, albumsById),
    [albumsById, playlistTracks, isLoadingTracks, playlist],
  );

  const entries = useMemo(
    () => filterAndSortPlaylistEntries(playlistTracks, albumsById, search, sortField, sortDir),
    [albumsById, playlistTracks, search, sortDir, sortField],
  );
  const contentKey = useMemo(
    () => `${playlist.id}:${playlistTracks.map((track) => track.id).join(',')}`,
    [playlistTracks, playlist.id],
  );
  const isOwnOrder = sortField === 'default';

  const queueTracks = (tracks: readonly TrackRecord[]) => {
    if (tracks.length > 0) void props.onAddUrisToQueue(tracks.map((t) => t.path));
  };

  const handleSort = (field: LibrarySortField) => {
    // The # column always shows the playlist's own order.
    if (field === 'default') return showOwnOrder();
    setSortDir(field === sortField && sortDir === 'asc' ? 'desc' : 'asc');
    setSortField(field);
  };

  const handleRemoveDuplicates = () => {
    const uniqueIds = deduplicateTrackIds(playlistTracks);
    const removed = playlistTracks.length - uniqueIds.length;
    if (removed <= 0) return;
    void props.onReplacePlaylistTracks(playlist.id, uniqueIds, fmt(loc.notifications.playlistDuplicatesRemovedMsg, String(removed)), true);
  };

  const handleSaveOrder = async () => {
    await props.onReplacePlaylistTracks(
      playlist.id,
      entries.map((entry) => entry.track.id),
      loc.notifications.playlistOrderSavedMsg,
      true,
    );
    showOwnOrder();
  };

  return (
    <>
      <Card variant="panel" padding="md" className="flex flex-col gap-3">
        <PlaylistDetailHero
          playlist={playlist}
          stats={detailStats}
          coverUrls={detailCovers.coverUrls}
          coverAlbumIds={detailCovers.coverAlbumIds}
          albumsById={albumsById}
          isPlaying={nowPlayingPlaylist?.playlistId === playlist.id}
          loc={loc}
          onPlay={() => props.onPlayLibraryTrack(playlistTracks[0], playlistTracks, playlist, 0)}
          onShuffle={() => props.onShuffleAll(playlistTracks, playlist)}
          onAddToQueue={() => queueTracks(playlistTracks)}
          onOpenAddTracks={() => setAddTracksOpen(true)}
          onTogglePin={() => void props.onTogglePinPlaylist(playlist)}
          onOpenEdit={() => props.onEdit({ kind: 'edit', playlist })}
          onOpenDuplicate={() => props.onEdit({ kind: 'duplicate', playlist })}
          onPickCover={() => void props.onPickPlaylistCover(playlist.id)}
          onClearCover={() => void props.onClearPlaylistCover(playlist.id)}
          onExportM3u8={() => props.onExportPlaylistM3u8(playlist)}
          onRemoveDuplicates={handleRemoveDuplicates}
          onRequestDelete={() => props.onRequestDelete(playlist)}
        />

        {playlistTracks.length > 0 && !isLoadingTracks && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="grow basis-50">
              <TextField
                icon={<Search size={16} />}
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
                <Button disabled={search.trim() !== ''} onClick={() => void handleSaveOrder()}>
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
            playlist={playlist}
            entries={entries}
            totalTracksCount={playlistTracks.length}
            albumsById={albumsById}
            activeTrackId={props.activeTrackId}
            currentPlayingTrack={props.currentPlayingTrack}
            nowPlayingPlaylist={nowPlayingPlaylist}
            table={table}
            onHiddenByFitChange={setHiddenByFit}
            sortField={sortField}
            sortDir={sortDir}
            onSort={handleSort}
            contentKey={contentKey}
            canReorder={isOwnOrder && !search.trim()}
            loc={loc}
            onPlayTrackAt={(track, entryIndex, source) => props.onPlayLibraryTrack(track, playlistTracks, source, entryIndex)}
            onPlayTracks={(list) => props.onPlayLibraryTrack(list[0], list)}
            onQueueTracks={queueTracks}
            onAddTracksToPlaylist={props.onPickPlaylistFor}
            onAddTrackToQueue={props.onAddTrackToQueue}
            onAddTrackNext={props.onAddTrackNextToQueue}
            onToggleFavorite={props.onToggleFavorite}
            onSetRating={props.onSetTrackRating}
            onShowStats={props.onShowTrackStats}
            onRemoveEntry={props.onRemoveTrackFromPlaylist}
            onRemoveEntries={(indices) => void props.onRemoveTracksFromPlaylist(playlist.id, indices)}
            onMoveEntries={(fromIndices, insertSlot) => void props.onMovePlaylistTracks(playlist.id, fromIndices, insertSlot)}
            onOpenAlbum={props.onOpenAlbum}
            onEditTags={props.onEditTags}
            onCreateStemProject={props.onCreateStemProject}
            onOpenContainingFolder={props.onOpenContainingFolder}
            onOpenAddTracks={() => setAddTracksOpen(true)}
            onClearFilters={() => setSearch('')}
          />
        )}
      </Card>

      <PlaylistAddTracksModal
        isOpen={addTracksOpen}
        playlist={playlist}
        existingTracks={playlistTracks}
        albums={albums}
        albumsById={albumsById}
        loc={loc}
        onClose={() => setAddTracksOpen(false)}
        onAddTracks={props.onAddTracksToPlaylist}
      />
    </>
  );
}
