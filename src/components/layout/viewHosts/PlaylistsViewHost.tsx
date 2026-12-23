import {
  useLibraryActions,
  useLibraryState,
  useModalActions,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
} from '../../../contexts/appContexts';
import { useLibraryNavigation } from '../../../contexts/useLibraryNavigation';
import { usePlaylistPlayback } from '../../../hooks/usePlaylistPlayback';
import { playlistOriginOf } from '../../../utils/playlistOrigins';
import { formatTime } from '../../../utils/timeFormat';
import { PlaylistsView } from '../../../views/playlists/PlaylistsView';

/** Playlists with their values from the app contexts. */
export function PlaylistsViewHost() {
  const prefs = usePreferencesState();
  const prefsActions = usePreferencesActions();
  const modalActions = useModalActions();
  const playback = usePlaybackState();
  const playbackActions = usePlaybackActions();
  const library = useLibraryState();
  const libraryActions = useLibraryActions();
  const { openAlbum } = useLibraryNavigation();
  const { playPlaylist, shufflePlaylist, addPlaylistToQueue } = usePlaylistPlayback({
    playTracks: libraryActions.handlePlayLibraryTrack,
    shuffleTracks: libraryActions.handleShuffleAll,
    addUrisToQueue: playbackActions.addUrisToQueue,
    showMessage: prefsActions.showMessage,
    loc: prefs.loc,
  });
  const nowPlayingPlaylist = playlistOriginOf(library.queueOrigins, playback.status.current_track?.id);

  return (
    <PlaylistsView
      layoutMaxWidth={prefs.layoutMaxWidth}
      loc={prefs.loc}
      playlists={library.playlists}
      tracks={library.tracks}
      albums={library.albums}
      activeTrackId={playback.activeTrackId}
      currentPlayingTrack={playback.currentPlayingTrack}
      nowPlayingPlaylist={nowPlayingPlaylist}
      selectedPlaylist={library.selectedPlaylist}
      playlistTracks={library.playlistTracks}
      isLoadingTracks={library.isPlaylistTracksLoading}
      onCreatePlaylist={libraryActions.handleCreatePlaylist}
      onUpdatePlaylistDetails={libraryActions.handleUpdatePlaylistDetails}
      onTogglePinPlaylist={libraryActions.handleTogglePinPlaylist}
      onDuplicatePlaylist={libraryActions.handleDuplicatePlaylist}
      onPickPlaylistCover={libraryActions.handlePickPlaylistCover}
      onClearPlaylistCover={libraryActions.handleClearPlaylistCover}
      onImportPlaylistM3u8={libraryActions.handleImportPlaylistM3u8}
      onExportPlaylistM3u8={libraryActions.handleExportPlaylistM3u8}
      onDeletePlaylist={libraryActions.handleDeletePlaylist}
      onOpenPlaylist={libraryActions.handleOpenPlaylist}
      onPlayPlaylist={playPlaylist}
      onShufflePlaylist={shufflePlaylist}
      onAddPlaylistToQueue={addPlaylistToQueue}
      onPlayLibraryTrack={libraryActions.handlePlayLibraryTrack}
      onShuffleAll={libraryActions.handleShuffleAll}
      refreshQueue={playbackActions.refreshQueue}
      showMessage={prefsActions.showMessage}
      formatTime={formatTime}
      onAddTrackToQueue={playbackActions.addTrackToQueue}
      onAddTrackNextToQueue={playbackActions.addTrackNextToQueue}
      onAddUrisToQueue={playbackActions.addUrisToQueue}
      onToggleFavorite={libraryActions.handleToggleFavorite}
      onSetTrackRating={libraryActions.handleSetTrackRating}
      onShowTrackStats={modalActions.setStatsModalTrack}
      onCreatePlaylistWithTracks={libraryActions.handleCreatePlaylistWithTracks}
      smartPlaylists={library.smartPlaylists}
      onAddTracksToPlaylist={libraryActions.handleAddTracksToPlaylist}
      onRemoveTrackFromPlaylist={libraryActions.handleRemoveTrackFromPlaylist}
      onRemoveTracksFromPlaylist={libraryActions.handleRemoveTracksFromPlaylist}
      onMovePlaylistTracks={libraryActions.handleMovePlaylistTracks}
      onReplacePlaylistTracks={libraryActions.handleReplacePlaylistTracks}
      onOpenAlbum={openAlbum}
      onEditTags={modalActions.setTagEditorTrack}
      onCreateStemProject={modalActions.openCreateStemProject}
      onOpenContainingFolder={libraryActions.handleOpenContainingFolder}
    />
  );
}
