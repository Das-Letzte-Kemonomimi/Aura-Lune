import React from 'react';
import { TAPE_TYPE_LABELS, TAPE_TYPES, type TapeType } from '../../../components/player/tapeThemes';
import { useVuTheme, VU_THEME_CHIPS } from '../../../components/player/vuTheme';
import { SettingsGroup } from '../../../components/ui';
import { useCounterRemaining } from '../../../hooks/useCounterRemaining';
import type { Translations } from '../../../i18n';
import type { NowPlayingVisualMode } from '../../../types/navigation';
import { SegmentedRow, SelectRow } from '../ChoiceRow';
import { ToggleRow } from '../ToggleRow';

export interface StageSectionProps {
  loc: Translations;
  visualMode: NowPlayingVisualMode;
  onSelectVisualMode: (mode: NowPlayingVisualMode) => void;
  vinylRpm: 33 | 45;
  onSelectVinylRpm: (rpm: 33 | 45) => void;
  tapeSpeed: '7.5' | '3.75';
  onSelectTapeSpeed: (speed: '7.5' | '3.75') => void;
  tapeType: TapeType;
  onSelectTapeType: (type: TapeType) => void;
}

/** The display of the Now Playing stage, its clock and the options of the chosen display. */
export const StageSection: React.FC<StageSectionProps> = ({
  loc,
  visualMode,
  onSelectVisualMode,
  vinylRpm,
  onSelectVinylRpm,
  tapeSpeed,
  onSelectTapeSpeed,
  tapeType,
  onSelectTapeType,
}) => {
  const [remaining, setRemaining] = useCounterRemaining();
  const [vuTheme, setVuTheme] = useVuTheme();
  const text = loc.settings.player;

  return (
    <SettingsGroup label={text.stageGroup}>
      <SegmentedRow
        stacked
        title={loc.player.displayModeLabel}
        items={[
          { value: 'cover', label: loc.player.displayCover },
          { value: 'turntable', label: loc.player.displayVinyl },
          { value: 'tape', label: loc.player.displayTape },
          { value: 'vumeter', label: 'VU' },
        ]}
        value={visualMode}
        onChange={onSelectVisualMode}
      />
      <ToggleRow title={text.clockRemaining} checked={remaining} onChange={setRemaining} />

      {visualMode === 'turntable' && (
        <SegmentedRow
          title={text.vinylSpeed}
          items={[
            { value: 33, label: '33⅓ RPM' },
            { value: 45, label: '45 RPM' },
          ]}
          value={vinylRpm}
          onChange={onSelectVinylRpm}
        />
      )}
      {visualMode === 'tape' && (
        <>
          <SegmentedRow
            title={text.tapeSpeed}
            items={[
              { value: '3.75', label: '3¾ IPS' },
              { value: '7.5', label: '7½ IPS' },
            ]}
            value={tapeSpeed}
            onChange={onSelectTapeSpeed}
          />
          <SelectRow
            title={text.tapeType}
            value={tapeType}
            options={TAPE_TYPES.map((type) => ({ value: type, label: TAPE_TYPE_LABELS[type] }))}
            onChange={onSelectTapeType}
            className="w-40"
          />
        </>
      )}
      {visualMode === 'vumeter' && (
        <SegmentedRow
          title={text.vuColour}
          items={VU_THEME_CHIPS.map((theme) => ({ value: theme.id, label: theme.title }))}
          value={vuTheme}
          onChange={setVuTheme}
        />
      )}
    </SettingsGroup>
  );
};
