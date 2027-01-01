import { useCallback } from 'react';
import {
  useLibraryState,
  useModalActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
} from '../../../contexts/appContexts';
import { usePlayingCatalogUris } from '../../../hooks/usePlayingCatalogUris';
import { SearchView } from '../../../views/search/SearchView';

/** Search in the streaming services and servers. */
export function SearchViewHost() {
  const { loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { status } = usePlaybackState();
  const playingUris = usePlayingCatalogUris(status.current_track);
  const { searchManager } = useLibraryState();
  const { openSettings } = useModalActions();
  const openProvidersSettings = useCallback(() => openSettings('providers'), [openSettings]);
  const { setActiveTab } = useShellActions();
  const openDownloads = useCallback(() => setActiveTab('downloads'), [setActiveTab]);

  return (
    <SearchView
      loc={loc}
      playingUris={playingUris}
      showMessage={showMessage}
      onOpenProvidersSettings={openProvidersSettings}
      onOpenDownloads={openDownloads}
      searchManager={searchManager}
    />
  );
}
