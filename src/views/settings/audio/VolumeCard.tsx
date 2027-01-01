import React from 'react';
import { SettingsGroup } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { VolumeCurve } from '../../../utils/volumeCurve';
import { SegmentedRow } from '../ChoiceRow';

export interface VolumeCardProps {
  loc: Translations;
  instantVolume: boolean;
  onToggleInstantVolume: () => void;
  volumeUnit: 'percent' | 'db';
  onSetVolumeUnit: (unit: 'percent' | 'db') => void;
  volumeCurve: VolumeCurve;
  onSetVolumeCurve: (curve: VolumeCurve) => void;
}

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
    <SegmentedRow
      title={loc.settings.volumeSliderResponse}
      items={[
        { value: 'smooth', label: loc.settings.volumeSliderSmooth },
        { value: 'instant', label: loc.settings.volumeSliderInstant },
      ]}
      value={instantVolume ? 'instant' : 'smooth'}
      onChange={(mode) => {
        if ((mode === 'instant') !== instantVolume) onToggleInstantVolume();
      }}
    />
    <SegmentedRow
      title={loc.settings.volumeUnitTitle}
      items={[
        { value: 'percent', label: '%' },
        { value: 'db', label: 'dB' },
      ]}
      value={volumeUnit}
      onChange={onSetVolumeUnit}
    />
    {/* How the slider position maps to loudness */}
    <SegmentedRow
      title={loc.settings.volumeCurveTitle}
      description={volumeCurve === 'db-linear' ? loc.settings.volumeCurveDbLinearDesc : loc.settings.volumeCurveCubicDesc}
      items={[
        { value: 'cubic', label: loc.settings.volumeCurveCubic },
        { value: 'db-linear', label: loc.settings.volumeCurveDbLinear },
      ]}
      value={volumeCurve}
      onChange={onSetVolumeCurve}
    />
  </SettingsGroup>
);
