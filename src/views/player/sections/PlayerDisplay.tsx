import React, { useRef } from 'react';
import { WaveformStyleSwitch } from '../../../components';
import { useTrimToFit } from '../../../hooks/useTrimToFit';
import { PlayerCounter } from './PlayerCounter';
import { PlayerLamps, type PlayerLampsProps } from './PlayerLamps';
import { PlayerProgressSection, type PlayerProgressSectionProps } from './PlayerProgressSection';
import { PlayerTrackHeader, type PlayerTrackHeaderProps } from './PlayerTrackHeader';
import { PlayerVisualizer, type PlayerVisualizerProps } from './PlayerVisualizer';

/** What the footer gives up to stay on one line: key and BPM, then the names of the
 * unselected waveform styles, then the lamps that are off, then the single line itself. */
const FOOTER_STEPS = ['', 'key', 'key styles', 'key styles unlit', 'key styles unlit wrap'] as const;

export type PlayerDisplayProps = PlayerTrackHeaderProps &
  PlayerProgressSectionProps &
  PlayerLampsProps &
  Omit<PlayerVisualizerProps, 'isPlaying'>;

/** The display glass: song, counter, visualizer, waveform with the seek bar, and the lamps. */
export const PlayerDisplay: React.FC<PlayerDisplayProps> = ({
  isLarge,
  onToggleLarge,
  sleepTimerRemainingSec,
  sleepTimerTargetMode,
  ...props
}) => {
  const { loc, language, status, formatTime } = props;
  const footRef = useRef<HTMLDivElement>(null);
  useTrimToFit(footRef, footRef, FOOTER_STEPS);

  return (
    <section
      aria-label={loc.nav.nowPlaying}
      className="flex min-w-0 flex-col gap-2 rounded-xl border border-black bg-glass px-3.5 pt-3 pb-2.5 inset-shadow-well"
    >
      <div className="flex items-start gap-4">
        <PlayerTrackHeader {...props} />
        <PlayerCounter
          loc={loc}
          formatTime={formatTime}
          fallbackPositionMs={status.position_ms}
          durationMs={status.duration_ms}
        />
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
        <PlayerLamps
          {...props}
          sleepTimerRemainingSec={sleepTimerRemainingSec}
          sleepTimerTargetMode={sleepTimerTargetMode}
        />
        <WaveformStyleSwitch loc={loc} unselectedNameClassName="group-data-[trim~=styles]/foot:hidden" />
      </div>
    </section>
  );
};
