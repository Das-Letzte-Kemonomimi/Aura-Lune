import React, { useRef } from 'react';
import { WaveformStyleSwitch } from '../../../components/player/WaveformStyleSwitch';
import { useTrimToFit } from '../../../hooks/useTrimToFit';
import { PlayerCounter, type PlayerCounterProps } from './PlayerCounter';
import { PlayerLamps, type PlayerLampsProps } from './PlayerLamps';
import { PlayerProgressSection, type PlayerProgressSectionProps } from './PlayerProgressSection';
import { PlayerTrackHeader, type PlayerTrackHeaderProps } from './PlayerTrackHeader';
import { DISPLAY_FOOTER_STEPS } from './playerDisplayModel';
import { PlayerVisualizer, type PlayerVisualizerProps } from './PlayerVisualizer';

export type PlayerDisplayProps = PlayerTrackHeaderProps &
  PlayerProgressSectionProps &
  PlayerLampsProps &
  Omit<PlayerVisualizerProps, 'isPlaying'> &
  Pick<PlayerCounterProps, 'formatTime'>;

/** The display glass: song, counter, visualizer, waveform (the seek bar) and the lamps. */
export const PlayerDisplay: React.FC<PlayerDisplayProps> = React.memo(({
  activeTrackKeyBpm,
  cleanLiveTitle,
  currentAlbum,
  currentTrackArtists,
  currentBookmark,
  currentPlayingTrack,
  currentTrackBookmarks,
  dspCombination,
  effectiveDisplayArtist,
  effectiveDisplayTitle,
  formatTime,
  formatTimeMs,
  handleCancelSleepTimer,
  handleOpenAlbumInLibrary,
  handleOpenArtistInLibrary,
  handleSeek,
  handleSeekCancel,
  handleSeekCommit,
  handleSeekPreview,
  handleToggleStopAfterCurrent,
  isLarge,
  isWaveformLoading,
  language,
  loc,
  loopPointA,
  loopPointB,
  nowPlayingPlaylist,
  onToggleLarge,
  setIsAudioPathModalOpen,
  setIsLoopEditorOpen,
  showMessage,
  sleepTimerRemainingSec,
  sleepTimerTargetMode,
  status,
  trackWaveformBands,
  trackWaveformPeaks,
  trackWaveformZoom,
}) => {
  const footRef = useRef<HTMLDivElement>(null);
  useTrimToFit(footRef, footRef, DISPLAY_FOOTER_STEPS);

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-black bg-glass px-3.5 pt-3 pb-2.5 inset-shadow-well">
      <div className="flex items-start gap-4">
        <PlayerTrackHeader
          loc={loc}
          status={status}
          currentAlbum={currentAlbum}
          currentTrackArtists={currentTrackArtists}
          cleanLiveTitle={cleanLiveTitle}
          nowPlayingPlaylist={nowPlayingPlaylist}
          effectiveDisplayTitle={effectiveDisplayTitle}
          effectiveDisplayArtist={effectiveDisplayArtist}
          handleOpenAlbumInLibrary={handleOpenAlbumInLibrary}
          handleOpenArtistInLibrary={handleOpenArtistInLibrary}
        />
        <PlayerCounter
          loc={loc}
          formatTime={formatTime}
          fallbackPositionMs={status.position_ms}
          durationMs={status.duration_ms}
        />
      </div>
      <PlayerVisualizer
        loc={loc}
        language={language}
        isPlaying={status.state === 'Playing'}
        isLarge={isLarge}
        onToggleLarge={onToggleLarge}
      />
      <PlayerProgressSection
        loc={loc}
        language={language}
        status={status}
        formatTimeMs={formatTimeMs}
        loopPointA={loopPointA}
        loopPointB={loopPointB}
        setIsLoopEditorOpen={setIsLoopEditorOpen}
        showMessage={showMessage}
        trackWaveformPeaks={trackWaveformPeaks}
        trackWaveformBands={trackWaveformBands}
        trackWaveformZoom={trackWaveformZoom}
        isWaveformLoading={isWaveformLoading}
        handleSeek={handleSeek}
        handleSeekPreview={handleSeekPreview}
        handleSeekCommit={handleSeekCommit}
        handleSeekCancel={handleSeekCancel}
        currentBookmark={currentBookmark}
        currentTrackBookmarks={currentTrackBookmarks}
      />
      <div ref={footRef} className="group/foot flex min-w-0 items-center justify-between gap-3">
        <PlayerLamps
          loc={loc}
          status={status}
          currentPlayingTrack={currentPlayingTrack}
          activeTrackKeyBpm={activeTrackKeyBpm}
          dspCombination={dspCombination}
          loopPointA={loopPointA}
          loopPointB={loopPointB}
          formatTimeMs={formatTimeMs}
          setIsAudioPathModalOpen={setIsAudioPathModalOpen}
          setIsLoopEditorOpen={setIsLoopEditorOpen}
          handleToggleStopAfterCurrent={handleToggleStopAfterCurrent}
          handleCancelSleepTimer={handleCancelSleepTimer}
          sleepTimerRemainingSec={sleepTimerRemainingSec}
          sleepTimerTargetMode={sleepTimerTargetMode}
        />
        <WaveformStyleSwitch loc={loc} unselectedNameClassName="group-data-[trim~=styles]/foot:hidden" />
      </div>
    </div>
  );
});

PlayerDisplay.displayName = 'PlayerDisplay';
