import React from 'react';
import { AMBIENCE_MODES, type AmbienceMode } from '../../../components/player/ambienceModes';
import { Button, Select, SettingRow, SettingsGroup } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { ambienceName } from '../../player/sections/playerAtmosphereModel';

export interface AmbienceSectionProps {
  loc: Translations;
  ambienceMode: AmbienceMode;
  /** Also switches the matching background sounds. */
  onSelectAmbienceMode: (mode: AmbienceMode) => void;
  /** The opacity of the effect is on the Appearance page. */
  onOpenAppearance: () => void;
}

export const AmbienceSection: React.FC<AmbienceSectionProps> = ({
  loc,
  ambienceMode,
  onSelectAmbienceMode,
  onOpenAppearance,
}) => (
  <SettingsGroup label={loc.settings.player.ambienceGroup}>
    <SettingRow
      compact
      title={loc.settings.player.particles}
      control={
        <Select
          aria-label={loc.settings.player.particles}
          value={ambienceMode}
          options={AMBIENCE_MODES.map((mode) => ({
            value: mode,
            label: mode === 'off' ? loc.player.ambienceNone : ambienceName(loc, mode),
          }))}
          onChange={onSelectAmbienceMode}
          align="end"
          className="w-56"
        />
      }
    >
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={onOpenAppearance}>
          {loc.settings.player.opacityInAppearance}
        </Button>
      </div>
    </SettingRow>
  </SettingsGroup>
);
