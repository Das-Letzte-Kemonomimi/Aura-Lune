import React, { useState } from 'react';
import type { PlaybackStatus } from '../types/playback';
import type { Translations } from '../i18n';
import { useDspEqualizer } from './dsp/useDspEqualizer';
import { useDspPitchTempo } from './dsp/useDspPitchTempo';
import { useDspPreamp } from './dsp/useDspPreamp';
import { useDspPresets } from './dsp/useDspPresets';
import { useDspStartup } from './dsp/useDspStartup';
import { useReverbSettings } from './dsp/useReverbSettings';

export interface UseDspManagerOptions {
  status: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

export function useDspManager({
  status,
  setStatus,
  showMessage,
  loc,
}: UseDspManagerOptions) {
  const [isDspQuickMenuOpen, setIsDspQuickMenuOpen] = useState<boolean>(false);

  const { persistDspSettings, ...startup } = useDspStartup({ status, showMessage, loc });
  const presets = useDspPresets({ status, setStatus, showMessage, loc, persistDspSettings });
  const { setProfilePreamp, ...preamp } = useDspPreamp({ status, setStatus });
  const equalizer = useDspEqualizer({
    status,
    setStatus,
    showMessage,
    loc,
    preampAuto: preamp.preampAuto,
    setProfilePreamp,
  });
  const pitchTempo = useDspPitchTempo({
    status,
    setStatus,
    showMessage,
    loc,
    persistDspSettings,
    setActiveDspVibe: presets.setActiveDspVibe,
  });
  const reverb = useReverbSettings();

  return {
    ...equalizer,
    ...startup,
    persistDspSettings,
    isDspQuickMenuOpen,
    setIsDspQuickMenuOpen,
    ...presets,
    ...reverb,
    ...pitchTempo,
    ...preamp,
  };
}
