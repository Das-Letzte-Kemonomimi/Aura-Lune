import React from 'react';
import { LyricsView } from '../../../components/player/LyricsView';
import type { VocalsState } from '../../../hooks/useKaraokeVocals';
import { lyricsTrack } from '../sections/playerDisplayModel';
import type { BigScreenSidePanel as BigScreenSidePanelKind } from './bigScreenModel';
import type { BigScreenViewProps } from './bigScreenTypes';
import { BigScreenKaraoke } from './BigScreenKaraoke';
import { BigScreenQueuePanel } from './BigScreenQueuePanel';

type BigScreenSidePanelProps = Omit<
  BigScreenViewProps,
  'sleepTimerRemainingSec' | 'sleepTimerTargetMode' | 'ambienceOpacity' | 'onClose'
> & {
  panel: Exclude<BigScreenSidePanelKind, 'none'>;
  vocals: VocalsState;
  showHud: boolean;
  onClose: () => void;
};

export const BigScreenSidePanel: React.FC<BigScreenSidePanelProps> = React.memo(({ panel, vocals, showHud, onClose, ...props }) => {
  const { loc, status } = props;
  switch (panel) {
    case 'karaoke':
      return (
        <BigScreenKaraoke
          {...lyricsTrack(props)}
          positionMs={status.position_ms}
          vocals={vocals}
          onCreateStemProject={props.handleOpenCreateStemProject}
          loc={loc}
        />
      );
    case 'queue':
      return (
        <BigScreenQueuePanel
          queue={props.queue}
          albums={props.albums}
          infinityQueue={props.infinityQueue}
          onPlayQueueIndex={props.handlePlayQueueIndex}
          onClose={onClose}
          loc={loc}
        />
      );
    case 'lyrics':
      return (
        <LyricsView
          {...lyricsTrack(props)}
          variant="cinema"
          chromeVisible={showHud}
          trackId={status.current_track?.track_id ?? null}
          currentPositionMs={status.position_ms}
          currentLang={props.language}
          onSeek={props.handleSeek}
          onClose={onClose}
        />
      );
  }
});
