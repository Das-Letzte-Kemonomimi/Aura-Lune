import {
  useLibraryActions,
  useModalState,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
  useShellState,
} from '../../../contexts/appContexts';
import { useLibraryNavigation } from '../../../contexts/useLibraryNavigation';
import { usePlayerBarLayoutAttribute } from '../../../hooks/usePlayerBarLayout';
import { useStableCallback } from '../../../hooks/useStableCallback';
import { isStreamUri } from '../../../utils/radioStation';
import { formatTime } from '../../../utils/timeFormat';
import { BottomPlaybackDock } from '../BottomPlaybackDock';
import { useIsDockVisible } from '../useIsDockVisible';

/** The player bar at the bottom. */
export function PlaybackDockHost() {
  const { loc } = usePreferencesState();
  const { formatVolumeValue } = usePreferencesActions();
  const { activeTab, playerTab } = useShellState();
  const shellActions = useShellActions();
  const playback = usePlaybackState();
  const playbackActions = usePlaybackActions();
  const { isQueueOpen } = useModalState();
  const { handleToggleFavorite } = useLibraryActions();
  const { openAlbum, openArtist } = useLibraryNavigation();
  const layout = usePlayerBarLayoutAttribute();
  const isVisible = useIsDockVisible();

  const { status, currentAlbum } = playback;
  const isStream = isStreamUri(status.current_track?.uri ?? playback.filePath);
  // A stream is not a library track, even if the last played track is still known.
  const libraryTrack = isStream ? null : playback.currentPlayingTrack;
  const openPlayingAlbum = useStableCallback(() => {
    if (currentAlbum) openAlbum(currentAlbum);
  });
  const openPlayingArtist = useStableCallback(() => {
    if (libraryTrack) void openArtist(libraryTrack);
  });
  const openBigScreen = useStableCallback(() => shellActions.setIsBigScreen(true));

  if (!isVisible) return null;
  return (
    <BottomPlaybackDock
      activeTab={activeTab}
      loc={loc}
      status={status}
      libraryTrack={libraryTrack}
      isStream={isStream}
      effectiveDisplayTitle={playback.effectiveDisplayTitle}
      effectiveDisplayArtist={playback.effectiveDisplayArtist}
      currentCover={playback.currentCover}
      isCoverLoading={playback.isCoverLoading}
      queue={playback.queue}
      formatTime={formatTime}
      onOpenPlayer={shellActions.openPlayer}
      onToggleShuffle={playbackActions.handleToggleShuffle}
      onPrevious={playbackActions.handlePrevious}
      onPlayPause={playbackActions.handlePlayPause}
      onNext={playbackActions.handleNext}
      onCycleLoopMode={playbackActions.handleCycleLoopMode}
      onSeekPreview={playbackActions.handleSeekPreview}
      onSeekCommit={playbackActions.handleSeekCommit}
      onSeekCancel={playbackActions.handleSeekCancel}
      onToggleMute={playbackActions.handleToggleMute}
      onVolumeChange={playbackActions.handleVolumeChange}
      formatVolumeValue={formatVolumeValue}
      onToggleMiniPlayer={shellActions.toggleMiniPlayer}
      onOpenBigScreen={openBigScreen}
      layout={layout}
      onToggleFavorite={handleToggleFavorite}
      onOpenAlbum={libraryTrack && currentAlbum ? openPlayingAlbum : undefined}
      onOpenArtist={libraryTrack?.artist ? openPlayingArtist : undefined}
      isLyricsOpen={playerTab === 'lyrics' && activeTab === 'player'}
      onOpenLyrics={shellActions.openLyrics}
      isQueueOpen={isQueueOpen}
      onToggleQueue={shellActions.handleShowQueue}
    />
  );
}
