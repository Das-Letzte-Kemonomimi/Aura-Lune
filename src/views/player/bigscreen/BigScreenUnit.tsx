import React, { useRef } from 'react';
import { WaveformStyleSwitch } from '../../../components/player/WaveformStyleSwitch';
import { IconButton } from '../../../components/ui';
import { Bookmark, Heart } from '../../../components/ui/icons';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { useTrimToFit } from '../../../hooks/useTrimToFit';
import { cn } from '../../../utils/cn';
import { PlayerCounter } from '../sections/PlayerCounter';
import { PlayerLamps } from '../sections/PlayerLamps';
import { PlayerProgressSection } from '../sections/PlayerProgressSection';
import { PlayerTrackHeader } from '../sections/PlayerTrackHeader';
import { PlayerTransport } from '../sections/PlayerTransport';
import { PlayerVolumeCluster } from '../sections/PlayerVolumeCluster';
import { DISPLAY_FOOTER_STEPS } from '../sections/playerDisplayModel';
import { BigScreenChord } from './BigScreenChord';
import type { BigScreenUnitParts } from './bigScreenTypes';
import type { HudHold } from './useHudVisibility';

type FaceplateProps = Omit<BigScreenUnitParts, 'sleepTimerRemainingSec' | 'sleepTimerTargetMode'> & {
  isRadioStream: boolean;
  /** Fades the faceplate; the display above it stays lit. */
  showHud: boolean;
};

/** Brushed plate under the display. It keeps its place while faded, so nothing on the screen moves. */
const BigScreenFaceplate: React.FC<FaceplateProps> = ({ showHud, isRadioStream, ...props }) => {
  const { loc, currentPlayingTrack } = props;
  const favorite = Boolean(currentPlayingTrack?.is_favorite);
  const bookmarked = props.currentBookmark !== null;

  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(max-content,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-xl border border-black bg-metal px-2.5 py-1.5 inset-shadow-plate transition-opacity duration-slow',
        !showHud && 'pointer-events-none opacity-0',
      )}
    >
      <div className="flex items-center">
        {currentPlayingTrack && !isRadioStream && (
          <IconButton
            label={favorite ? loc.player.favoriteRemove : loc.player.favoriteAdd}
            aria-pressed={favorite}
            onClick={() => props.handleToggleFavorite(currentPlayingTrack.id)}
            className={favorite ? 'text-accent-pink hover:text-accent-pink' : 'text-fg-secondary'}
          >
            <Heart fill={favorite ? 'currentColor' : 'none'} />
          </IconButton>
        )}
        {!isRadioStream && (
          <IconButton
            label={loc.player.bookmark}
            title={loc.player.bookmarkDesc}
            onClick={() => void props.handleSaveBookmark()}
            className={bookmarked ? 'text-lit-amber' : 'text-fg-secondary'}
          >
            <Bookmark fill={bookmarked ? 'currentColor' : 'none'} />
          </IconButton>
        )}
      </div>
      <PlayerTransport {...props} />
      <PlayerVolumeCluster {...props} />
    </div>
  );
};

type BigScreenUnitProps = BigScreenUnitParts & {
  isRadioStream: boolean;
  showHud: boolean;
  onHold: (reason: HudHold, active: boolean) => void;
  /** Pointer and focus handlers that keep the controls from fading. */
  chromeHandlers: React.HTMLAttributes<HTMLDivElement>;
};

/** The hi-fi unit along the bottom, built from the parts of the Now Playing stage: display glass over the faceplate. */
export const BigScreenUnit: React.FC<BigScreenUnitProps> = ({
  sleepTimerRemainingSec,
  sleepTimerTargetMode,
  isRadioStream,
  showHud,
  onHold,
  chromeHandlers,
  ...props
}) => {
  const { loc, status } = props;
  const isLowWindow = useMediaQuery('(height < 40rem)');
  const footRef = useRef<HTMLDivElement>(null);
  useTrimToFit(footRef, footRef, DISPLAY_FOOTER_STEPS);

  return (
    <div
      {...chromeHandlers}
      onPointerDownCapture={() => onHold('press', true)}
      onPointerUpCapture={() => onHold('press', false)}
      onPointerCancelCapture={() => onHold('press', false)}
      className="relative z-10 flex min-w-0 flex-col gap-2"
    >
      <section
        aria-label={loc.nav.nowPlaying}
        className="flex min-w-0 flex-col gap-2 rounded-xl border border-black bg-glass px-4 pt-3 pb-2.5 inset-shadow-well short:gap-1 short:pt-2 short:pb-1.5"
      >
        <div className="flex items-start gap-4">
          <PlayerTrackHeader {...props} size="lg" />
          <PlayerCounter loc={loc} status={status} />
        </div>
        <PlayerProgressSection {...props} height={isLowWindow ? 48 : 64} />
        <div ref={footRef} className="group/foot flex min-w-0 items-center gap-3">
          <PlayerLamps {...props} sleepTimerRemainingSec={sleepTimerRemainingSec} sleepTimerTargetMode={sleepTimerTargetMode} />
          <BigScreenChord trackId={isRadioStream ? null : (status.current_track?.track_id ?? null)} title={loc.player.currentChord} />
          <WaveformStyleSwitch
            loc={loc}
            unselectedNameClassName="group-data-[trim~=styles]/foot:hidden"
            className={cn('ml-auto transition-opacity duration-slow', !showHud && 'pointer-events-none opacity-0')}
          />
        </div>
      </section>
      <BigScreenFaceplate {...props} isRadioStream={isRadioStream} showHud={showHud} />
    </div>
  );
};
