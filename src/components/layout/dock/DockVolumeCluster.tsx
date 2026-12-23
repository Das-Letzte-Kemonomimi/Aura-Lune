import React from 'react';
import { type Translations } from '../../../i18n';
import { useLiveVolume } from '../../../state/livePlayback';
import { IconButton, ToolGroup } from '../../ui';
import { VolumeIcon, VolumeSlider } from '../../player/VolumeSlider';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';

/** Volume + mute controls: reads `livePlayback` volume so drag/smooth fades avoid dock re-renders. */
export const DockVolumeCluster: React.FC<{
  volumeFallback: number;
  loc: Translations;
  onToggleMute: () => void;
  onVolumeChange: (val: number, immediate?: boolean) => void;
  formatVolumeValue: (gain: number) => string;
}> = React.memo(({
  volumeFallback,
  loc,
  onToggleMute,
  onVolumeChange,
  formatVolumeValue,
}) => {
  const volume = useLiveVolume(volumeFallback);
  const titled = useShortcutTitle(loc);
  return (
    <ToolGroup className="flex items-center gap-1">
      <IconButton
        size="toolbar"
        label={volume === 0 ? loc.bottomDock.mutedTooltip : loc.bottomDock.volumeTooltip}
        title={titled('mute', volume === 0 ? loc.bottomDock.mutedTooltip : loc.bottomDock.volumeTooltip)}
        onClick={onToggleMute}
      >
        <VolumeIcon gain={volume} />
      </IconButton>
      <VolumeSlider
        ariaLabel={loc.player.volume}
        gain={volume}
        onGainChange={onVolumeChange}
        title={`${loc.player.volume}: ${formatVolumeValue(volume)}`}
        className="mr-2 h-1.5 w-20 max-xl:w-14 max-lg:hidden @max-[32rem]:w-14 @max-[23rem]:hidden"
      />
    </ToolGroup>
  );
});

