import React from 'react';
import { SegmentedControl, SettingRow, SettingsGroup } from '../../../components/ui';
import type { AudioSettingsProps } from './audioSettingsProps';

export type VolumeCardProps = Pick<
  AudioSettingsProps,
  | 'loc'
  | 'instantVolume'
  | 'onToggleInstantVolume'
  | 'volumeUnit'
  | 'onSetVolumeUnit'
  | 'volumeCurve'
  | 'onSetVolumeCurve'
>;

/** Volume slider response, display unit and curve. */
export const VolumeCard: React.FC<VolumeCardProps> = ({
  instantVolume,
  loc,
  onSetVolumeCurve,
  onSetVolumeUnit,
  onToggleInstantVolume,
  volumeCurve,
  volumeUnit,
}) => (
  <SettingsGroup label={loc.settings.volumeSectionTitle}>
    {/* Volume mode: instant vs smooth */}
    <SettingRow
      compact
      title={loc.settings.volumeSliderResponse}
      description={instantVolume ? loc.settings.volumeSliderInstantDesc : loc.settings.volumeSliderSmoothDesc}
      control={
        <SegmentedControl
          size="sm"
          tone="cyan"
          label={loc.settings.volumeSliderResponse}
          items={[
            { value: 'smooth', label: loc.settings.volumeSliderSmooth },
            { value: 'instant', label: loc.settings.volumeSliderInstant },
          ]}
          value={instantVolume ? 'instant' : 'smooth'}
          onChange={(mode) => {
            if ((mode === 'instant') !== instantVolume) onToggleInstantVolume();
          }}
        />
      }
    />

    {/* Volume display unit: percent vs decibels */}
    <SettingRow
      compact
      title={loc.settings.volumeUnitTitle}
      description={volumeUnit === 'db' ? loc.settings.volumeUnitDb : loc.settings.volumeUnitPercent}
      control={
        <SegmentedControl
          size="sm"
          tone="cyan"
          label={loc.settings.volumeUnitTitle}
          items={[
            { value: 'percent', label: '%' },
            { value: 'db', label: 'dB' },
          ]}
          value={volumeUnit}
          onChange={onSetVolumeUnit}
        />
      }
    />

    {/* Volume slider curve: how the slider position maps to loudness */}
    <SettingRow
      compact
      title={loc.settings.volumeCurveTitle}
      description={volumeCurve === 'db-linear' ? loc.settings.volumeCurveDbLinearDesc : loc.settings.volumeCurveCubicDesc}
      control={
        <SegmentedControl
          size="sm"
          tone="cyan"
          label={loc.settings.volumeCurveTitle}
          items={[
            { value: 'cubic', label: loc.settings.volumeCurveCubic },
            { value: 'db-linear', label: loc.settings.volumeCurveDbLinear },
          ]}
          value={volumeCurve}
          onChange={onSetVolumeCurve}
        />
      }
    />
  </SettingsGroup>
);
