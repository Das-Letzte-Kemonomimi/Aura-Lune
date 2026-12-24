import React from 'react';
import { TAPE_TYPE_LABELS, TAPE_TYPES, type TapeType } from '../../../components/player/tapeThemes';
import { useVuTheme, VU_THEME_CHIPS } from '../../../components/player/vuTheme';
import { SegmentedControl, Select, SettingRow, SettingsGroup } from '../../../components/ui';
import { useCounterRemaining } from '../../../hooks/useCounterRemaining';
import type { Translations } from '../../../i18n';
import type { NowPlayingVisualMode } from '../../../types/navigation';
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
      <SettingRow compact title={loc.player.displayModeLabel}>
        <SegmentedControl
          size="sm"
          label={loc.player.displayModeLabel}
          items={[
            { value: 'cover', label: loc.player.displayCover },
            { value: 'turntable', label: loc.player.displayVinyl },
            { value: 'tape', label: loc.player.displayTape },
            { value: 'vumeter', label: 'VU' },
          ]}
          value={visualMode}
          onChange={onSelectVisualMode}
          className="flex-wrap"
        />
      </SettingRow>

      <ToggleRow title={text.clockRemaining} checked={remaining} onChange={setRemaining} />

      {visualMode === 'turntable' && (
        <SettingRow
          compact
          title={text.vinylSpeed}
          control={
            <SegmentedControl
              size="sm"
              label={text.vinylSpeed}
              items={[
                { value: '33', label: '33⅓ RPM' },
                { value: '45', label: '45 RPM' },
              ]}
              value={String(vinylRpm)}
              onChange={(value) => onSelectVinylRpm(value === '45' ? 45 : 33)}
            />
          }
        />
      )}

      {visualMode === 'tape' && (
        <>
          <SettingRow
            compact
            title={text.tapeSpeed}
            control={
              <SegmentedControl
                size="sm"
                label={text.tapeSpeed}
                items={[
                  { value: '3.75', label: '3¾ IPS' },
                  { value: '7.5', label: '7½ IPS' },
                ]}
                value={tapeSpeed}
                onChange={onSelectTapeSpeed}
              />
            }
          />
          <SettingRow
            compact
            title={text.tapeType}
            control={
              <Select
                aria-label={text.tapeType}
                value={tapeType}
                options={TAPE_TYPES.map((type) => ({ value: type, label: TAPE_TYPE_LABELS[type] }))}
                onChange={onSelectTapeType}
                align="end"
                className="w-40"
              />
            }
          />
        </>
      )}

      {visualMode === 'vumeter' && (
        <SettingRow
          compact
          title={text.vuColour}
          control={
            <SegmentedControl
              size="sm"
              label={text.vuColour}
              items={VU_THEME_CHIPS.map((theme) => ({ value: theme.id, label: theme.title }))}
              value={vuTheme}
              onChange={setVuTheme}
              className="flex-wrap"
            />
          }
        />
      )}
    </SettingsGroup>
  );
};
