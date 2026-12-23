import React, { useCallback, useMemo } from 'react';
import { WaveformCanvas } from '../../../components/player/WaveformCanvas';
import { waveformMarkers, type WaveformMarker } from '../../../components/player/waveformMarkers';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { fmt } from '../../../utils/fmt';
import { useLivePositionMs } from '../../../state/livePlayback';

export type PlayerProgressSectionProps = Pick<PlayerViewProps, 'loopPointA' | 'loopPointB' | 'setIsLoopEditorOpen' | 'loc' | 'formatTimeMs' | 'showMessage' | 'trackWaveformPeaks' | 'trackWaveformBands' | 'trackWaveformZoom' | 'isWaveformLoading' | 'language' | 'handleSeek' | 'handleSeekPreview' | 'handleSeekCommit' | 'handleSeekCancel' | 'currentBookmark' | 'currentTrackBookmarks'> & {
  status: PlaybackStatus;
  /** Height of the wave in px. */
  height?: number;
};

const NO_PEAKS: number[] = [];

/** The waveform of the playing track: its only seek bar on this screen, with loop points and bookmarks. */
export const PlayerProgressSection: React.FC<PlayerProgressSectionProps> = React.memo(({
  currentBookmark,
  currentTrackBookmarks,
  formatTimeMs,
  handleSeek,
  handleSeekCancel,
  handleSeekCommit,
  handleSeekPreview,
  height = 64,
  isWaveformLoading,
  language,
  loc,
  loopPointA,
  loopPointB,
  setIsLoopEditorOpen,
  showMessage,
  status,
  trackWaveformBands,
  trackWaveformPeaks,
  trackWaveformZoom,
}) => {
  // Live position (livePlayback): only this progress section renders with it, not PlayerView.
  const positionMs = useLivePositionMs(status.position_ms);
  const durationMs = status.duration_ms || 0;

  const markers = useMemo(
    () => waveformMarkers({ loc, loopPointA, loopPointB, currentBookmark, bookmarks: currentTrackBookmarks, canEditLoop: true }),
    [loc, loopPointA, loopPointB, currentBookmark, currentTrackBookmarks],
  );
  const onMarkerJump = useCallback(
    (marker: WaveformMarker) => {
      handleSeek(marker.positionMs);
      if (marker.kind === 'loopA') showMessage(fmt(loc.player.jumpToPointAMsg, formatTimeMs(marker.positionMs)));
      else if (marker.kind === 'loopB') showMessage(fmt(loc.player.jumpToPointBMsg, formatTimeMs(marker.positionMs)));
      else if (marker.kind === 'bookmark') showMessage(`📌 ${marker.label}`);
    },
    [handleSeek, showMessage, loc, formatTimeMs],
  );
  const onMarkerEdit = useCallback(
    (marker: WaveformMarker) => {
      if (marker.kind === 'loopA' || marker.kind === 'loopB') setIsLoopEditorOpen(true);
    },
    [setIsLoopEditorOpen],
  );

  return (
    // The times are on the counter; the style switch sits in the display's footer.
    <WaveformCanvas
      peaks={trackWaveformPeaks ?? NO_PEAKS}
      spectralBands={trackWaveformBands || undefined}
      zoomData={trackWaveformZoom}
      isLoading={isWaveformLoading}
      isPlaying={status.state === 'Playing'}
      progress={durationMs > 0 ? (positionMs / durationMs) * 100 : 0}
      durationMs={durationMs}
      positionMs={positionMs}
      loopPointA={loopPointA}
      loopPointB={loopPointB}
      height={height}
      colorPlayedStart="var(--accent-pink)"
      colorPlayedEnd="var(--accent-purple)"
      showStyleSelector={false}
      currentLang={language}
      onSeek={(pct) => handleSeek(Math.round(pct * durationMs))}
      onSeekPreview={handleSeekPreview && ((pct) => handleSeekPreview(Math.round(pct * durationMs)))}
      onSeekCommit={handleSeekCommit && ((pct) => handleSeekCommit(Math.round(pct * durationMs)))}
      onSeekCancel={handleSeekCancel}
      markers={markers}
      onMarkerJump={onMarkerJump}
      onMarkerEdit={onMarkerEdit}
      title={`${loc.waveform.title} (${loc.waveform.hint})`}
    />
  );
});

PlayerProgressSection.displayName = 'PlayerProgressSection';
