import React, { useRef } from 'react';
import { WaveformStyleSwitch } from '../../../components/player/WaveformStyleSwitch';
import { useTrimToFit } from '../../../hooks/useTrimToFit';
import { PlayerCounter } from './PlayerCounter';
import { PlayerLamps, type PlayerLampsProps } from './PlayerLamps';
import { PlayerProgressSection, type PlayerProgressSectionProps } from './PlayerProgressSection';
import { PlayerTrackHeader, type PlayerTrackHeaderProps } from './PlayerTrackHeader';
import { DISPLAY_FOOTER_STEPS } from './playerDisplayModel';
import { PlayerVisualizer, type PlayerVisualizerProps } from './PlayerVisualizer';

type PlayerDisplayProps = PlayerTrackHeaderProps &
  PlayerProgressSectionProps &
  PlayerLampsProps &
  Omit<PlayerVisualizerProps, 'isPlaying'>;

/** The display glass: song, counter, visualizer, waveform (the seek bar) and the lamps. */
export const PlayerDisplay: React.FC<PlayerDisplayProps> = React.memo((allProps) => {
  // Only the lamps get the countdown, which changes every second.
  const { sleepTimerRemainingSec, sleepTimerTargetMode, isLarge, onToggleLarge, ...props } = allProps;
  const { loc, language, status } = props;
  const footRef = useRef<HTMLDivElement>(null);
  useTrimToFit(footRef, footRef, DISPLAY_FOOTER_STEPS);

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-black bg-glass px-3.5 pt-3 pb-2.5 inset-shadow-well">
      <div className="flex items-start gap-4">
        <PlayerTrackHeader {...props} />
        <PlayerCounter loc={loc} status={status} />
      </div>
      <PlayerVisualizer
        loc={loc}
        language={language}
        isPlaying={status.state === 'Playing'}
        isLarge={isLarge}
        onToggleLarge={onToggleLarge}
      />
      <PlayerProgressSection {...props} />
      <div ref={footRef} className="group/foot flex min-w-0 items-center justify-between gap-3">
        <PlayerLamps {...props} sleepTimerRemainingSec={sleepTimerRemainingSec} sleepTimerTargetMode={sleepTimerTargetMode} />
        <WaveformStyleSwitch loc={loc} unselectedNameClassName="group-data-[trim~=styles]/foot:hidden" />
      </div>
    </div>
  );
});
