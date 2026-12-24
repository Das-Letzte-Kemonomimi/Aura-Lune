import React from 'react';
import {
  useLibraryActions,
  useLibraryState,
  useModalActions,
  useModalState,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesState,
} from '../../../contexts/appContexts';

const PlaylistSelectModal = React.lazy(() => import('../PlaylistSelectModal').then((m) => ({ default: m.PlaylistSelectModal })));
const SaveQueueModal = React.lazy(() => import('../SaveQueueModal').then((m) => ({ default: m.SaveQueueModal })));
const AddRadioStationModal = React.lazy(() => import('../AddRadioStationModal').then((m) => ({ default: m.AddRadioStationModal })));

/** Adds a track to a playlist. */
export function PlaylistSelectModalHost() {
  const { loc } = usePreferencesState();
  const { trackToAddToPlaylist } = useModalState();
  const { closeAddToPlaylist } = useModalActions();
  const { playlists, albums } = useLibraryState();
  const { handleAddTrackToPlaylist, handleCreatePlaylistWithTracks } = useLibraryActions();

  return (
    <PlaylistSelectModal
      isOpen
      onClose={closeAddToPlaylist}
      trackIds={trackToAddToPlaylist ? [trackToAddToPlaylist.id] : []}
      title={trackToAddToPlaylist?.title}
      playlists={playlists}
      albums={albums}
      onSelectPlaylist={(playlistId, [trackId]) => void handleAddTrackToPlaylist(playlistId, trackId)}
      onCreateAndAdd={handleCreatePlaylistWithTracks}
      loc={loc}
    />
  );
}

/** Saves the queue as a playlist. */
export function SaveQueueModalHost() {
  const { language } = usePreferencesState();
  const { queue } = usePlaybackState();
  const { confirmSaveQueueAsPlaylist } = usePlaybackActions();
  const { setIsSaveQueueModalOpen } = useModalActions();

  return (
    <SaveQueueModal
      isOpen
      currentLang={language}
      queueLength={queue.items.length}
      onClose={() => setIsSaveQueueModalOpen(false)}
      onSave={confirmSaveQueueAsPlaylist}
    />
  );
}

/** Adds the listener's own radio station. */
export function AddRadioStationModalHost() {
  const { language } = usePreferencesState();
  const { handleSaveCustomStation } = useLibraryActions();
  const { setIsAddStationModalOpen } = useModalActions();

  return (
    <AddRadioStationModal
      isOpen
      currentLang={language}
      onClose={() => setIsAddStationModalOpen(false)}
      onSave={handleSaveCustomStation}
    />
  );
}
