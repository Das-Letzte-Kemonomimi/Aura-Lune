import React from 'react';
import { AMBIENCE_MODES, type AmbienceMode } from '../../../components/player/ambienceModes';
import { AMBIENCE_DETAILS } from '../../../components/player/ambienceScenes/detail';
import { Button, SettingsGroup } from '../../../components/ui';
import { useAmbienceDetail, useAmbienceReactive } from '../../../hooks/useAmbienceMode';
import type { Translations } from '../../../i18n';
import { ambienceIcon, ambienceName } from '../../player/sections/playerAtmosphereModel';
import { SegmentedRow, SelectRow } from '../ChoiceRow';
import { ToggleRow } from '../ToggleRow';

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
}) => {
  const text = loc.settings.player;
  const [detail, setDetail] = useAmbienceDetail();
  const [isReactive, setIsReactive] = useAmbienceReactive();
  const detailNames = { light: text.detailLight, balanced: text.detailBalanced, rich: text.detailRich };

  return (
    <SettingsGroup label={text.ambienceGroup}>
      <SelectRow
        icon={React.createElement(ambienceIcon(ambienceMode), { size: 18 })}
        title={text.particles}
        value={ambienceMode}
        options={AMBIENCE_MODES.map((mode) => ({
          value: mode,
          label: mode === 'off' ? loc.player.ambienceNone : ambienceName(loc, mode),
        }))}
        onChange={onSelectAmbienceMode}
        className="w-56"
      >
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={onOpenAppearance}>
            {text.opacityInAppearance}
          </Button>
        </div>
      </SelectRow>
      <SegmentedRow
        stacked
        title={text.particleDetail}
        items={AMBIENCE_DETAILS.map((value) => ({ value, label: detailNames[value] }))}
        value={detail}
        onChange={setDetail}
      />
      <ToggleRow
        title={text.moveWithMusic}
        description={text.moveWithMusicHint}
        checked={isReactive}
        onChange={setIsReactive}
      />
    </SettingsGroup>
  );
};
