import React from 'react';
import { SegmentedControl, SliderRow } from '../../../components/ui';
import { ToggleRow } from '../ToggleRow';
import type { Translations } from '../../../i18n';

type CrossfeedPreset = 'Default' | 'ChuMoy' | 'JanMeier' | 'Custom';

export interface CrossfeedOptionProps {
  loc: Translations;
  crossfeedEnabled: boolean;
  crossfeedPreset: CrossfeedPreset;
  crossfeedFcut: number;
  crossfeedFeed: number;
  onSetCrossfeed: (enabled: boolean, preset: CrossfeedPreset, fcut?: number, feed?: number) => void;
}

export const CrossfeedOption: React.FC<CrossfeedOptionProps> = ({
  crossfeedEnabled,
  crossfeedFcut,
  crossfeedFeed,
  crossfeedPreset,
  loc,
  onSetCrossfeed,
}) => {
  const presets: { value: CrossfeedPreset; label: string }[] = [
    { value: 'Default', label: loc.settings.crossfeedPresetDefault },
    { value: 'ChuMoy', label: loc.settings.crossfeedPresetChuMoy },
    { value: 'JanMeier', label: loc.settings.crossfeedPresetJanMeier },
    { value: 'Custom', label: loc.settings.crossfeedPresetCustom },
  ];
  const slidersEnabled = crossfeedEnabled && crossfeedPreset === 'Custom';

  return (
    <ToggleRow
      title={loc.settings.crossfeedTitle}
      description={loc.settings.crossfeedDesc}
      checked={crossfeedEnabled}
      onChange={(on) => onSetCrossfeed(on, crossfeedPreset)}
    >
      {crossfeedEnabled && (
        <div className="flex flex-col gap-3">
          <SegmentedControl
            size="sm"
            label={loc.settings.crossfeedTitle}
            items={presets}
            value={crossfeedPreset}
            onChange={(id) => onSetCrossfeed(crossfeedEnabled, id)}
            className="self-start"
          />

          {/* Frequency and feed sliders (editable with the Custom preset) */}
          <SliderRow
            label={loc.settings.crossfeedFcut}
            min={300}
            max={2000}
            step={25}
            value={crossfeedFcut}
            format={(v) => `${v} Hz`}
            disabled={!slidersEnabled}
            onChange={(v) => onSetCrossfeed(crossfeedEnabled, 'Custom', v, crossfeedFeed)}
          />
          <SliderRow
            label={loc.settings.crossfeedFeed}
            min={10}
            max={150}
            step={5}
            value={crossfeedFeed}
            format={(v) => `${(v / 10).toFixed(1)} dB`}
            disabled={!slidersEnabled}
            onChange={(v) => onSetCrossfeed(crossfeedEnabled, 'Custom', crossfeedFcut, v)}
          />
        </div>
      )}
    </ToggleRow>
  );
};
