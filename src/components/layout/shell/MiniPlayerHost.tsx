import {
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
} from '../../../contexts/appContexts';
import { currentPositionMs } from '../../../state/livePlayback';
import { MiniPlayerWidget } from '../../player/MiniPlayerWidget';

/** The floating mini player, which replaces the whole window. */
export function MiniPlayerHost() {
  const { language, volumeUnit } = usePreferencesState();
  const { handleToggleVolumeUnit } = usePreferencesActions();
  const { status, effectiveDisplayTitle, effectiveDisplayArtist, currentCover, isCoverLoading } = usePlaybackState();
  const playbackActions = usePlaybackActions();
  const { toggleMiniPlayer } = useShellActions();

  return (
    <MiniPlayerWidget
      title={effectiveDisplayTitle}
      artist={effectiveDisplayArtist}
      coverUrl={currentCover}
      isCoverLoading={isCoverLoading}
      isPlaying={status.state === 'Playing'}
      positionMs={currentPositionMs(status.position_ms)}
      durationMs={status.duration_ms}
      volume={status.volume}
      pitchSemitones={status.pitch_semitones}
      tempoRatio={status.tempo_ratio}
      currentLang={language}
      volumeUnit={volumeUnit}
      onPlayPause={playbackActions.handlePlayPause}
      onPrev={playbackActions.handlePrevious}
      onNext={playbackActions.handleNext}
      onSeek={playbackActions.handleSeek}
      onVolumeChange={playbackActions.handleVolumeChange}
      onToggleMute={playbackActions.handleToggleMute}
      onToggleVolumeUnit={handleToggleVolumeUnit}
      onRestore={toggleMiniPlayer}
    />
  );
}
