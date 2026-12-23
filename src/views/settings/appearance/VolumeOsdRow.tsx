import React from 'react';
import type { VolumeOsdPosition } from '../../../components/player/VolumeOsd';
import { Select, SettingRow } from '../../../components/ui';
import type { Translations } from '../../../i18n';

export interface VolumeOsdRowProps {
  loc: Translations;
  value: VolumeOsdPosition;
  onChange: (position: VolumeOsdPosition) => void;
}

/** Where the floating volume HUD appears, or whether it appears at all. */
export const VolumeOsdRow: React.FC<VolumeOsdRowProps> = ({ loc, value, onChange }) => (
  <SettingRow
    compact
    title={loc.settings.volumeOsdPosTitle}
    description={loc.settings.volumeOsdPosDesc}
    control={
      <Select<VolumeOsdPosition>
        aria-label={loc.settings.volumeOsdPosTitle}
        value={value}
        options={[
          { value: 'bottom-right', label: loc.settings.volumeOsdBottomRight },
          { value: 'bottom-center', label: loc.settings.volumeOsdBottomCenter },
          { value: 'bottom-left', label: loc.settings.volumeOsdBottomLeft },
          { value: 'center', label: loc.settings.volumeOsdCenter },
          { value: 'top-right', label: loc.settings.volumeOsdTopRight },
          { value: 'top-left', label: loc.settings.volumeOsdTopLeft },
          { value: 'off', label: loc.settings.volumeOsdOff },
        ]}
        onChange={onChange}
        align="end"
        className="w-auto"
      />
    }
  />
);
