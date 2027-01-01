import {
  useDspActions,
  useDspState,
  useLibraryActions,
  useLibraryState,
  useModalActions,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
} from '../../contexts/appContexts';
import { useLibraryNavigation } from '../../contexts/useLibraryNavigation';
import { useStableCallback } from '../../hooks/useStableCallback';
import { useTrackArtists } from '../../hooks/useTrackArtists';
import { useSnapshot } from '../../state/snapshotStore';
import { sleepCountdownStore } from '../../state/volatileStores';
import type { AlbumRecord } from '../../types/player';
import { playlistOriginOf } from '../../utils/playlistOrigins';
import { BigScreenView } from './BigScreenView';

/** The big screen with its values from the app contexts. */
export function BigScreenHost() {
  const prefs = usePreferencesState();
  const prefsActions = usePreferencesActions();
  const dsp = useDspState();
  const dspActions = useDspActions();
  const playback = usePlaybackState();
  const playbackActions = usePlaybackActions();
  const library = useLibraryState();
  const libraryActions = useLibraryActions();
  const modalActions = useModalActions();
  const { setIsBigScreen } = useShellActions();
  const { openAlbum, openArtistByName } = useLibraryNavigation();
  const sleepTimerRemainingSec = useSnapshot(sleepCountdownStore);
  const { currentPlayingTrack, status } = playback;
  const currentTrackArtists = useTrackArtists(currentPlayingTrack?.id);

  const close = useStableCallback(() => setIsBigScreen(false));
  // The library is behind the big screen, so that closes first.
  const openAlbumInLibrary = useStableCallback((album: AlbumRecord) => {
    close();
    openAlbum(album);
  });
  const openArtistInLibrary = useStableCallback((name: string) => {
    close();
    openArtistByName(name);
  });
  const handleOpenCreateStemProject = useStableCallback(() => modalActions.openCreateStemProject(currentPlayingTrack));

  return (
    <BigScreenView
      loc={prefs.loc}
      language={prefs.language}
      status={status}
      filePath={playback.filePath}
      currentPlayingTrack={currentPlayingTrack}
      currentAlbum={playback.currentAlbum}
      currentTrackArtists={currentTrackArtists}
      albums={library.albums}
      currentCover={playback.currentCover}
      isCoverLoading={playback.isCoverLoading}
      effectiveDisplayTitle={playback.effectiveDisplayTitle}
      effectiveDisplayArtist={playback.effectiveDisplayArtist}
      cleanLiveTitle={playback.cleanLiveTitle}
      nowPlayingPlaylist={playlistOriginOf(library.queueOrigins, status.current_track?.id)}
      trackWaveformPeaks={playback.trackWaveformPeaks}
      trackWaveformBands={playback.trackWaveformBands}
      trackWaveformZoom={playback.trackWaveformZoom}
      isWaveformLoading={playback.isWaveformLoading}
      activeTrackKeyBpm={playback.activeTrackKeyBpm}
      dspCombination={playback.dspCombination}
      dspBadgeTitle={playback.dspBadgeTitle}
      activeDspVibe={dsp.activeDspVibe}
      handleApplyDspVibe={dspActions.handleApplyDspVibe}
      queue={playback.queue}
      infinityQueue={dsp.autoplayEnabled}
      loopPointA={playback.loopPointA}
      loopPointB={playback.loopPointB}
      currentBookmark={playback.currentBookmark}
      currentTrackBookmarks={playback.currentTrackBookmarks}
      sleepTimerRemainingSec={sleepTimerRemainingSec}
      sleepTimerTargetMode={playback.sleepTimerTargetMode}
      handlePlayPause={playbackActions.handlePlayPause}
      handlePrevious={playbackActions.handlePrevious}
      handleNext={playbackActions.handleNext}
      handleSeek={playbackActions.handleSeek}
      handleSeekPreview={playbackActions.handleSeekPreview}
      handleSeekCommit={playbackActions.handleSeekCommit}
      handleSeekCancel={playbackActions.handleSeekCancel}
      handleVolumeChange={playbackActions.handleVolumeChange}
      handleToggleMute={playbackActions.handleToggleMute}
      handleToggleShuffle={playbackActions.handleToggleShuffle}
      handleCycleLoopMode={playbackActions.handleCycleLoopMode}
      handlePlayQueueIndex={playbackActions.playQueueIndex}
      handleToggleStopAfterCurrent={playbackActions.handleToggleStopAfterCurrent}
      handleCancelSleepTimer={playbackActions.handleCancelSleepTimer}
      handleSaveBookmark={libraryActions.handleSaveBookmark}
      handleToggleFavorite={libraryActions.handleToggleFavorite}
      handleOpenAlbumInLibrary={openAlbumInLibrary}
      handleOpenArtistInLibrary={currentPlayingTrack ? openArtistInLibrary : undefined}
      handleOpenCoverPicker={modalActions.handleOpenCoverPicker}
      handleUploadCustomCoverDirect={libraryActions.handleUploadCustomCoverDirect}
      handleOpenCreateStemProject={handleOpenCreateStemProject}
      setIsAudioPathModalOpen={modalActions.setIsAudioPathModalOpen}
      setIsLoFiModalOpen={modalActions.setIsLoFiModalOpen}
      setIsLoopEditorOpen={modalActions.setIsLoopEditorOpen}
      volumeUnit={prefs.volumeUnit}
      formatVolumeValue={prefsActions.formatVolumeValue}
      handleToggleVolumeUnit={prefsActions.handleToggleVolumeUnit}
      nowPlayingVisualMode={prefs.nowPlayingVisualMode}
      handleSelectNowPlayingVisualMode={prefsActions.handleSelectNowPlayingVisualMode}
      vinylRpm={prefs.vinylRpm}
      handleSelectVinylRpm={prefsActions.handleSelectVinylRpm}
      tapeType={prefs.tapeType}
      handleSelectTapeType={prefsActions.handleSelectTapeType}
      tapeSpeed={prefs.tapeSpeed}
      handleSelectTapeSpeed={prefsActions.handleSelectTapeSpeed}
      ambienceMode={prefs.ambienceMode}
      ambienceOpacity={prefs.ambienceOpacity}
      showMessage={prefsActions.showMessage}
      onClose={close}
    />
  );
}
