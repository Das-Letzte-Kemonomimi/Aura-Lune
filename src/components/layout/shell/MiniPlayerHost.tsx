import {
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
} from '../../../contexts/appContexts';
import { getTranslations } from '../../../i18n';
import { dspChangeText } from '../../../views/player/sections/playerDisplayModel';
import { MiniPlayerWidget } from '../../player/MiniPlayerWidget';

/** The floating mini player, which replaces the whole window. */
export function MiniPlayerHost() {
  const { language } = usePreferencesState();
  const { formatVolumeValue } = usePreferencesActions();
  const playback = usePlaybackState();
  const playbackActions = usePlaybackActions();
  const { toggleMiniPlayer } = useShellActions();
  const { status } = playback;

  return (
    <MiniPlayerWidget
      loc={getTranslations(language)}
      language={language}
      title={playback.effectiveDisplayTitle}
      artist={playback.effectiveDisplayArtist}
      album={playback.currentAlbum?.title || status.current_track?.album}
      coverUrl={playback.currentCover}
      isCoverLoading={playback.isCoverLoading}
      status={status}
      dspChange={dspChangeText(playback.dspCombination)}
      waveformPeaks={playback.trackWaveformPeaks}
      waveformBands={playback.trackWaveformBands}
      isWaveformLoading={playback.isWaveformLoading}
      onPlayPause={playbackActions.handlePlayPause}
      onPrev={playbackActions.handlePrevious}
      onNext={playbackActions.handleNext}
      onSeek={playbackActions.handleSeek}
      onSeekPreview={playbackActions.handleSeekPreview}
      onSeekCommit={playbackActions.handleSeekCommit}
      onSeekCancel={playbackActions.handleSeekCancel}
      onVolumeChange={playbackActions.handleVolumeChange}
      onToggleMute={playbackActions.handleToggleMute}
      formatVolumeValue={formatVolumeValue}
      onRestore={toggleMiniPlayer}
    />
  );
}
