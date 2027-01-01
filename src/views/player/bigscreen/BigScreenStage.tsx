import React, { useCallback } from 'react';
import { DeckStage } from '../../../components/player/DeckStage';
import type { PlayerDeckProps } from '../sections/PlayerDeck';
import type { BigScreenViewProps } from './bigScreenTypes';

type BigScreenStageProps = PlayerDeckProps &
  Pick<BigScreenViewProps, 'effectiveDisplayTitle' | 'effectiveDisplayArtist' | 'activeTrackKeyBpm'> & { showHud: boolean };

/** The deck, as large as its half of the screen allows and never much wider than it is tall. */
export const BigScreenStage: React.FC<BigScreenStageProps> = React.memo((props) => {
  const { setIsLoFiModalOpen } = props;
  const openLoFi = useCallback(() => setIsLoFiModalOpen(true), [setIsLoFiModalOpen]);
  return (
    <div className="[container-type:size] size-full min-h-0 min-w-0">
      <div className="[container-type:size] mx-auto h-full w-[min(100cqw,125cqh)]">
        <DeckStage
          mode={props.nowPlayingVisualMode}
          loc={props.loc}
          status={props.status}
          coverUrl={props.currentCover}
          isCoverLoading={props.isCoverLoading}
          trackTitle={props.effectiveDisplayTitle}
          artistName={props.effectiveDisplayArtist}
          bpm={props.activeTrackKeyBpm?.bpm ?? props.currentPlayingTrack?.bpm}
          dspTitle={props.dspBadgeTitle}
          vinylRpm={props.vinylRpm}
          onVinylRpmChange={props.handleSelectVinylRpm}
          tapeType={props.tapeType}
          onTapeTypeChange={props.handleSelectTapeType}
          tapeSpeed={props.tapeSpeed}
          onTapeSpeedChange={props.handleSelectTapeSpeed}
          tapeShowsTrack
          chromeVisible={props.showHud}
          onTogglePlayPause={props.handlePlayPause}
          onOpenLoFi={openLoFi}
        />
      </div>
    </div>
  );
});
