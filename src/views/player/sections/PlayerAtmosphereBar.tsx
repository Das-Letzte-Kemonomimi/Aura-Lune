import React from 'react';
import { Moon, Sparkles, Waves } from '../../../components/ui/icons';
import type { PlayerViewProps } from '../PlayerView';
import { Chip, ToolGroup } from '../../../components/ui';
import { soundscapeEngine } from '../../../utils/soundscapeAudio';
import { ambienceName, isSleepTimerActive, sleepTimerLabel } from './playerAtmosphereModel';

export type PlayerAtmosphereBarProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'ambienceMode'
  | 'onCycleAmbience'
  | 'isSoundscapeOpen'
  | 'setIsSoundscapeOpen'
  | 'setIsSleepTimerOpen'
  | 'sleepTimerRemainingSec'
  | 'sleepTimerTargetMode'
>;

interface AtmosphereTileProps {
  icon: React.ReactNode;
  pressed: boolean;
  title: string;
  onClick: () => void;
  label: string;
  'aria-haspopup'?: 'dialog';
  'aria-expanded'?: boolean;
}

/** Equal-width tile: icon above a label that truncates, with the full name in the tooltip. */
function AtmosphereTile({ icon, pressed, title, onClick, label, ...aria }: AtmosphereTileProps) {
  return (
    <Chip
      size="xs"
      pressed={pressed}
      onClick={onClick}
      title={title}
      className="min-w-0 flex-col gap-0.5 rounded-xl border-transparent bg-transparent px-1 py-1.5"
      {...aria}
    >
      {icon}
      <span className="max-w-full truncate">{label}</span>
    </Chip>
  );
}

// Memo: only the sleep countdown ticks (once a second); everything else is stable.
export const PlayerAtmosphereBar: React.FC<PlayerAtmosphereBarProps> = React.memo(({
  ambienceMode,
  isSoundscapeOpen,
  loc,
  onCycleAmbience,
  setIsSleepTimerOpen,
  setIsSoundscapeOpen,
  sleepTimerRemainingSec,
  sleepTimerTargetMode,
}) => {
  const ambienceLabel = ambienceName(loc, ambienceMode);
  // Read while rendering. The mixer changes the engine directly, and closing it flips `isSoundscapeOpen`, which re-renders this bar.
  const soundscapeActive = soundscapeEngine.isSoundscapeActive();

  return (
    <ToolGroup label={loc.nav.effects} className="grid w-full max-w-66 grid-cols-3 gap-1">
      <AtmosphereTile
        icon={<Sparkles size={16} />}
        pressed={ambienceMode !== 'off'}
        onClick={onCycleAmbience}
        title={ambienceMode === 'off' ? loc.nav.effects : `${loc.nav.effects}: ${ambienceLabel}`}
        label={ambienceLabel}
      />
      <AtmosphereTile
        icon={<Waves size={16} />}
        pressed={soundscapeActive}
        onClick={() => setIsSoundscapeOpen(true)}
        title={loc.player.soundscapeTooltip}
        label={loc.nav.soundscape}
        aria-haspopup="dialog"
        aria-expanded={isSoundscapeOpen}
      />
      <AtmosphereTile
        icon={<Moon size={16} />}
        pressed={isSleepTimerActive(sleepTimerRemainingSec, sleepTimerTargetMode)}
        onClick={() => setIsSleepTimerOpen(true)}
        title={loc.player.sleepTimer}
        label={sleepTimerLabel(loc, sleepTimerRemainingSec, sleepTimerTargetMode)}
        aria-haspopup="dialog"
      />
    </ToolGroup>
  );
});
