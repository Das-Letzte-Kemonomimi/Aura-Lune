import React from 'react';
import { VolumeIcon, VolumeSlider } from '../../../components/player/VolumeSlider';
import { Button, IconButton } from '../../../components/ui';
import { useLiveVolume } from '../../../state/livePlayback';
import { cn } from '../../../utils/cn';
import type { PlayerViewProps } from '../PlayerView';

export type PlayerVolumeClusterProps = Pick<
  PlayerViewProps,
  'loc' | 'volumeUnit' | 'handleToggleMute' | 'handleVolumeChange' | 'handleToggleVolumeUnit' | 'formatVolumeValue'
> & {
  volumeFallback: number;
};

/** Leaf volume cluster reading live volume from `livePlayback`, so dragging and fades do not re-render the faceplate. */
export const PlayerVolumeCluster: React.FC<PlayerVolumeClusterProps> = React.memo(({
  volumeFallback,
  volumeUnit,
  loc,
  handleToggleMute,
  handleVolumeChange,
  handleToggleVolumeUnit,
  formatVolumeValue,
}) => {
  const volume = useLiveVolume(volumeFallback);
  return (
    <div className="flex min-w-0 items-center justify-end gap-1.5">
      <IconButton
        size="sm"
        label={volume === 0 ? loc.player.unmute : loc.player.mute}
        onClick={handleToggleMute}
        className="text-fg-secondary"
      >
        <VolumeIcon gain={volume} />
      </IconButton>
      <VolumeSlider
        ariaLabel={loc.player.volume}
        gain={volume}
        onGainChange={handleVolumeChange}
        className="w-34 min-w-14 shrink group-data-[size=narrow]/stage:w-22"
        title={`${loc.player.volume}: ${formatVolumeValue(volume, 'db')} (${formatVolumeValue(volume, 'percent')})`}
      />
      <Button
        size="sm"
        variant="ghost"
        onClick={handleToggleVolumeUnit}
        title={loc.player.volumeToggleUnitTooltip}
        className={cn(
          'shrink-0 rounded-md px-1 py-0.5 font-mono text-fg-secondary tabular-nums group-data-[size=narrow]/stage:hidden',
          volumeUnit === 'db' ? 'w-18' : 'w-11',
        )}
      >
        {formatVolumeValue(volume)}
      </Button>
    </div>
  );
});

PlayerVolumeCluster.displayName = 'PlayerVolumeCluster';
