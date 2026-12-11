import React from 'react';
import { Cpu } from '../../components/ui/icons';
import { Select, SettingRow, SettingsGroup } from '../../components/ui';
import { type DspEngineType } from '../../types/player';
import { CrossfeedOption } from './audio/CrossfeedOption';
import { DspBlockSizeOption } from './audio/DspBlockSizeOption';
import { OutputBufferOption } from './audio/OutputBufferOption';
import type { AudioSettingsProps } from './audio/audioSettingsProps';
import { SettingsPage } from './SettingsPage';
import { ToggleRow } from './ToggleRow';

export type EngineSettingsViewProps = Pick<
  AudioSettingsProps,
  | 'loc'
  | 'dspAutoStartup'
  | 'onToggleDspAutoStartup'
  | 'dspDefaultEngine'
  | 'onSetDefaultDspEngine'
  | 'audioBufferMs'
  | 'onSetAudioBuffer'
  | 'dspBlockSize'
  | 'onSetDspBlockSize'
  | 'crossfeedEnabled'
  | 'crossfeedPreset'
  | 'crossfeedFcut'
  | 'crossfeedFeed'
  | 'onSetCrossfeed'
>;

/** Engine: output buffer, DSP block size and start-up engine, crossfeed. */
export const EngineSettingsView: React.FC<EngineSettingsViewProps> = (props) => {
  const { loc, dspAutoStartup, onToggleDspAutoStartup, dspDefaultEngine, onSetDefaultDspEngine } = props;

  return (
    <SettingsPage title={loc.settings.nav.engine} icon={<Cpu />} tone="green">
      <SettingsGroup label={loc.settings.group.engine}>
        {/* Audio output buffer (PipeWire / ALSA) */}
        <OutputBufferOption {...props} />

        {/* DSP processor block size */}
        <DspBlockSizeOption {...props} />

        {/* Remember the DSP settings at app start-up */}
        <ToggleRow
          title={loc.dsp.dspAutostart}
          description={loc.dsp.bypassActiveNotice}
          checked={dspAutoStartup}
          onChange={onToggleDspAutoStartup}
        />

        {/* Default DSP engine at start-up */}
        <SettingRow
          compact
          title={loc.settings.dspStartupTitle}
          description={loc.settings.dspStartupDesc}
          control={
            <Select<DspEngineType>
              aria-label={loc.settings.dspStartupTitle}
              value={dspDefaultEngine}
              options={[
                { value: 'Bypass', label: loc.settings.dspEngineDirectBypass },
                { value: 'RubberBand', label: 'Rubber Band (Hi-Fi R3)' },
                { value: 'SoundTouch', label: loc.settings.dspEngineSoundTouch },
              ]}
              onChange={onSetDefaultDspEngine}
              align="end"
              className="w-auto"
            />
          }
        />

        {/* Bauer crossfeed filter (bs2b) for headphones */}
        <CrossfeedOption {...props} />
      </SettingsGroup>
    </SettingsPage>
  );
};
