import {
  useDspActions,
  useLibraryActions,
  useLibraryState,
  useModalActions,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
} from '../../../contexts/appContexts';
import { useCallback } from 'react';
import { LibraryView } from '../../../views/library/LibraryView';

/** The library with its values from the app contexts. */
export function LibraryViewHost() {
  const { loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const modalActions = useModalActions();
  const { handleScanTrackReplayGain } = useDspActions();
  const { activeTrackId, currentPlayingTrack } = usePlaybackState();
  const { addTrackToQueue, addTrackNextToQueue, addUrisToQueue } = usePlaybackActions();
  // The managers of other tabs change while the library stays the same, e.g. with every download step.
  const { searchManager: _searchManager, downloadsManager: _downloadsManager, ...library } = useLibraryState();
  const libraryActions = useLibraryActions();
  const { setActiveTab } = useShellActions();
  const openDownloads = useCallback(() => setActiveTab('downloads'), [setActiveTab]);

  return (
    <LibraryView
      {...library}
      {...libraryActions}
      {...modalActions}
      loc={loc}
      activeTrackId={activeTrackId}
      currentPlayingTrack={currentPlayingTrack}
      handleAddTrackToQueue={addTrackToQueue}
      handleAddTrackNextToQueue={addTrackNextToQueue}
      handleAddUrisToQueue={addUrisToQueue}
      handleScanTrackReplayGain={handleScanTrackReplayGain}
      onOpenDownloads={openDownloads}
      showMessage={showMessage}
    />
  );
}
