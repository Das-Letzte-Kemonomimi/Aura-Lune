import React, { useCallback, useMemo } from 'react';
import { WaveformCanvas } from '../../../components/player/WaveformCanvas';
import { waveformMarkers, type WaveformMarker } from '../../../components/player/waveformMarkers';
import type { PlayerViewProps } from '../PlayerView';
import { fmt } from '../../../utils/fmt';
import { formatTimeMs } from '../../../utils/timeFormat';

export type PlayerProgressSectionProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'status'
  | 'loopPointA'
  | 'loopPointB'
  | 'setIsLoopEditorOpen'
  | 'showMessage'
  | 'trackWaveformPeaks'
  | 'trackWaveformBands'
  | 'trackWaveformZoom'
  | 'isWaveformLoading'
  | 'handleSeek'
  | 'handleSeekPreview'
  | 'handleSeekCommit'
  | 'handleSeekCancel'
  | 'currentBookmark'
  | 'currentTrackBookmarks'
> & {
  /** Height of the wave in px. */
  height?: number;
};

/** The waveform of the playing track: its only seek bar on this screen, with loop points and bookmarks. */
export const PlayerProgressSection: React.FC<PlayerProgressSectionProps> = React.memo(({
  currentBookmark,
  currentTrackBookmarks,
  handleSeek,
  handleSeekCancel,
  handleSeekCommit,
  handleSeekPreview,
  height = 64,
  isWaveformLoading,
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
    [handleSeek, showMessage, loc],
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
      loc={loc}
      peaks={trackWaveformPeaks}
      spectralBands={trackWaveformBands}
      zoomData={trackWaveformZoom}
      isLoading={isWaveformLoading}
      isPlaying={status.state === 'Playing'}
      durationMs={status.duration_ms || 0}
      positionMs={status.position_ms}
      loopPointA={loopPointA}
      loopPointB={loopPointB}
      height={height}
      onSeekPreview={handleSeekPreview}
      onSeekCommit={handleSeekCommit}
      onSeekCancel={handleSeekCancel}
      markers={markers}
      onMarkerJump={onMarkerJump}
      onMarkerEdit={onMarkerEdit}
      title={`${loc.waveform.title} (${loc.waveform.hint})`}
    />
  );
});
