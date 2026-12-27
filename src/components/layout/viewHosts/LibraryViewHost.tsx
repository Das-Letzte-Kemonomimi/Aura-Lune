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
import { formatTime } from '../../../utils/timeFormat';
import { LibraryView } from '../../../views/library/LibraryView';

/** The library with its values from the app contexts. */
export function LibraryViewHost() {
  const prefs = usePreferencesState();
  const prefsActions = usePreferencesActions();
  const modalActions = useModalActions();
  const dspActions = useDspActions();
  const playback = usePlaybackState();
  const playbackActions = usePlaybackActions();
  const library = useLibraryState();
  const libraryActions = useLibraryActions();
  const { setActiveTab } = useShellActions();
  const openDownloads = useCallback(() => setActiveTab('downloads'), [setActiveTab]);

  return (
    <LibraryView
      layoutMaxWidth={prefs.layoutMaxWidth}
      currentLang={prefs.language}
      language={prefs.language}
      loc={prefs.loc}
      albums={library.albums}
      libraryArtists={library.libraryArtists}
      sortedAlbums={library.sortedAlbums}
      activeTrackId={playback.activeTrackId}
      currentPlayingTrack={playback.currentPlayingTrack}
      status={playback.status}
      librarySubView={library.librarySubView}
      selectedArtistName={library.selectedArtistName}
      setSelectedArtistName={libraryActions.setSelectedArtistName}
      setLibrarySubView={libraryActions.setLibrarySubView}
      librarySearch={library.librarySearch}
      setLibrarySearch={libraryActions.setLibrarySearch}
      librarySearchInputRef={library.librarySearchInputRef}
      libraryFormatFilter={library.libraryFormatFilter}
      setLibraryFormatFilter={libraryActions.setLibraryFormatFilter}
      isFacetsFilterEnabled={library.isFacetsFilterEnabled}
      setIsFacetsFilterEnabled={libraryActions.setIsFacetsFilterEnabled}
      facetSelectedArtist={library.facetSelectedArtist}
      setFacetSelectedArtist={libraryActions.setFacetSelectedArtist}
      facetSelectedComposer={library.facetSelectedComposer}
      setFacetSelectedComposer={libraryActions.setFacetSelectedComposer}
      facetSelectedAlbumId={library.facetSelectedAlbumId}
      setFacetSelectedAlbumId={libraryActions.setFacetSelectedAlbumId}
      facetSelectedFormat={library.facetSelectedFormat}
      setFacetSelectedFormat={libraryActions.setFacetSelectedFormat}
      trackFilters={library.trackFilters}
      updateTrackFilters={libraryActions.updateTrackFilters}
      clearTrackFilters={libraryActions.clearTrackFilters}
      groupBy={library.groupBy}
      setGroupBy={libraryActions.setGroupBy}
      libraryFilterKey={library.libraryFilterKey}
      fetchListedTracks={libraryActions.fetchListedTracks}
      fetchListedTrackIds={libraryActions.fetchListedTrackIds}
      findListedTrack={libraryActions.findListedTrack}
      playlists={library.playlists}
      handleCreatePlaylistWithTracks={libraryActions.handleCreatePlaylistWithTracks}
      handleAddTracksToPlaylist={libraryActions.handleAddTracksToPlaylist}
      smartPlaylistFilter={library.smartPlaylistFilter}
      setSmartPlaylistFilter={libraryActions.setSmartPlaylistFilter}
      smartPlaylists={library.smartPlaylists}
      selectSmartPlaylist={libraryActions.selectSmartPlaylist}
      hideDuplicates={library.hideDuplicates}
      setHideDuplicates={libraryActions.setHideDuplicates}
      sortField={library.sortField}
      setSortField={libraryActions.setSortField}
      sortOrder={library.sortOrder}
      setSortOrder={libraryActions.setSortOrder}
      handleSort={libraryActions.handleSort}
      albumSortField={library.albumSortField}
      setAlbumSortField={libraryActions.setAlbumSortField}
      albumSortOrder={library.albumSortOrder}
      setAlbumSortOrder={libraryActions.setAlbumSortOrder}
      albumGridSize={library.albumGridSize}
      setAlbumGridSize={libraryActions.setAlbumGridSize}
      albumViewMode={library.albumViewMode}
      setAlbumViewMode={libraryActions.setAlbumViewMode}
      albumCoverFilter={library.albumCoverFilter}
      setAlbumCoverFilter={libraryActions.setAlbumCoverFilter}
      albumsWithCoverCount={library.albumsWithCoverCount}
      albumsWithoutCoverCount={library.albumsWithoutCoverCount}
      selectedAlbumDetail={library.selectedAlbumDetail}
      handleOpenAlbumDetail={libraryActions.handleOpenAlbumDetail}
      handleBackFromAlbumDetail={libraryActions.handleBackFromAlbumDetail}
      selectedAlbumForMb={library.selectedAlbumForMb}
      setSelectedAlbumForMb={libraryActions.setSelectedAlbumForMb}
      handleOpenMbModal={libraryActions.handleOpenMbModal}
      mbSearchTitle={library.mbSearchTitle}
      setMbSearchTitle={libraryActions.setMbSearchTitle}
      mbSearchArtist={library.mbSearchArtist}
      setMbSearchArtist={libraryActions.setMbSearchArtist}
      mbCandidates={library.mbCandidates}
      isSearchingMb={library.isSearchingMb}
      isFetchingCover={library.isFetchingCover}
      handleSearchMusicBrainz={libraryActions.handleSearchMusicBrainz}
      handleSelectCandidateAndFetchCover={libraryActions.handleSelectCandidateAndFetchCover}
      handleOpenCoverPicker={modalActions.handleOpenCoverPicker}
      handlePlayLibraryTrack={libraryActions.handlePlayLibraryTrack}
      handleAddTrackToQueue={playbackActions.addTrackToQueue}
      handleAddTrackNextToQueue={playbackActions.addTrackNextToQueue}
      handleAddUrisToQueue={playbackActions.addUrisToQueue}
      handlePlayAlbum={libraryActions.handlePlayAlbum}
      handleAddAlbumToQueue={libraryActions.handleAddAlbumToQueue}
      handleToggleFavorite={libraryActions.handleToggleFavorite}
      handleSetTrackRating={libraryActions.handleSetTrackRating}
      handleScanTrackReplayGain={dspActions.handleScanTrackReplayGain}
      handleOpenContainingFolder={libraryActions.handleOpenContainingFolder}
      handleShuffleAll={libraryActions.handleShuffleAll}
      setTagEditorTrack={modalActions.setTagEditorTrack}
      setStatsModalTrack={modalActions.setStatsModalTrack}
      setTrackToAddToPlaylist={modalActions.setTrackToAddToPlaylist}
      setShowPlaylistModal={modalActions.setShowPlaylistModal}
      setCreateStemProjectTrack={modalActions.setCreateStemProjectTrack}
      setIsCreateStemProjectOpen={modalActions.setIsCreateStemProjectOpen}
      setIsCueModalOpen={modalActions.setIsCueModalOpen}
      setIsDuplicateFinderOpen={modalActions.setIsDuplicateFinderOpen}
      setIsFileRenamerOpen={modalActions.setIsFileRenamerOpen}
      onOpenDownloads={openDownloads}
      setShowDownloadHub={modalActions.setShowDownloadHub}
      isScanFolderOpen={library.isScanFolderOpen}
      setIsScanFolderOpen={libraryActions.setIsScanFolderOpen}
      scanFolder={library.scanFolder}
      setScanFolder={libraryActions.setScanFolder}
      handlePickFolder={libraryActions.handlePickFolder}
      handlePickFiles={libraryActions.handlePickFiles}
      handleScanLibrary={libraryActions.handleScanLibrary}
      isScanning={library.isScanning}
      scanResult={library.scanResult}
      loadLibrary={libraryActions.loadLibrary}
      handleTriggerBackgroundCoverFetch={libraryActions.handleTriggerBackgroundCoverFetch}
      coverSyncProgress={library.coverSyncProgress}
      libraryRefresh={library.libraryRefresh}
      libraryRefreshSummary={library.libraryRefreshSummary}
      startLibraryRefresh={libraryActions.startLibraryRefresh}
      updateDownloadCovers={libraryActions.updateDownloadCovers}
      releaseCoverSummary={library.releaseCoverSummary}
      dismissReleaseCoverSummary={libraryActions.dismissReleaseCoverSummary}
      cancelLibraryJob={libraryActions.cancelLibraryJob}
      dismissLibraryRefreshSummary={libraryActions.dismissLibraryRefreshSummary}
      librarySummary={library.librarySummary}
      libraryVersion={library.libraryVersion}
      trackPage={library.trackPage}
      trackPageError={library.trackPageError}
      trackPageNumber={library.trackPageNumber}
      setTrackPageNumber={libraryActions.setTrackPageNumber}
      trackPageSize={library.trackPageSize}
      setTrackPageSize={libraryActions.setTrackPageSize}
      buildCurrentTrackQuery={libraryActions.buildCurrentTrackQuery}
      albumById={library.albumById}
      showMessage={prefsActions.showMessage}
      formatTime={formatTime}
    />
  );
}
