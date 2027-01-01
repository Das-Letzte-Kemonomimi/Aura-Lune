import React from 'react';
import { Cpu } from '../../components/ui/icons';
import { SettingsGroup } from '../../components/ui';
import type { DspEngineType } from '../../types/player';
import { DSP_ENGINE_NAMES } from '../../utils/dspEngines';
import { CrossfeedOption, type CrossfeedOptionProps } from './audio/CrossfeedOption';
import { DspBlockSizeOption, type DspBlockSizeOptionProps } from './audio/DspBlockSizeOption';
import { OutputBufferOption, type OutputBufferOptionProps } from './audio/OutputBufferOption';
import { SelectRow } from './ChoiceRow';
import { SettingsPage } from './SettingsPage';
import { ToggleRow } from './ToggleRow';

export interface EngineSettingsViewProps
  extends OutputBufferOptionProps, DspBlockSizeOptionProps, CrossfeedOptionProps {
  eqAutoStartup: boolean;
  onToggleEqAutoStartup: () => void;
  dspAutoStartup: boolean;
  onToggleDspAutoStartup: () => void;
  dspDefaultEngine: DspEngineType;
  onSetDefaultDspEngine: (engine: DspEngineType) => void;
}

/** Engine: output buffer, DSP block size and start-up engine, crossfeed. */
export const EngineSettingsView: React.FC<EngineSettingsViewProps> = (props) => {
  const { loc } = props;

  return (
    <SettingsPage title={loc.settings.nav.engine} icon={<Cpu />}>
      <SettingsGroup label={loc.settings.group.engine}>
        <OutputBufferOption {...props} />
        <DspBlockSizeOption {...props} />
        <ToggleRow title={loc.dsp.dspAutostart} checked={props.dspAutoStartup} onChange={props.onToggleDspAutoStartup} />
        <ToggleRow title={loc.dsp.eqAutostart} checked={props.eqAutoStartup} onChange={props.onToggleEqAutoStartup} />
        <SelectRow
          title={loc.settings.dspStartupTitle}
          value={props.dspDefaultEngine}
          options={[
            { value: 'Bypass', label: loc.settings.dspEngineDirectBypass },
            { value: 'RubberBand', label: DSP_ENGINE_NAMES.RubberBand },
            { value: 'RubberBandR3', label: DSP_ENGINE_NAMES.RubberBandR3 },
            { value: 'SoundTouch', label: loc.settings.dspEngineSoundTouch },
          ]}
          onChange={props.onSetDefaultDspEngine}
        />
        {/* Bauer crossfeed filter (bs2b) for headphones */}
        <CrossfeedOption {...props} />
      </SettingsGroup>
    </SettingsPage>
  );
};
