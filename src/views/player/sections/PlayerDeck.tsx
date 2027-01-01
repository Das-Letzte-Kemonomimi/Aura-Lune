import React, { useCallback } from 'react';
import { DeckStage } from '../../../components/player/DeckStage';
import { SegmentedControl } from '../../../components/ui';
import type { PlayerViewProps } from '../PlayerView';
import { visualModeItems } from './playerDisplayModel';

export type PlayerDeckProps = Pick<
  PlayerViewProps,
  | 'nowPlayingVisualMode'
  | 'handleSelectNowPlayingVisualMode'
  | 'loc'
  | 'status'
  | 'currentCover'
  | 'isCoverLoading'
  | 'currentPlayingTrack'
  | 'handlePlayPause'
  | 'vinylRpm'
  | 'handleSelectVinylRpm'
  | 'setIsLoFiModalOpen'
  | 'tapeType'
  | 'handleSelectTapeType'
  | 'tapeSpeed'
  | 'handleSelectTapeSpeed'
  | 'dspBadgeTitle'
>;

/** The display switch and the deck it shows. */
export const PlayerDeck: React.FC<PlayerDeckProps> = React.memo((props) => {
  const { currentPlayingTrack, loc, nowPlayingVisualMode, setIsLoFiModalOpen, status } = props;
  const openLoFi = useCallback(() => setIsLoFiModalOpen(true), [setIsLoFiModalOpen]);
  return (
    <div className="flex min-w-0 flex-col gap-2 py-3">
      <SegmentedControl
        label={loc.player.displayModeLabel}
        size="sm"
        fullWidth
        value={nowPlayingVisualMode}
        onChange={props.handleSelectNowPlayingVisualMode}
        items={visualModeItems(loc)}
      />

      <div className="player-deck-body">
        <DeckStage
          mode={nowPlayingVisualMode}
          loc={loc}
          status={status}
          coverUrl={props.currentCover}
          isCoverLoading={props.isCoverLoading}
          trackTitle={status.current_track?.title || currentPlayingTrack?.title}
          artistName={status.current_track?.artist || currentPlayingTrack?.artist}
          bpm={currentPlayingTrack?.bpm || null}
          dspTitle={props.dspBadgeTitle}
          vinylRpm={props.vinylRpm}
          onVinylRpmChange={props.handleSelectVinylRpm}
          tapeType={props.tapeType}
          onTapeTypeChange={props.handleSelectTapeType}
          tapeSpeed={props.tapeSpeed}
          onTapeSpeedChange={props.handleSelectTapeSpeed}
          onTogglePlayPause={props.handlePlayPause}
          onOpenLoFi={openLoFi}
        />
      </div>
    </div>
  );
});
