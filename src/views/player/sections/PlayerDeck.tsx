import React, { useCallback } from 'react';
import { DeckStage } from '../../../components/player/DeckStage';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { arePlayerDeckPropsEqual } from './playerDeckMemo';
import { SegmentedControl } from '../../../components/ui';

export type PlayerDeckProps = Pick<PlayerViewProps, 'nowPlayingVisualMode' | 'handleSelectNowPlayingVisualMode' | 'loc' | 'language' | 'currentCover' | 'isCoverLoading' | 'currentPlayingTrack' | 'handlePlayPause' | 'vinylRpm' | 'handleSelectVinylRpm' | 'setIsLoFiModalOpen' | 'tapeType' | 'handleSelectTapeType' | 'tapeSpeed' | 'handleSelectTapeSpeed' | 'dspBadgeTitle'> & {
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
  vinylRpm,
}) => {
  const openLoFi = useCallback(() => setIsLoFiModalOpen(true), [setIsLoFiModalOpen]);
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
          bpm={currentPlayingTrack?.bpm || null}
          dspTitle={dspBadgeTitle}
          vinylRpm={vinylRpm}
          onVinylRpmChange={handleSelectVinylRpm}
          tapeType={tapeType}
          onTapeTypeChange={handleSelectTapeType}
          tapeSpeed={tapeSpeed}
          onTapeSpeedChange={handleSelectTapeSpeed}
          onTogglePlayPause={handlePlayPause}
          onOpenLoFi={openLoFi}
        />
      </div>
    </div>
  );
};

/** See `statusUnchanged` in `playerDeckMemo.ts`: skips the ~20 Hz position changes. */
export const PlayerDeck = React.memo(PlayerDeckBase, arePlayerDeckPropsEqual);
