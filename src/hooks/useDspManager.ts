import type React from 'react';
import type { PlaybackStatus } from '../types/playback';
import { useDspEqualizer } from './dsp/useDspEqualizer';
import { useDspPitchTempo } from './dsp/useDspPitchTempo';
import { useDspPreamp } from './dsp/useDspPreamp';
import { useDspPresets } from './dsp/useDspPresets';
import { useDspStartup } from './dsp/useDspStartup';
import { useReverbSettings } from './dsp/useReverbSettings';
import type { Messenger } from './useAttempt';

export interface UseDspManagerOptions extends Messenger {
  status: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
}

export function useDspManager(options: UseDspManagerOptions) {
  const startup = useDspStartup(options);
  const { persistDspSettings } = startup;
  const presets = useDspPresets({ ...options, persistDspSettings });
  const { setProfilePreamp, ...preamp } = useDspPreamp(options);
  const equalizer = useDspEqualizer({ ...options, preampAuto: preamp.preampAuto, setProfilePreamp });
  const pitchTempo = useDspPitchTempo({ ...options, persistDspSettings, setActiveDspVibe: presets.setActiveDspVibe });

  return { ...equalizer, ...startup, ...presets, ...useReverbSettings(), ...pitchTempo, ...preamp };
}
