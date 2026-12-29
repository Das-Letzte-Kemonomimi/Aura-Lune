import {
  useDspActions,
  useDspState,
  useLibraryActions,
  useLibraryState,
  useModalActions,
  useModalState,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
  useShellState,
} from '../../../contexts/appContexts';
import { useLibraryNavigation } from '../../../contexts/useLibraryNavigation';
import { SAMPLE_TRACK_ID } from '../../../hooks/useLibraryData';
import { useStableCallback } from '../../../hooks/useStableCallback';
import { useTrackArtists } from '../../../hooks/useTrackArtists';
import { useSnapshot } from '../../../state/snapshotStore';
import { sleepCountdownStore } from '../../../state/volatileStores';
import { playlistOriginOf } from '../../../utils/playlistOrigins';
import { formatTime, formatTimeMs } from '../../../utils/timeFormat';
import { PlayerView } from '../../../views/player/PlayerView';
import { PlayerWelcomePanel } from '../../../views/player/sections/PlayerWelcomePanel';

/** Now Playing with its values from the app contexts. */
export function PlayerViewHost() {
  const prefs = usePreferencesState();
  const prefsActions = usePreferencesActions();
  const shell = useShellState();
  const shellActions = useShellActions();
  const modals = useModalState();
  const modalActions = useModalActions();
  const dsp = useDspState();
  const dspActions = useDspActions();
  const playback = usePlaybackState();
  const playbackActions = usePlaybackActions();
  const library = useLibraryState();
  const libraryActions = useLibraryActions();
  const sleepTimerRemainingSec = useSnapshot(sleepCountdownStore);
  const { openAlbum, openArtistByName } = useLibraryNavigation();

  const { current_track: playingItem } = playback.status;
  const { currentPlayingTrack } = playback;
  const currentTrackArtists = useTrackArtists(currentPlayingTrack?.id);
  // The playlist the playing queue item was queued from, if any.
  const nowPlayingPlaylist = playlistOriginOf(library.queueOrigins, playingItem?.id);
  const handleRemoveNowPlayingFromPlaylist = useStableCallback(() => {
    if (!nowPlayingPlaylist) return;
    const { playlistId, playlistIndex, trackId } = nowPlayingPlaylist;
    void libraryActions.handleRemoveTrackFromPlaylist(playlistId, playlistIndex, trackId);
  });
  // Only a song that is in the library can go into a playlist (not radio or a stream).
  const canAddNowPlayingToPlaylist = Boolean(currentPlayingTrack && currentPlayingTrack.id === playingItem?.track_id);
  const handleAddNowPlayingToPlaylist = useStableCallback(() => {
    if (currentPlayingTrack && canAddNowPlayingToPlaylist) modalActions.openAddToPlaylist(currentPlayingTrack);
  });
  const handleOpenCreateStemProject = useStableCallback(() => modalActions.openCreateStemProject(currentPlayingTrack));

  // An empty library comes with a sample song, which does not count as music of the listener's own.
  const hasNoMusic =
    shell.bootState?.isReady &&
    library.librarySummary?.total_tracks === 0 &&
    (!playingItem || playingItem.id === SAMPLE_TRACK_ID);

  return (
    <PlayerView
      welcomePanel={
        hasNoMusic && (
          <PlayerWelcomePanel
            loc={prefs.loc}
            scan={library.libraryRefresh}
            onAddFolder={() => void libraryActions.handlePickFolder()}
            onAddFiles={() => void libraryActions.handlePickFiles()}
            onRunSetup={() => modalActions.setIsOnboardingOpen(true)}
          />
        )
      }
      layoutMaxWidth={prefs.layoutMaxWidth}
      language={prefs.language}
      loc={prefs.loc}
      status={playback.status}
      activeTrackId={playback.activeTrackId}
      currentPlayingTrack={playback.currentPlayingTrack}
      albums={library.albums}
      currentAlbum={playback.currentAlbum}
      currentTrackArtists={currentTrackArtists}
      currentCover={playback.currentCover}
      isCoverLoading={playback.isCoverLoading}
      cleanLiveTitle={playback.cleanLiveTitle}
      nowPlayingPlaylist={nowPlayingPlaylist}
      handleRemoveNowPlayingFromPlaylist={handleRemoveNowPlayingFromPlaylist}
      canAddNowPlayingToPlaylist={canAddNowPlayingToPlaylist}
      handleAddNowPlayingToPlaylist={handleAddNowPlayingToPlaylist}
      effectiveDisplayTitle={playback.effectiveDisplayTitle}
      effectiveDisplayArtist={playback.effectiveDisplayArtist}
      filePath={playback.filePath}
      setFilePath={playbackActions.setFilePath}
      volumeUnit={prefs.volumeUnit}
      formatVolumeValue={prefsActions.formatVolumeValue}
      handleToggleVolumeUnit={prefsActions.handleToggleVolumeUnit}
      seekFadeEnabled={dsp.seekFadeEnabled}
      handleToggleSeekFade={dspActions.handleToggleSeekFade}
      infinityQueue={dsp.autoplayEnabled}
      handleToggleInfinityQueue={dspActions.handleToggleAutoplay}
      setIsAudioPathModalOpen={modalActions.setIsAudioPathModalOpen}
      setIsLoFiModalOpen={modalActions.setIsLoFiModalOpen}
      setIsLoopEditorOpen={modalActions.setIsLoopEditorOpen}
      setIsPracticeModeOpen={modalActions.setIsPracticeModeOpen}
      practiceSession={playback.practice.session}
      setIsBookmarksModalOpen={modalActions.setIsBookmarksModalOpen}
      setIsSaveQueueModalOpen={modalActions.setIsSaveQueueModalOpen}
      setStatsModalTrack={modalActions.setStatsModalTrack}
      setActiveTab={shellActions.setActiveTab}
      playerTab={shell.playerTab}
      setPlayerTab={shellActions.setPlayerTab}
      showDesktopLyrics={modals.showDesktopLyrics}
      onToggleDesktopLyrics={modalActions.toggleDesktopLyrics}
      setIsKeyBpmModalOpen={modalActions.setIsKeyBpmModalOpen}
      setIsAnalysisModalOpen={modalActions.setIsAnalysisModalOpen}
      setIsHarmonicSuggesterOpen={modalActions.setIsHarmonicSuggesterOpen}
      setIsExportOpen={modalActions.setIsExportOpen}
      ambienceMode={prefs.ambienceMode}
      onSelectAmbience={prefsActions.selectAmbienceMode}
      isSoundscapeOpen={modals.isSoundscapeOpen}
      setIsSoundscapeOpen={modalActions.setIsSoundscapeOpen}
      setIsSleepTimerOpen={modalActions.setIsSleepTimerOpen}
      sleepTimerRemainingSec={sleepTimerRemainingSec}
      sleepTimerTargetMode={playback.sleepTimerTargetMode}
      sleepTimerFadeOut={playback.sleepTimerFadeOut}
      handleSetSleepTimer={playbackActions.handleSetSleepTimer}
      handleCancelSleepTimer={playbackActions.handleCancelSleepTimer}
      revealPlayerPanel={shell.revealPlayerPanel}
      onPlayerPanelRevealed={shellActions.onPlayerPanelRevealed}
      onTransportVisibilityChange={shellActions.setIsTransportVisible}
      setIsBigScreen={shellActions.setIsBigScreen}
      toggleMiniPlayer={shellActions.toggleMiniPlayer}
      handleOpenCreateStemProject={handleOpenCreateStemProject}
      themeBgImage={prefs.themeBgImage}
      themeOverlay={prefs.themeOverlay}
      themeBlur={prefs.themeBlur}
      handleThemeOverlayChange={prefsActions.handleThemeOverlayChange}
      handleThemeBlurChange={prefsActions.handleThemeBlurChange}
      handlePickWallpaperFromDisk={prefsActions.handlePickWallpaperFromDisk}
      handleRemoveBgImage={prefsActions.handleRemoveBgImage}
      handleEqToggle={dspActions.handleEqToggle}
      handleEqBandChange={dspActions.handleEqBandChange}
      preampDb={dsp.preampDb}
      preampAuto={dsp.preampAuto}
      autoPreampValue={dsp.autoPreampValue}
      handlePreampChange={dspActions.handlePreampChange}
      handleTogglePreampAuto={dspActions.handleTogglePreampAuto}
      activeTrackKeyBpm={playback.activeTrackKeyBpm}
      nowPlayingVisualMode={prefs.nowPlayingVisualMode}
      handleSelectNowPlayingVisualMode={prefsActions.handleSelectNowPlayingVisualMode}
      vinylRpm={prefs.vinylRpm}
      handleSelectVinylRpm={prefsActions.handleSelectVinylRpm}
      tapeSpeed={prefs.tapeSpeed}
      handleSelectTapeSpeed={prefsActions.handleSelectTapeSpeed}
      tapeType={prefs.tapeType}
      handleSelectTapeType={prefsActions.handleSelectTapeType}
      activeDspVibe={dsp.activeDspVibe}
      handleApplyDspVibe={dspActions.handleApplyDspVibe}
      dspBadgeTitle={playback.dspBadgeTitle}
      dspCombination={playback.dspCombination}
      trackWaveformPeaks={playback.trackWaveformPeaks}
      trackWaveformBands={playback.trackWaveformBands}
      trackWaveformZoom={playback.trackWaveformZoom}
      isWaveformLoading={playback.isWaveformLoading}
      loopPointA={playback.loopPointA}
      setLoopPointA={playbackActions.setLoopPointA}
      loopPointB={playback.loopPointB}
      setLoopPointB={playbackActions.setLoopPointB}
      currentBookmark={playback.currentBookmark}
      currentTrackBookmarks={playback.currentTrackBookmarks}
      handleSaveBookmark={libraryActions.handleSaveBookmark}
      handleDeleteBookmark={libraryActions.handleDeleteBookmark}
      queue={playback.queue}
      isQuickLoadOpen={modals.isQuickLoadOpen}
      setIsQuickLoadOpen={modalActions.setIsQuickLoadOpen}
      handleMoveQueueItem={playbackActions.moveQueueItem}
      handleMoveQueueItems={playbackActions.moveQueueItems}
      handleMoveShuffleItems={playbackActions.moveShuffleItems}
      handleCleanupQueue={playbackActions.cleanupQueue}
      handlePlayQueueIndex={playbackActions.playQueueIndex}
      handleRemoveFromQueue={playbackActions.removeFromQueue}
      handleRemoveQueueItems={playbackActions.removeQueueItems}
      handleClearQueue={playbackActions.clearQueue}
      setTrackToAddToPlaylist={modalActions.setTrackToAddToPlaylist}
      setShowPlaylistModal={modalActions.setShowPlaylistModal}
      handleSeek={playbackActions.handleSeek}
      handleSeekPreview={playbackActions.handleSeekPreview}
      handleSeekCommit={playbackActions.handleSeekCommit}
      handleSeekCancel={playbackActions.handleSeekCancel}
      handlePlayPause={playbackActions.handlePlayPause}
      handlePrevious={playbackActions.handlePrevious}
      handleNext={playbackActions.handleNext}
      handleToggleShuffle={playbackActions.handleToggleShuffle}
      handleCycleLoopMode={playbackActions.handleCycleLoopMode}
      handleToggleStopAfterCurrent={playbackActions.handleToggleStopAfterCurrent}
      handleToggleMute={playbackActions.handleToggleMute}
      handleVolumeChange={playbackActions.handleVolumeChange}
      handlePitchChange={dspActions.handlePitchChange}
      handleTempoChange={dspActions.handleTempoChange}
      handleEngineChange={dspActions.handleEngineChange}
      handleToggleFavorite={libraryActions.handleToggleFavorite}
      handleOpenContainingFolder={libraryActions.handleOpenContainingFolder}
      handleOpenCoverPicker={modalActions.handleOpenCoverPicker}
      handleUploadCustomCoverDirect={libraryActions.handleUploadCustomCoverDirect}
      handleOpenAlbumInLibrary={openAlbum}
      handleOpenArtistInLibrary={currentPlayingTrack ? openArtistByName : undefined}
      handleRestoreOriginalTrack={dspActions.handleRestoreOriginalTrack}
      handleLoadFile={libraryActions.handleLoadFile}
      handlePickFiles={libraryActions.handlePickFiles}
      formatTime={formatTime}
      formatTimeMs={formatTimeMs}
      showMessage={prefsActions.showMessage}
    />
  );
}
