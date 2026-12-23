import React from 'react';
import { DeckStage } from '../../../components/player/DeckStage';
import type { Translations } from '../../../i18n';
import type { BigScreenViewProps } from './bigScreenTypes';

export type BigScreenStageProps = Pick<
  BigScreenViewProps,
  | 'status'
  | 'title'
  | 'artist'
  | 'coverUrl'
  | 'isCoverLoading'
  | 'activeTrackKeyBpm'
  | 'currentPlayingTrack'
  | 'dspBadgeTitle'
  | 'currentLang'
  | 'visualMode'
  | 'vinylRpm'
  | 'onVinylRpmChange'
  | 'tapeType'
  | 'onTapeTypeChange'
  | 'tapeSpeed'
  | 'onTapeSpeedChange'
  | 'onPlayPause'
  | 'onOpenLoFiModal'
> & {
  t: Translations;
  showHud: boolean;
};

/** The deck, as large as its half of the screen allows and never much wider than it is tall. */
export const BigScreenStage: React.FC<BigScreenStageProps> = React.memo(({
  status,
  title,
  artist,
  coverUrl,
  isCoverLoading,
  activeTrackKeyBpm,
  currentPlayingTrack,
  dspBadgeTitle,
  currentLang = 'en',
  visualMode,
  vinylRpm,
  onVinylRpmChange,
  tapeType,
  onTapeTypeChange,
  tapeSpeed,
  onTapeSpeedChange,
  onPlayPause,
  onOpenLoFiModal,
  t,
  showHud,
}) => (
  <div className="[container-type:size] size-full min-h-0 min-w-0">
    <div className="[container-type:size] mx-auto h-full w-[min(100cqw,125cqh)]">
      <DeckStage
        mode={visualMode}
        loc={t}
        language={currentLang}
        status={status}
        coverUrl={coverUrl}
        isCoverLoading={isCoverLoading}
        trackTitle={title}
        artistName={artist}
        bpm={activeTrackKeyBpm?.bpm ?? currentPlayingTrack?.bpm}
        dspTitle={dspBadgeTitle}
        vinylRpm={vinylRpm}
        onVinylRpmChange={onVinylRpmChange}
        tapeType={tapeType}
        onTapeTypeChange={onTapeTypeChange}
        tapeSpeed={tapeSpeed}
        onTapeSpeedChange={onTapeSpeedChange}
        tapeShowsTrack
        chromeVisible={showHud}
        onTogglePlayPause={onPlayPause}
        onOpenLoFi={onOpenLoFiModal}
      />
    </div>
  </div>
));

BigScreenStage.displayName = 'BigScreenStage';
