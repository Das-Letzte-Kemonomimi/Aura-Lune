import { errorMessage, invoke } from '../api/ipc';
import { fmt } from '../utils/fmt';
import type { useAudioSettings } from './useAudioSettings';
import { useShallowMemo } from './useShallowMemo';
import { useStableCallback } from './useStableCallback';
import { openAlbumInLibrary } from './useNowPlayingNavigation';
import { playlistOriginOf } from '../utils/playlistOrigins';
import type { AppTab } from '../types/navigation';
import type { Playlist } from '../types/playlist';
import type { AlbumRecord, TrackRecord } from '../types/library';
import type { useLibraryManager } from './useLibraryManager';
import type { useLibraryPlaybackActions } from './useLibraryPlaybackActions';
import type { useModalManager } from './useModalManager';
import type { usePlaybackController } from './usePlaybackController';
import type { useDspManager } from './useDspManager';
import type { usePlaybackQueue } from './usePlaybackQueue';
import type { usePlaylistManager } from './usePlaylistManager';
import type { useMusicBrainzManager } from './useMusicBrainzManager';
import type { useAudioMasteringEffects } from './useAudioMasteringEffects';
import type { useSearchIntegrations } from './useSearchIntegrations';
import type { DownloadsManager } from './useDownloadsManager';
import type { PlayerViewProps } from '../views/player/PlayerView';
import type { LibraryViewProps } from '../views/library/LibraryView';
import type { DspStudioViewProps } from '../views/dsp/DspStudioView';
import type { PlaylistsViewProps } from '../views/playlists/PlaylistsView';
import type { SearchViewProps } from '../views/search/SearchView';
import type { StatsDashboardViewProps } from '../views/stats/StatsDashboardView';
import type { DownloadsViewProps } from '../views/downloads/DownloadsView';
import type { StemProjectsRouterProps, RadioRouterProps } from '../components/layout/MainContentRouter';

/** All values the main view props are built from. */
export type MainViewInputs = PlayerViewProps &
  LibraryViewProps &
  DspStudioViewProps &
  PlaylistsViewProps &
  StatsDashboardViewProps &
  StemProjectsRouterProps &
  RadioRouterProps;

/**
 * Parameters: managers (domain hooks) and single values from `App`.
 * Every field is typed with the prop type of the view it goes to, so a wrong type passed
 * from `App` is a compile error. Completeness (whether every field was provided by a
 * manager or `App`) is not checked; that is the job of the target React contexts.
 */
/** Results of the domain hooks merged into one shared pool of values. */
type ManagerOutputs = ReturnType<typeof useLibraryManager> &
  ReturnType<typeof useLibraryPlaybackActions> &
  ReturnType<typeof useModalManager> &
  ReturnType<typeof usePlaybackController> &
  ReturnType<typeof useDspManager> &
  ReturnType<typeof usePlaybackQueue> &
  ReturnType<typeof usePlaylistManager> &
  ReturnType<typeof useMusicBrainzManager> &
  ReturnType<typeof useAudioMasteringEffects> &
  ReturnType<typeof useAudioSettings>;

export type UseMainRouterPropsParams = Partial<MainViewInputs> & {
  /** The main tab the handlers are called from. */
  activeTab?: AppTab;
  library?: ReturnType<typeof useLibraryManager>;
  libraryActions?: ReturnType<typeof useLibraryPlaybackActions>;
  modals?: ReturnType<typeof useModalManager>;
  playback?: ReturnType<typeof usePlaybackController>;
  dsp?: ReturnType<typeof useDspManager>;
  queueManager?: ReturnType<typeof usePlaybackQueue>;
  playlistsManager?: ReturnType<typeof usePlaylistManager>;
  musicbrainz?: ReturnType<typeof useMusicBrainzManager>;
  mastering?: ReturnType<typeof useAudioMasteringEffects>;
  audioSettings?: ReturnType<typeof useAudioSettings>;
  searchManager?: ReturnType<typeof useSearchIntegrations>;
  downloadsManager?: DownloadsManager;
};

export function useMainRouterProps(params: UseMainRouterPropsParams) {
  const p = {
    ...(params.library || {}),
    ...(params.libraryActions || {}),
    ...(params.modals || {}),
    ...(params.playback || {}),
    ...(params.dsp || {}),
    ...(params.queueManager || {}),
    ...(params.playlistsManager || {}),
    ...(params.musicbrainz || {}),
    ...(params.mastering || {}),
    // Crossfeed and the single-track ReplayGain scan (previously not passed, so the buttons did nothing).
    ...(params.audioSettings || {}),
    ...(params.queueManager ? {
      handlePlayQueueIndex: params.queueManager.playQueueIndex,
      handleRemoveFromQueue: params.queueManager.removeFromQueue,
      handleRemoveQueueItems: params.queueManager.removeQueueItems,
      handleMoveQueueItem: params.queueManager.moveQueueItem,
      handleMoveQueueItems: params.queueManager.moveQueueItems,
      handleMoveShuffleItems: params.queueManager.moveShuffleItems,
      handleCleanupQueue: params.queueManager.cleanupQueue,
      handleClearQueue: params.queueManager.clearQueue,
      confirmSaveQueueAsPlaylist: params.queueManager.confirmSaveQueueAsPlaylist,
      handleAddTrackToQueue: params.queueManager.addTrackToQueue,
      handleAddTrackNextToQueue: params.queueManager.addTrackNextToQueue,
      handleAddUrisToQueue: params.queueManager.addUrisToQueue,
    } : {}),
    ...params,
  } as MainViewInputs & ManagerOutputs & Pick<UseMainRouterPropsParams, 'modals'>;
  const handleOpenStemProject = useStableCallback((pid: number) => {
    p.setActiveStemProjectId(pid);
    p.setIsStemStudioOpen(true);
  });
  const handleOpenAlbumInLibrary = useStableCallback((album: AlbumRecord) => {
    openAlbumInLibrary({ ...p, activeTab: params.activeTab ?? 'player' }, album);
  });
  const handleOpenCreateStemProject = useStableCallback(() => {
    p.setCreateStemProjectTrack(p.currentPlayingTrack || null);
    p.setIsCreateStemProjectOpen(true);
  });
  const handleCreateStemProjectForTrack = useStableCallback((track: TrackRecord) => {
    p.setCreateStemProjectTrack(track);
    p.setIsCreateStemProjectOpen(true);
  });
  const handlePlayPlaylist = useStableCallback(async (pl: Playlist) => {
    try {
      const tr = await invoke<TrackRecord[]>('get_playlist_tracks', { playlistId: pl.id });
      if (tr.length === 0) {
        p.showMessage(p.loc.playlists.empty, true);
        return;
      }
      void p.handlePlayLibraryTrack(tr[0], tr, pl, 0);
    } catch (e: unknown) {
      p.showMessage(`${p.loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });
  const handleShufflePlaylist = useStableCallback(async (pl: Playlist) => {
    try {
      const tr = await invoke<TrackRecord[]>('get_playlist_tracks', { playlistId: pl.id });
      if (tr.length === 0) {
        p.showMessage(p.loc.playlists.empty, true);
        return;
      }
      void p.handleShuffleAll(tr, pl);
    } catch (e: unknown) {
      p.showMessage(`${p.loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });
  const handleAddPlaylistToQueue = useStableCallback(async (pl: Playlist) => {
    try {
      const tr = await invoke<TrackRecord[]>('get_playlist_tracks', { playlistId: pl.id });
      if (tr.length === 0) {
        p.showMessage(p.loc.playlists.empty, true);
        return;
      }
      if (p.handleAddUrisToQueue) {
        await p.handleAddUrisToQueue(tr.map((t) => t.path));
        return;
      }
      await invoke('add_uris_to_queue', { uris: tr.map((t) => t.path) });
      await p.refreshQueue();
      p.showMessage(fmt(p.loc.notifications.loadedTracksToQueueMsg, String(tr.length)));
    } catch (e: unknown) {
      p.showMessage(`${p.loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });
  const handleOpenProvidersSettings = useStableCallback(() => {
    p.setSettingsTab?.('providers');
    p.setIsSettingsOpen?.(true);
  });
  const handleOpenAddRadioStation = useStableCallback(() => {
    p.setIsAddStationModalOpen(true);
  });
  const handleOpenDownloads = useStableCallback(() => {
    p.setActiveTab?.('downloads');
  });
  // The playlist the playing queue item was queued from, if any (Now Playing shows it and offers to remove the song).
  const nowPlayingPlaylist = playlistOriginOf(p.queueOrigins, p.status?.current_track?.id);
  const handleRemoveNowPlayingFromPlaylist = useStableCallback(() => {
    const origin = playlistOriginOf(p.queueOrigins, p.status?.current_track?.id);
    if (!origin) return;
    void p.handleRemoveTrackFromPlaylist(origin.playlistId, origin.playlistIndex, origin.trackId);
  });
  // Only a song that is in the library can go into a playlist (not radio or a stream).
  const canAddNowPlayingToPlaylist = Boolean(
    p.currentPlayingTrack && p.currentPlayingTrack.id === p.status?.current_track?.track_id,
  );
  const handleAddNowPlayingToPlaylist = useStableCallback(() => {
    if (!p.currentPlayingTrack || !canAddNowPlayingToPlaylist) return;
    p.setTrackToAddToPlaylist(p.currentPlayingTrack);
    p.setShowPlaylistModal(true);
  });
  const handleStatsPlayTrack = useStableCallback((track: TrackRecord) => {
    if (p.handlePlayLibraryTrack) {
      p.handlePlayLibraryTrack(track);
    }
  });
  const handleStatsOpenModal = useStableCallback((track: TrackRecord) => {
    if (p.setStatsModalTrack) {
      p.setStatsModalTrack(track);
    } else if (p.modals?.setStatsModalTrack) {
      p.modals.setStatsModalTrack(track);
    }
  });
  const handleStatsOpenRecap = useStableCallback(() => {
    if (p.setIsRecapModalOpen) {
      p.setIsRecapModalOpen(true);
    } else if (p.modals?.setIsRecapModalOpen) {
      p.modals.setIsRecapModalOpen(true);
    }
  });

  const playerProps = useShallowMemo<PlayerViewProps>({
    layoutMaxWidth: p.layoutMaxWidth,
    language: p.language,
    loc: p.loc,
    status: p.status,
    activeTrackId: p.activeTrackId,
    currentPlayingTrack: p.currentPlayingTrack,
    tracks: p.tracks,
    albums: p.albums,
    currentAlbum: p.currentAlbum,
    currentCover: p.currentCover,
    isCoverLoading: p.isCoverLoading,
    cleanLiveTitle: p.cleanLiveTitle,
    nowPlayingPlaylist,
    handleRemoveNowPlayingFromPlaylist,
    canAddNowPlayingToPlaylist,
    handleAddNowPlayingToPlaylist,
    effectiveDisplayTitle: p.effectiveDisplayTitle,
    effectiveDisplayArtist: p.effectiveDisplayArtist,
    filePath: p.filePath,
    setFilePath: p.setFilePath,
    volumeUnit: p.volumeUnit,
    formatVolumeValue: p.formatVolumeValue,
    handleToggleVolumeUnit: p.handleToggleVolumeUnit,
    seekFadeEnabled: p.seekFadeEnabled,
    handleToggleSeekFade: p.handleToggleSeekFade,
    infinityQueue: p.infinityQueue,
    handleToggleInfinityQueue: p.handleToggleInfinityQueue,
    setIsAudioPathModalOpen: p.setIsAudioPathModalOpen,
    setIsLoFiModalOpen: p.setIsLoFiModalOpen,
    setIsLoopEditorOpen: p.setIsLoopEditorOpen,
    setIsPracticeModeOpen: p.setIsPracticeModeOpen,
    practiceSession: p.practiceSession,
    setIsBookmarksModalOpen: p.setIsBookmarksModalOpen,
    setIsSaveQueueModalOpen: p.setIsSaveQueueModalOpen,
    setStatsModalTrack: p.setStatsModalTrack,
    setActiveTab: p.setActiveTab,
    playerTab: p.playerTab,
    setPlayerTab: p.setPlayerTab,
    showDesktopLyrics: p.showDesktopLyrics,
    onToggleDesktopLyrics: p.onToggleDesktopLyrics,
    setIsKeyBpmModalOpen: p.setIsKeyBpmModalOpen,
    setIsAnalysisModalOpen: p.setIsAnalysisModalOpen,
    setIsHarmonicSuggesterOpen: p.setIsHarmonicSuggesterOpen,
    setIsExportOpen: p.setIsExportOpen,
    ambienceMode: p.ambienceMode,
    onSelectAmbience: p.onSelectAmbience,
    isSoundscapeOpen: p.isSoundscapeOpen,
    setIsSoundscapeOpen: p.setIsSoundscapeOpen,
    setIsSleepTimerOpen: p.setIsSleepTimerOpen,
    sleepTimerRemainingSec: p.sleepTimerRemainingSec,
    sleepTimerTargetMode: p.sleepTimerTargetMode,
    sleepTimerFadeOut: p.sleepTimerFadeOut,
    handleSetSleepTimer: p.handleSetSleepTimer,
    handleCancelSleepTimer: p.handleCancelSleepTimer,
    revealPlayerPanel: p.revealPlayerPanel,
    onPlayerPanelRevealed: p.onPlayerPanelRevealed,
    onTransportVisibilityChange: p.onTransportVisibilityChange,
    setIsBigScreen: p.setIsBigScreen,
    toggleMiniPlayer: p.toggleMiniPlayer,
    handleOpenCreateStemProject,
    themeBgImage: p.themeBgImage,
    themeOverlay: p.themeOverlay,
    themeBlur: p.themeBlur,
    handleThemeOverlayChange: p.handleThemeOverlayChange,
    handleThemeBlurChange: p.handleThemeBlurChange,
    handlePickWallpaperFromDisk: p.handlePickWallpaperFromDisk,
    handleRemoveBgImage: p.handleRemoveBgImage,
    handleEqToggle: p.handleEqToggle,
    handleEqBandChange: p.handleEqBandChange,
    preampDb: p.preampDb,
    preampAuto: p.preampAuto,
    autoPreampValue: p.autoPreampValue,
    handlePreampChange: p.handlePreampChange,
    handleTogglePreampAuto: p.handleTogglePreampAuto,
    activeTrackKeyBpm: p.activeTrackKeyBpm,
    nowPlayingVisualMode: p.nowPlayingVisualMode,
    handleSelectNowPlayingVisualMode: p.handleSelectNowPlayingVisualMode,
    vinylRpm: p.vinylRpm,
    handleSelectVinylRpm: p.handleSelectVinylRpm,
    tapeSpeed: p.tapeSpeed,
    handleSelectTapeSpeed: p.handleSelectTapeSpeed,
    tapeType: p.tapeType,
    handleSelectTapeType: p.handleSelectTapeType,
    activeDspVibe: p.activeDspVibe,
    handleApplyDspVibe: p.handleApplyDspVibe,
    dspBadgeTitle: p.dspBadgeTitle,
    dspCombination: p.dspCombination,
    trackWaveformPeaks: p.trackWaveformPeaks,
    trackWaveformBands: p.trackWaveformBands,
    isWaveformLoading: p.isWaveformLoading,
    loopPointA: p.loopPointA,
    setLoopPointA: p.setLoopPointA,
    loopPointB: p.loopPointB,
    setLoopPointB: p.setLoopPointB,
    currentBookmark: p.currentBookmark,
    currentTrackBookmarks: p.currentTrackBookmarks,
    handleSaveBookmark: p.handleSaveBookmark,
    handleDeleteBookmark: p.handleDeleteBookmark,
    queue: p.queue,
    isQuickLoadOpen: p.isQuickLoadOpen,
    setIsQuickLoadOpen: p.setIsQuickLoadOpen,
    handleMoveQueueItem: p.handleMoveQueueItem,
    handleMoveQueueItems: p.handleMoveQueueItems,
    handleMoveShuffleItems: p.handleMoveShuffleItems,
    handleCleanupQueue: p.handleCleanupQueue,
    handlePlayQueueIndex: p.handlePlayQueueIndex,
    handleRemoveFromQueue: p.handleRemoveFromQueue,
    handleRemoveQueueItems: p.handleRemoveQueueItems,
    handleClearQueue: p.handleClearQueue,
    setTrackToAddToPlaylist: p.setTrackToAddToPlaylist,
    setShowPlaylistModal: p.setShowPlaylistModal,
    handleSeek: p.handleSeek,
    handleSeekPreview: p.handleSeekPreview,
    handleSeekCommit: p.handleSeekCommit,
    handlePlayPause: p.handlePlayPause,
    handlePrevious: p.handlePrevious,
    handleNext: p.handleNext,
    handleToggleShuffle: p.handleToggleShuffle,
    handleCycleLoopMode: p.handleCycleLoopMode,
    handleToggleStopAfterCurrent: p.handleToggleStopAfterCurrent,
    handleToggleMute: p.handleToggleMute,
    handleVolumeChange: p.handleVolumeChange,
    handlePitchChange: p.handlePitchChange,
    handleTempoChange: p.handleTempoChange,
    handleEngineChange: p.handleEngineChange,
    handleToggleFavorite: p.handleToggleFavorite,
    handleOpenContainingFolder: p.handleOpenContainingFolder,
    handleOpenCoverPicker: p.handleOpenCoverPicker,
    handleUploadCustomCoverDirect: p.handleUploadCustomCoverDirect,
    handleOpenAlbumInLibrary,
    handleRestoreOriginalTrack: p.handleRestoreOriginalTrack,
    handleLoadFile: p.handleLoadFile,
    handlePickFiles: p.handlePickFiles,
    formatTime: p.formatTime,
    formatTimeMs: p.formatTimeMs,
    showMessage: p.showMessage,
  });

  const libraryProps = useShallowMemo<LibraryViewProps>({
    layoutMaxWidth: p.layoutMaxWidth,
    currentLang: p.language,
    language: p.language,
    loc: p.loc,
    tracks: p.tracks,
    albums: p.albums,
    filteredTracks: p.filteredTracks,
    sortedTracks: p.sortedTracks,
    sortedAlbums: p.sortedAlbums,
    activeTrackId: p.activeTrackId,
    currentPlayingTrack: p.currentPlayingTrack,
    status: p.status,
    librarySubView: p.librarySubView,
    selectedArtistName: p.selectedArtistName,
    setSelectedArtistName: p.setSelectedArtistName,
    setLibrarySubView: p.setLibrarySubView,
    librarySearch: p.librarySearch,
    setLibrarySearch: p.setLibrarySearch,
    librarySearchInputRef: p.librarySearchInputRef,
    libraryFormatFilter: p.libraryFormatFilter,
    setLibraryFormatFilter: p.setLibraryFormatFilter,
    isFacetsFilterEnabled: p.isFacetsFilterEnabled,
    setIsFacetsFilterEnabled: p.setIsFacetsFilterEnabled,
    facetSelectedArtist: p.facetSelectedArtist,
    setFacetSelectedArtist: p.setFacetSelectedArtist,
    facetSelectedComposer: p.facetSelectedComposer,
    setFacetSelectedComposer: p.setFacetSelectedComposer,
    facetSelectedAlbumId: p.facetSelectedAlbumId,
    setFacetSelectedAlbumId: p.setFacetSelectedAlbumId,
    facetSelectedFormat: p.facetSelectedFormat,
    setFacetSelectedFormat: p.setFacetSelectedFormat,
    trackFilters: p.trackFilters,
    updateTrackFilters: p.updateTrackFilters,
    clearTrackFilters: p.clearTrackFilters,
    groupBy: p.groupBy,
    setGroupBy: p.setGroupBy,
    libraryFilterKey: p.libraryFilterKey,
    fetchListedTracks: p.fetchListedTracks,
    playlists: p.playlists,
    handleCreatePlaylistWithTracks: p.handleCreatePlaylistWithTracks,
    handleAddTracksToPlaylist: p.handleAddTracksToPlaylist,
    smartPlaylistFilter: p.smartPlaylistFilter,
    setSmartPlaylistFilter: p.setSmartPlaylistFilter,
    smartPlaylists: p.smartPlaylists,
    selectSmartPlaylist: p.selectSmartPlaylist,
    hideDuplicates: p.hideDuplicates,
    setHideDuplicates: p.setHideDuplicates,
    sortField: p.sortField,
    setSortField: p.setSortField,
    sortOrder: p.sortOrder,
    setSortOrder: p.setSortOrder,
    handleSort: p.handleSort,
    albumSortField: p.albumSortField,
    setAlbumSortField: p.setAlbumSortField,
    albumSortOrder: p.albumSortOrder,
    setAlbumSortOrder: p.setAlbumSortOrder,
    albumGridSize: p.albumGridSize,
    setAlbumGridSize: p.setAlbumGridSize,
    albumViewMode: p.albumViewMode,
    setAlbumViewMode: p.setAlbumViewMode,
    albumCoverFilter: p.albumCoverFilter,
    setAlbumCoverFilter: p.setAlbumCoverFilter,
    albumsWithCoverCount: p.albumsWithCoverCount,
    albumsWithoutCoverCount: p.albumsWithoutCoverCount,
    selectedAlbumDetail: p.selectedAlbumDetail,
    handleOpenAlbumDetail: p.handleOpenAlbumDetail,
    handleBackFromAlbumDetail: p.handleBackFromAlbumDetail,
    selectedAlbumForMb: p.selectedAlbumForMb,
    setSelectedAlbumForMb: p.setSelectedAlbumForMb,
    handleOpenMbModal: p.handleOpenMbModal,
    mbSearchTitle: p.mbSearchTitle,
    setMbSearchTitle: p.setMbSearchTitle,
    mbSearchArtist: p.mbSearchArtist,
    setMbSearchArtist: p.setMbSearchArtist,
    mbCandidates: p.mbCandidates,
    isSearchingMb: p.isSearchingMb,
    isFetchingCover: p.isFetchingCover,
    handleSearchMusicBrainz: p.handleSearchMusicBrainz,
    handleSelectCandidateAndFetchCover: p.handleSelectCandidateAndFetchCover,
    handleOpenCoverPicker: p.handleOpenCoverPicker,
    handlePlayLibraryTrack: p.handlePlayLibraryTrack,
    handleAddTrackToQueue: p.handleAddTrackToQueue,
    handleAddTrackNextToQueue: p.handleAddTrackNextToQueue,
    handleAddUrisToQueue: p.handleAddUrisToQueue,
    handlePlayAlbum: p.handlePlayAlbum,
    handleAddAlbumToQueue: p.handleAddAlbumToQueue,
    handleToggleFavorite: p.handleToggleFavorite,
    handleSetTrackRating: p.handleSetTrackRating,
    handleScanTrackReplayGain: p.handleScanTrackReplayGain,
    handleOpenContainingFolder: p.handleOpenContainingFolder,
    handleShuffleAll: p.handleShuffleAll,
    setTagEditorTrack: p.setTagEditorTrack,
    setStatsModalTrack: p.setStatsModalTrack,
    setTrackToAddToPlaylist: p.setTrackToAddToPlaylist,
    setShowPlaylistModal: p.setShowPlaylistModal,
    setCreateStemProjectTrack: p.setCreateStemProjectTrack,
    setIsCreateStemProjectOpen: p.setIsCreateStemProjectOpen,
    setIsCueModalOpen: p.setIsCueModalOpen,
    setIsDuplicateFinderOpen: p.setIsDuplicateFinderOpen,
    setIsFileRenamerOpen: p.setIsFileRenamerOpen,
    onOpenDownloads: handleOpenDownloads,
    setShowDownloadHub: p.setShowDownloadHub,
    isScanFolderOpen: p.isScanFolderOpen,
    setIsScanFolderOpen: p.setIsScanFolderOpen,
    scanFolder: p.scanFolder,
    setScanFolder: p.setScanFolder,
    handlePickFolder: p.handlePickFolder,
    handlePickFiles: p.handlePickFiles,
    handleScanLibrary: p.handleScanLibrary,
    isScanning: p.isScanning,
    scanResult: p.scanResult,
    refreshQueue: p.refreshQueue,
    loadLibrary: p.loadLibrary,
    handleTriggerBackgroundCoverFetch: p.handleTriggerBackgroundCoverFetch,
    coverSyncProgress: p.coverSyncProgress,
    libraryRefresh: p.libraryRefresh,
    libraryRefreshSummary: p.libraryRefreshSummary,
    startLibraryRefresh: p.startLibraryRefresh,
    cancelLibraryJob: p.cancelLibraryJob,
    dismissLibraryRefreshSummary: p.dismissLibraryRefreshSummary,
    librarySummary: p.librarySummary,
    trackPage: p.trackPage,
    trackPageNumber: p.trackPageNumber,
    setTrackPageNumber: p.setTrackPageNumber,
    trackPageSize: p.trackPageSize,
    setTrackPageSize: p.setTrackPageSize,
    ensureFullTracksLoaded: p.ensureFullTracksLoaded,
    buildCurrentTrackQuery: p.buildCurrentTrackQuery,
    albumById: p.albumById,
    showMessage: p.showMessage,
    formatTime: p.formatTime,
  });

  const dspProps = useShallowMemo<DspStudioViewProps>({
    uiScale: p.uiScale,
    loc: p.loc,
    language: p.language,
    currentLang: p.language,
    status: p.status,
    activeTrackKeyBpm: p.activeTrackKeyBpm,
    dspAutoStartup: p.dspAutoStartup,
    dspDefaultEngine: p.dspDefaultEngine,
    dspBlockSize: p.dspBlockSize,
    dspCombination: p.dspCombination,
    bassBoost: p.bassBoost,
    lastBassBoostRef: p.lastBassBoostRef,
    stereoWidenerActive: p.stereoWidenerActive,
    stereoWidenerAmount: p.stereoWidenerAmount,
    limiterEnabled: p.limiterEnabled,
    crossfeedEnabled: p.crossfeedEnabled,
    crossfeedPreset: p.crossfeedPreset,
    crossfeedFcut: p.crossfeedFcut,
    crossfeedFeed: p.crossfeedFeed,
    reverbEnabled: p.reverbEnabled,
    reverbRoomSize: p.reverbRoomSize,
    reverbDamping: p.reverbDamping,
    reverbWidth: p.reverbWidth,
    reverbLevel: p.reverbLevel,
    presets: p.presets,
    eqAutoStartup: p.eqAutoStartup,
    selectedEqPreset: p.selectedEqPreset,
    eqPresets: p.eqPresets,
    newPresetName: p.newPresetName,
    setNewPresetName: p.setNewPresetName,
    handleToggleDspAutoStartup: p.handleToggleDspAutoStartup,
    handleSaveDspStartupDefault: p.handleSaveDspStartupDefault,
    handleResetDsp: p.handleResetDsp,
    handleEngineChange: p.handleEngineChange,
    handleSetDspBlockSize: p.handleSetDspBlockSize,
    handlePitchChange: p.handlePitchChange,
    handleTempoChange: p.handleTempoChange,
    handleRateChange: p.handleRateChange,
    handleBassBoostChange: p.handleBassBoostChange,
    handleToggleStereoWidener: p.handleToggleStereoWidener,
    handleStereoWidenerAmountChange: p.handleStereoWidenerAmountChange,
    handleToggleLimiter: p.handleToggleLimiter,
    handleSetCrossfeed: p.handleSetCrossfeed,
    handleUpdateReverb: p.handleUpdateReverb,
    handleLoadPreset: p.handleLoadPreset,
    handleSavePreset: p.handleSavePreset,
    handleApplySignatureProfile: p.handleApplySignatureProfile,
    handleToggleEqAutoStartup: p.handleToggleEqAutoStartup,
    handleApplyEqPreset: p.handleApplyEqPreset,
    handleResetEq: p.handleResetEq,
    handleEqToggle: p.handleEqToggle,
    handleEqBandChange: p.handleEqBandChange,
    preampDb: p.preampDb,
    preampAuto: p.preampAuto,
    autoPreampValue: p.autoPreampValue,
    handlePreampChange: p.handlePreampChange,
    handleTogglePreampAuto: p.handleTogglePreampAuto,
    handleResetClipIndicator: p.handleResetClipIndicator,
    setIsParametricEqOpen: p.setIsParametricEqOpen,
    setIsAutoEqOpen: p.setIsAutoEqOpen,
    setIsDynamicsStudioOpen: p.setIsDynamicsStudioOpen,
    showMessage: p.showMessage,
  });

  const playlistsProps = useShallowMemo<PlaylistsViewProps>({
    layoutMaxWidth: p.layoutMaxWidth,
    loc: p.loc,
    playlists: p.playlists,
    tracks: p.tracks,
    albums: p.albums,
    activeTrackId: p.activeTrackId,
    currentPlayingTrack: p.currentPlayingTrack,
    nowPlayingPlaylist,
    selectedPlaylist: p.selectedPlaylist,
    playlistTracks: p.playlistTracks,
    isLoadingTracks: p.isPlaylistTracksLoading,
    onCreatePlaylist: p.handleCreatePlaylist,
    onUpdatePlaylistDetails: p.handleUpdatePlaylistDetails,
    onTogglePinPlaylist: p.handleTogglePinPlaylist,
    onDuplicatePlaylist: p.handleDuplicatePlaylist,
    onPickPlaylistCover: p.handlePickPlaylistCover,
    onClearPlaylistCover: p.handleClearPlaylistCover,
    onImportPlaylistM3u8: p.handleImportPlaylistM3u8,
    onExportPlaylistM3u8: p.handleExportPlaylistM3u8,
    onDeletePlaylist: p.handleDeletePlaylist,
    onOpenPlaylist: p.handleOpenPlaylist,
    onPlayPlaylist: handlePlayPlaylist,
    onShufflePlaylist: handleShufflePlaylist,
    onAddPlaylistToQueue: handleAddPlaylistToQueue,
    onPlayLibraryTrack: p.handlePlayLibraryTrack,
    onShuffleAll: p.handleShuffleAll,
    refreshQueue: p.refreshQueue,
    showMessage: p.showMessage,
    formatTime: p.formatTime,
    onAddTrackToQueue: p.handleAddTrackToQueue,
    onAddTrackNextToQueue: p.handleAddTrackNextToQueue,
    onAddUrisToQueue: p.handleAddUrisToQueue,
    onToggleFavorite: p.handleToggleFavorite,
    onSetTrackRating: p.handleSetTrackRating,
    onShowTrackStats: handleStatsOpenModal,
    onCreatePlaylistWithTracks: p.handleCreatePlaylistWithTracks,
    smartPlaylists: p.smartPlaylists,
    onAddTracksToPlaylist: p.handleAddTracksToPlaylist,
    onRemoveTrackFromPlaylist: p.handleRemoveTrackFromPlaylist,
    onRemoveTracksFromPlaylist: p.handleRemoveTracksFromPlaylist,
    onMovePlaylistTracks: p.handleMovePlaylistTracks,
    onReplacePlaylistTracks: p.handleReplacePlaylistTracks,
    onOpenAlbum: handleOpenAlbumInLibrary,
    onEditTags: p.setTagEditorTrack,
    onCreateStemProject: handleCreateStemProjectForTrack,
    onOpenContainingFolder: p.handleOpenContainingFolder,
  });

  const searchProps = useShallowMemo<SearchViewProps>({
    loc: p.loc,
    currentPlayingUri: p.status?.current_track?.uri ?? null,
    refreshQueue: p.refreshQueue,
    refreshStatus: p.refreshStatus,
    showMessage: p.showMessage,
    onOpenProvidersSettings: params.modals ? handleOpenProvidersSettings : undefined,
    searchManager: params.searchManager,
  });

  const stemProjectsProps = useShallowMemo<StemProjectsRouterProps>({
    currentLang: p.language,
    onOpenProject: handleOpenStemProject,
    onOpenCreateProject: handleOpenCreateStemProject,
  });

  const radioProps = useShallowMemo<RadioRouterProps>({
    currentLang: p.language,
    currentStation: p.currentRadioStation,
    isPlaying: p.status?.state === 'Playing',
    liveStreamTitle: p.status?.live_stream_title,
    liveStreamCoverUrl: p.status?.live_stream_cover_url,
    customStations: p.customRadioStations,
    onPlayStation: p.handlePlayRadioStation,
    onStop: p.handleStop,
    onOpenAddModal: handleOpenAddRadioStation,
    onDeleteCustomStation: p.handleDeleteCustomStation,
  });

  const statsProps = useShallowMemo<StatsDashboardViewProps>({
    tracks: p.tracks || [],
    albums: p.albums || [],
    currentLang: p.language,
    onPlayTrack: handleStatsPlayTrack,
    onOpenStatsModal: handleStatsOpenModal,
    onOpenRecapModal: handleStatsOpenRecap,
  });

  const handleOpenDownloadsWindow = useStableCallback(() => {
    void invoke('open_downloads_window');
  });
  const downloadsProps = useShallowMemo<DownloadsViewProps>({
    loc: p.loc,
    downloads: params.downloadsManager as NonNullable<typeof params.downloadsManager>,
    onOpenWindow: handleOpenDownloadsWindow,
  });

  return useShallowMemo({
    playerProps,
    libraryProps,
    dspProps,
    playlistsProps,
    searchProps,
    stemProjectsProps,
    radioProps,
    statsProps,
    downloadsProps: params.downloadsManager ? downloadsProps : undefined,
  });
}
