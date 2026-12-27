import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type { PlaybackStatus, DspPresetRecord } from '../../types/playback';
import { DSP_ENGINE_NAMES, isDspEngine } from '../../utils/dspEngines';
import { fmt } from '../../utils/fmt';
import type { UseDspManagerOptions } from '../useDspManager';
import type { PersistDspSettings } from './useDspStartup';

interface DspPresetsOptions extends UseDspManagerOptions {
  persistDspSettings: PersistDspSettings;
}

/** Saved DSP presets and the one-click vibes. */
export function useDspPresets({ status, setStatus, showMessage, loc, persistDspSettings }: DspPresetsOptions) {
  const [presets, setPresets] = useState<DspPresetRecord[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [activeDspVibe, setActiveDspVibe] = useState<'nightcore' | 'slowed' | 'vocal' | 'bass' | 'flat' | null>(null);

  const loadPresets = useCallback(async () => {
    try {
      const list = await invoke<DspPresetRecord[]>('list_dsp_presets');
      setPresets(list);
    } catch (e: unknown) {
      console.warn('Failed to load presets:', errorMessage(e));
    }
  }, []);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  // DSP Presets
  const handleSavePreset = useCallback(async () => {
    if (!newPresetName.trim()) {
      showMessage(loc.notifications.dspPresetNamePrompt, true);
      return;
    }
    try {
      await invoke('save_dsp_preset', { name: newPresetName.trim() });
      showMessage(fmt(loc.notifications.dspPresetSavedMsg, newPresetName.trim()));
      setNewPresetName('');
      await loadPresets();
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [newPresetName, loadPresets, showMessage, loc]);

  const handleLoadPreset = useCallback(
    async (preset: DspPresetRecord) => {
      try {
        const res = await invoke<PlaybackStatus>('load_dsp_preset', { preset });
        setStatus(res);
        persistDspSettings(res.engine, res.pitch_semitones, res.tempo_ratio, res.rate_ratio);
        const engine = isDspEngine(preset.engine) ? DSP_ENGINE_NAMES[preset.engine] : preset.engine;
        showMessage(fmt(loc.notifications.dspPresetLoadedMsg, preset.name, engine));
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      }
    },
    [persistDspSettings, setStatus, showMessage, loc]
  );

  // DSP Vibes
  const handleApplyDspVibe = useCallback(
    async (vibe: 'nightcore' | 'slowed' | 'vocal' | 'bass' | 'flat') => {
      try {
        if (activeDspVibe === vibe) {
          setActiveDspVibe(null);
          const flatBands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
          setStatus((prev) => ({
            ...prev,
            engine: 'Bypass',
            tempo_ratio: 1.0,
            pitch_semitones: 0.0,
            rate_ratio: 1.0,
            equalizer_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            equalizer_enabled: false,
          }));
          await invoke('apply_dsp_profile', {
            engine: 'Bypass',
            tempoRatio: 1.0,
            pitchSemitones: 0.0,
            rateRatio: 1.0,
            equalizerBands: flatBands,
            equalizerEnabled: false,
          });
          persistDspSettings('Bypass', 0, 1, 1);
          showMessage(loc.notifications.dspVibeBypass);
          return;
        }

        setActiveDspVibe(vibe);
        let targetTempo = 1.0;
        let targetPitch = 0.0;
        let targetRate = 1.0;
        let bands: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        let msg = '';

        if (vibe === 'nightcore') {
          targetTempo = 1.0;
          targetPitch = 0.0;
          targetRate = 1.25;
          bands = [0, 0, 0, 0, 1.0, 1.5, 2.5, 3.0, 2.5, 2.0];
          msg = loc.notifications.dspVibeNightcore;
        } else if (vibe === 'slowed') {
          targetTempo = 0.85;
          targetPitch = -2.0;
          targetRate = 1.0;
          bands = [4.5, 4.0, 3.0, 1.0, 0, 0, -1.0, -1.5, -2.5, -3.0];
          msg = loc.notifications.dspVibeSlowed;
        } else if (vibe === 'vocal') {
          targetTempo = 1.0;
          targetPitch = 0.0;
          targetRate = 1.0;
          bands = [-2.0, -1.5, -1.0, 0, 1.5, 3.5, 4.0, 3.0, 1.5, 0.5];
          msg = loc.notifications.dspVibeVocal;
        } else if (vibe === 'bass') {
          targetTempo = 1.0;
          targetPitch = 0.0;
          targetRate = 1.0;
          bands = [6.0, 5.5, 3.5, 1.0, 0, 0, 0, 0.5, 1.0, 1.0];
          msg = loc.notifications.dspVibeBass;
        } else if (vibe === 'flat') {
          targetTempo = 1.0;
          targetPitch = 0.0;
          targetRate = 1.0;
          bands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
          msg = loc.notifications.dspPresetFlat;
        }

        const switchesEngineOn = vibe !== 'flat' && status.engine === 'Bypass';
        setStatus((prev) => ({
          ...prev,
          tempo_ratio: targetTempo,
          pitch_semitones: targetPitch,
          rate_ratio: targetRate,
          equalizer_bands: bands,
          equalizer_enabled: true,
          engine: vibe !== 'flat' && prev.engine === 'Bypass' ? 'RubberBand' : prev.engine,
        }));

        // One IPC call instead of six in a row; the UI changes right away (optimistically),
        // and the backend ticker confirms the real state anyway.
        await invoke('apply_dsp_profile', {
          engine: switchesEngineOn ? 'RubberBand' : null,
          tempoRatio: targetTempo,
          pitchSemitones: targetPitch,
          rateRatio: targetRate,
          equalizerBands: bands,
          equalizerEnabled: true,
        });

        persistDspSettings(switchesEngineOn ? 'RubberBand' : status.engine, targetPitch, targetTempo, targetRate);
        showMessage(msg);
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      }
    },
    [activeDspVibe, status.engine, persistDspSettings, setStatus, showMessage, loc]
  );

  return {
    presets,
    setPresets,
    newPresetName,
    setNewPresetName,
    loadPresets,
    activeDspVibe,
    setActiveDspVibe,
    handleSavePreset,
    handleLoadPreset,
    handleApplyDspVibe,
  };
}
