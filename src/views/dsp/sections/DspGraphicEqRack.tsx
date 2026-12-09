import React from 'react';
import { Activity, Headphones, Power, Sliders } from '../../../components/ui/icons';
import type { PlaybackStatus } from '../../../types/player';
import type { DspStudioViewProps } from '../DspStudioView';
import { ToggleSwitch } from '../../../components';
import {
  Button,
  Card,
  Chip,
  SectionHeader,
  StatusDot,
} from '../../../components/ui';
import { GraphicEqCurve } from '../../../components/eq/GraphicEqCurve';
import { EqPresetPicker } from './graphic-eq/EqPresetPicker';
import { GraphicEqFaders } from './graphic-eq/GraphicEqFaders';

const EMPTY_BANDS: readonly number[] = [];

export type DspGraphicEqRackProps = Pick<
  DspStudioViewProps,
  | 'loc'
  | 'selectedEqPreset'
  | 'eqPresets'
  | 'handleApplyEqPreset'
  | 'handleResetEq'
  | 'setIsAutoEqOpen'
  | 'setIsParametricEqOpen'
  | 'setIsDynamicsStudioOpen'
  | 'handleEqToggle'
  | 'handleToggleEqAutoStartup'
  | 'eqAutoStartup'
  | 'handleEqBandChange'
> & {
  status: PlaybackStatus;
};

export const DspGraphicEqRack: React.FC<DspGraphicEqRackProps> = ({
  eqAutoStartup,
  eqPresets,
  handleApplyEqPreset,
  handleEqBandChange,
  handleEqToggle,
  handleResetEq,
  handleToggleEqAutoStartup,
  loc,
  selectedEqPreset,
  setIsAutoEqOpen,
  setIsDynamicsStudioOpen,
  setIsParametricEqOpen,
  status,
}) => {
  const bands = status.equalizer_bands ?? EMPTY_BANDS;
  const dynamicsOn = status.compressor_enabled || status.saturator_enabled;

  return (
    <Card highlight={Boolean(status.equalizer_enabled) && 'pink'} className="min-w-0 flex-1" data-testid="dsp-eq-card">
      <SectionHeader
        icon={<Sliders size={18} />}
        tone="pink"
        title={loc.dsp.equalizer}
        description={loc.dsp.eqDesc}
        actions={<ToggleSwitch checked={Boolean(status.equalizer_enabled)} onChange={handleEqToggle} label={loc.dsp.equalizer} />}
      />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <EqPresetPicker
          loc={loc}
          presets={eqPresets}
          selectedId={selectedEqPreset}
          currentBands={bands}
          onSelect={handleApplyEqPreset}
        />

        <Button size="sm" onClick={handleResetEq}>
          {loc.dsp.reset} (0 dB)
        </Button>

        {/* AutoEQ headphone profile database */}
        <Button
          variant="tinted"
          tone="cyan"
          size="sm"
          onClick={() => setIsAutoEqOpen(true)}
          title={loc.dsp.autoEqHarmanTooltip}
        >
          <Headphones /> AutoEQ
        </Button>

        {/* Multi-band parametric equalizer; the dot shows it is processing */}
        <Button
          variant="tinted"
          tone="purple"
          size="sm"
          onClick={() => setIsParametricEqOpen(true)}
          title={loc.parametricEq.subtitle}
        >
          <Sliders /> {loc.dsp.peqStudioBtn}
          {status.parametric_eq_enabled && <StatusDot tone="purple" />}
        </Button>

        {/* Dynamics & tube studio (compressor / saturator) */}
        <Button
          variant="tinted"
          tone="pink"
          size="sm"
          onClick={() => setIsDynamicsStudioOpen(true)}
          title={loc.dsp.dynamicsStudioTooltip}
        >
          <Activity /> {loc.dsp.dynamicsStudioBtn}
          {dynamicsOn && <StatusDot tone="pink" />}
        </Button>

        <Chip pressed={eqAutoStartup} tone="green" onClick={handleToggleEqAutoStartup} title={loc.dsp.eqAutostart}>
          <Power /> {loc.dsp.eqAutostartShort}
        </Chip>
      </div>

      <GraphicEqCurve
        className="mt-4"
        bands={bands}
        enabled={Boolean(status.equalizer_enabled)}
        label={loc.dsp.eqCurveLabel}
      />

      {/* 10 bands; the preamp sits beside this card in its own auto-width rack */}
      <GraphicEqFaders className="mt-4" bands={bands} onBandChange={handleEqBandChange} />
    </Card>
  );
};
