import { useNowPlayingNavigation } from '../hooks/useNowPlayingNavigation';
import { useLibraryActions, useLibraryState, useShellActions, useShellState } from './appContexts';

/** Opens an album or an artist in the library, from any view. */
export function useLibraryNavigation() {
  const { librarySubView, selectedAlbumDetail } = useLibraryState();
  const { setLibrarySubView, handleOpenAlbumDetail, setLibrarySearch, setSelectedArtistName } = useLibraryActions();
  const { activeTab, mainContentRef } = useShellState();
  const { setActiveTab } = useShellActions();

  return useNowPlayingNavigation({
    librarySubView,
    selectedAlbumDetail,
    setLibrarySubView,
    handleOpenAlbumDetail,
    setLibrarySearch,
    setSelectedArtistName,
    activeTab,
    setActiveTab,
    mainContentRef,
  });
}
