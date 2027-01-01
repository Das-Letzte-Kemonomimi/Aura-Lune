import { useEffect, useState } from 'react';
import { invoke, logFailure } from '../../api/ipc';
import { FLAT_EQ_BANDS } from '../../types/equalizer';
import type { PlaybackStatus, DspPresetRecord } from '../../types/playback';
import { DSP_ENGINE_NAMES, isDspEngine } from '../../utils/dspEngines';
import { fmt } from '../../utils/fmt';
import { useAttempt } from '../useAttempt';
import type { UseDspManagerOptions } from '../useDspManager';
import { useStableCallback } from '../useStableCallback';
import type { PersistDspSettings } from './useDspStartup';

interface DspPresetsOptions extends UseDspManagerOptions {
  persistDspSettings: PersistDspSettings;
}

const VIBES = {
  nightcore: {
    tempo: 1,
    pitch: 0,
    rate: 1.25,
    bands: [0, 0, 0, 0, 1.0, 1.5, 2.5, 3.0, 2.5, 2.0],
    message: 'dspVibeNightcore',
  },
  slowed: {
    tempo: 0.85,
    pitch: -2,
    rate: 1,
    bands: [4.5, 4.0, 3.0, 1.0, 0, 0, -1.0, -1.5, -2.5, -3.0],
    message: 'dspVibeSlowed',
  },
  vocal: {
    tempo: 1,
    pitch: 0,
    rate: 1,
    bands: [-2.0, -1.5, -1.0, 0, 1.5, 3.5, 4.0, 3.0, 1.5, 0.5],
    message: 'dspVibeVocal',
  },
  bass: { tempo: 1, pitch: 0, rate: 1, bands: [6.0, 5.5, 3.5, 1.0, 0, 0, 0, 0.5, 1.0, 1.0], message: 'dspVibeBass' },
  flat: { tempo: 1, pitch: 0, rate: 1, bands: FLAT_EQ_BANDS, message: 'dspPresetFlat' },
} as const;

type DspVibe = keyof typeof VIBES;

/** Saved DSP presets and the one-click vibes. */
export function useDspPresets({ status, setStatus, showMessage, loc, persistDspSettings }: DspPresetsOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const [presets, setPresets] = useState<DspPresetRecord[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [activeDspVibe, setActiveDspVibe] = useState<DspVibe | null>(null);

  const loadPresets = useStableCallback(() =>
    invoke<DspPresetRecord[]>('list_dsp_presets').then(setPresets).catch(logFailure('Failed to load presets')),
  );

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const handleSavePreset = useStableCallback(async () => {
    const name = newPresetName.trim();
    if (!name) {
      showMessage(loc.notifications.dspPresetNamePrompt, true);
      return;
    }
    await attempt(async () => {
      await invoke('save_dsp_preset', { name });
      showMessage(fmt(loc.notifications.dspPresetSavedMsg, name));
      setNewPresetName('');
      await loadPresets();
    });
  });

  const handleLoadPreset = useStableCallback(async (preset: DspPresetRecord) => {
    await attempt(async () => {
      const res = await invoke<PlaybackStatus>('load_dsp_preset', { preset });
      setActiveDspVibe(null);
      setStatus(res);
      persistDspSettings(res);
      const engine = isDspEngine(preset.engine) ? DSP_ENGINE_NAMES[preset.engine] : preset.engine;
      showMessage(fmt(loc.notifications.dspPresetLoadedMsg, preset.name, engine));
    });
  });

  /** Applies a vibe; the one that is already on is switched off, back to the plain sound. */
  const handleApplyDspVibe = useStableCallback(async (vibe: DspVibe) => {
    const switchesOff = activeDspVibe === vibe;
    const { tempo, pitch, rate, bands, message } = VIBES[switchesOff ? 'flat' : vibe];
    const needsEngine = vibe !== 'flat' && status.engine === 'Bypass';
    const engine = switchesOff ? 'Bypass' : needsEngine ? 'RubberBand' : status.engine;
    const sound = {
      engine,
      tempo_ratio: tempo,
      pitch_semitones: pitch,
      rate_ratio: rate,
      equalizer_bands: [...bands],
      equalizer_enabled: !switchesOff,
    };

    setActiveDspVibe(switchesOff ? null : vibe);
    setStatus((prev) => ({ ...prev, ...sound }));
    await attempt(async () => {
      // One IPC call instead of six in a row; the UI changes right away (optimistically),
      // and the backend ticker confirms the real state anyway.
      await invoke('apply_dsp_profile', {
        engine: switchesOff || needsEngine ? engine : null,
        tempoRatio: tempo,
        pitchSemitones: pitch,
        rateRatio: rate,
        equalizerBands: bands,
        equalizerEnabled: !switchesOff,
      });
      persistDspSettings({ ...status, ...sound });
      showMessage(loc.notifications[switchesOff ? 'dspVibeBypass' : message]);
    });
  });

  return {
    presets,
    newPresetName,
    setNewPresetName,
    activeDspVibe,
    setActiveDspVibe,
    handleSavePreset,
    handleLoadPreset,
    handleApplyDspVibe,
  };
}
