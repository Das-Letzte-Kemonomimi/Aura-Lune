import React from 'react';
import type { Translations } from '../../../i18n';
import { ShieldCheck, AlertTriangle } from '../../ui/icons';
import type { ParametricEqPresetDto, ParametricEqStateDto } from '../../../utils/parametricEqMath';
import { fmt } from '../../../utils/fmt';
import { presetDescription, presetLabel } from '../../../utils/dspPresetLabels';
import { Badge, Button, RangeSlider, Select } from '../../ui';

interface PeqPresetBarProps {
  loc: Translations;
  state: ParametricEqStateDto;
  presets: ParametricEqPresetDto[];
  selectedPresetId: string;
  onSelectPreset: (presetId: string) => void;
  onPreampChange: (preampDb: number) => void;
}

/** The preset, and the preamp with its protection against clipping. */
export const PeqPresetBar: React.FC<PeqPresetBarProps> = ({
  loc,
  state,
  presets,
  selectedPresetId,
  onSelectPreset,
  onPreampChange,
}) => {
  const preamp = state.preamp_db;
  const maxBoost = Math.max(0, ...state.bands.filter((band) => band.enabled).map((band) => band.gain_db));
  const peakDb = preamp + maxBoost;
  const safePreampDb = 0 - maxBoost;
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line bg-black/25 px-6 py-3">
      <div className="flex items-center gap-2 text-ui font-semibold text-fg-secondary">
        {loc.parametricEq.presetLabel}
        <Select
          size="sm"
          aria-label={loc.parametricEq.presetLabel}
          value={selectedPresetId}
          options={[
            { value: '', label: loc.parametricEq.customProfile },
            ...presets.map((p) => ({
              value: p.id,
              label: presetLabel(loc, 'peq', p.id, p.name),
              title: presetDescription(loc, 'peq', p.id, p.description),
            })),
          ]}
          onChange={onSelectPreset}
          className="w-auto"
        />
      </div>

      <div className="flex items-center gap-3.5">
        <div className="flex items-center gap-2">
          <span className="text-ui font-semibold text-fg-secondary">{loc.parametricEq.preamp}:</span>
          <RangeSlider
            aria-label={loc.parametricEq.preamp}
            min={-20}
            max={10}
            step={0.5}
            value={preamp}
            onChange={onPreampChange}
            className="w-25"
          />
          <Badge mono tone={preamp < 0 ? 'cyan' : preamp > 0 ? 'pink' : 'neutral'} className="min-w-16 justify-center">
            {preamp > 0 ? `+${preamp.toFixed(1)}` : preamp.toFixed(1)} dB
          </Badge>
        </div>

        {peakDb > 0.01 ? (
          <Button
            variant="tinted"
            tone="amber"
            size="sm"
            onClick={() => onPreampChange(safePreampDb)}
            title={fmt(loc.parametricEq.clippingRiskTitle, peakDb.toFixed(1), safePreampDb.toFixed(1))}
          >
            <AlertTriangle />
            {fmt(loc.parametricEq.clippingRiskBadge, peakDb.toFixed(1))}
          </Button>
        ) : (
          <Badge tone="green">
            <ShieldCheck size={12} /> {loc.parametricEq.headroomOk}
          </Badge>
        )}
      </div>
    </div>
  );
};
