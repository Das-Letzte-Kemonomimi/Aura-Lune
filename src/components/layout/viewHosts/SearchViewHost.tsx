import { useCallback } from 'react';
import {
  useLibraryState,
  useModalActions,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
} from '../../../contexts/appContexts';
import { SearchView } from '../../../views/search/SearchView';

/** Search in the streaming services and servers. */
export function SearchViewHost() {
  const { loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { status } = usePlaybackState();
  const { refreshQueue, refreshStatus } = usePlaybackActions();
  const { searchManager } = useLibraryState();
  const { openSettings } = useModalActions();
  const openProvidersSettings = useCallback(() => openSettings('providers'), [openSettings]);
  const { setActiveTab } = useShellActions();
  const openDownloads = useCallback(() => setActiveTab('downloads'), [setActiveTab]);

  return (
    <SearchView
      loc={loc}
      currentPlayingUri={status.current_track?.uri ?? null}
      refreshQueue={refreshQueue}
      refreshStatus={refreshStatus}
      showMessage={showMessage}
      onOpenProvidersSettings={openProvidersSettings}
      onOpenDownloads={openDownloads}
      searchManager={searchManager}
    />
  );
}
