import React, { useMemo } from 'react';
import { DeckStage } from '../../../components/player/DeckStage';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { arePlayerDeckPropsEqual } from './playerDeckMemo';
import { SegmentedControl } from '../../../components/ui';

export type PlayerDeckProps = Pick<PlayerViewProps, 'nowPlayingVisualMode' | 'handleSelectNowPlayingVisualMode' | 'loc' | 'language' | 'currentCover' | 'isCoverLoading' | 'currentPlayingTrack' | 'tracks' | 'handlePlayPause' | 'vinylRpm' | 'handleSelectVinylRpm' | 'setIsLoFiModalOpen' | 'tapeType' | 'handleSelectTapeType' | 'tapeSpeed' | 'handleSelectTapeSpeed' | 'dspBadgeTitle'> & {
  status: PlaybackStatus;
};

const PlayerDeckBase: React.FC<PlayerDeckProps> = ({
  currentCover,
  currentPlayingTrack,
  dspBadgeTitle,
  handlePlayPause,
  handleSelectNowPlayingVisualMode,
  handleSelectTapeSpeed,
  handleSelectTapeType,
  handleSelectVinylRpm,
  isCoverLoading,
  language,
  loc,
  nowPlayingVisualMode,
  setIsLoFiModalOpen,
  status,
  tapeSpeed,
  tapeType,
  tracks,
  vinylRpm,
}) => {
  // BPM of the current track: looked up in the library only when the track/library changes, not on every tick
  const currentTrackId = status.current_track?.track_id;
  const currentTrackUri = status.current_track?.uri;
  const turntableBpm = useMemo(
    () =>
      currentPlayingTrack?.bpm ||
      tracks.find((t) => (currentTrackId && t.id === currentTrackId) || t.path === currentTrackUri)?.bpm ||
      null,
    [currentPlayingTrack?.bpm, tracks, currentTrackId, currentTrackUri]
  );

  return (
    <div className="flex min-w-0 flex-col gap-2 py-3">
      <SegmentedControl
        label={loc.player.displayModeLabel}
        size="sm"
        fullWidth
        value={nowPlayingVisualMode}
        onChange={handleSelectNowPlayingVisualMode}
        items={[
          { value: 'cover', label: loc.player.displayCover },
          { value: 'turntable', label: loc.player.displayVinyl },
          { value: 'tape', label: loc.player.displayTape },
          { value: 'vumeter', label: 'VU' },
        ]}
      />

      <div className="player-deck-body">
        <DeckStage
          mode={nowPlayingVisualMode}
          loc={loc}
          language={language}
          status={status}
          coverUrl={currentCover}
          isCoverLoading={isCoverLoading}
          trackTitle={status.current_track?.title || currentPlayingTrack?.title}
          artistName={status.current_track?.artist || currentPlayingTrack?.artist}
          bpm={turntableBpm}
          dspTitle={dspBadgeTitle}
          vinylRpm={vinylRpm}
          onVinylRpmChange={handleSelectVinylRpm}
          tapeType={tapeType}
          onTapeTypeChange={handleSelectTapeType}
          tapeSpeed={tapeSpeed}
          onTapeSpeedChange={handleSelectTapeSpeed}
          onTogglePlayPause={handlePlayPause}
          onOpenLoFi={() => setIsLoFiModalOpen(true)}
        />
      </div>
    </div>
  );
};

/** See `statusUnchanged` in `playerDeckMemo.ts`: skips the ~20 Hz position changes. */
export const PlayerDeck = React.memo(PlayerDeckBase, arePlayerDeckPropsEqual);
