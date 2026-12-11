import React, { useState, useEffect, useRef, useCallback } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { getSetting, setSetting } from '../api/settings';
import { dspSettingsOf, type DspSettings } from '../utils/practiceMode';
import type { PlaybackStatus, DspPresetRecord } from '../types/playback';
import type { EqualizerPreset } from '../types/equalizer';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { CUSTOM_EQ_PRESET_ID, FLAT_EQ_PRESET_ID, presetLabel } from '../utils/dspPresetLabels';
import { autoPreampDb, clampPreampDb, parseFiniteSetting } from '../utils/preamp';

export interface UseDspManagerOptions {
  status: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/** Saves the DSP parameters restored at app start-up (the `dsp_saved_settings` setting). */
function saveDspStartupSettings({ engine, pitchSemitones, tempoRatio, rateRatio }: DspSettings) {
  return setSetting(
    'dsp_saved_settings',
    JSON.stringify({ engine, pitch_semitones: pitchSemitones, tempo_ratio: tempoRatio, rate_ratio: rateRatio }),
  );
}

/** The gallery card of an applied AutoEQ profile. No locale key matches its id, so the name shows as given. */
function autoEqPreset(profileName: string, bands: number[], preampDb: number): EqualizerPreset {
  return {
    id: `autoeq:${profileName}`,
    name: `🎧 ${profileName} (AutoEQ)`,
    category: 'autoeq',
    bands,
    preampDb,
  };
}

export function useDspManager({
  status,
  setStatus,
  showMessage,
  loc,
}: UseDspManagerOptions) {
  // 1. Equalizer State & Menu
  const [eqPresets, setEqPresets] = useState<EqualizerPreset[]>([]);
  const [selectedEqPreset, setSelectedEqPreset] = useState<string>(FLAT_EQ_PRESET_ID);
  const [isEqPresetMenuOpen, setIsEqPresetMenuOpen] = useState<boolean>(false);

  // 2. DSP Engine Settings & Preferences
  const [dspAutoStartup, setDspAutoStartup] = useState<boolean>(false);
  const [dspDefaultEngine, setDspDefaultEngine] = useState<'Bypass' | 'RubberBand' | 'SoundTouch'>('Bypass');
  const [audioBufferMs, setAudioBufferMs] = useState<number>(600);
  const [dspBlockSize, setDspBlockSize] = useState<number>(2048);
  const [isDspQuickMenuOpen, setIsDspQuickMenuOpen] = useState<boolean>(false);
  const dspAutoStartupRef = useRef<boolean>(false);
  const lastActiveDspEngineRef = useRef<'RubberBand' | 'SoundTouch'>('RubberBand');
  const dspSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Set by practice mode while it changes the sound for a while, see `usePracticeMode`.
  const ownDspRef = useRef<((playing: DspSettings) => DspSettings) | null>(null);
  /** The settings that may be saved: without whatever is only temporary. */
  const ownDsp = useCallback((playing: DspSettings) => ownDspRef.current?.(playing) ?? playing, []);

  // 2b. Always-on preamp (independent of the EQs) and the graphic EQ Auto preamp
  const [preampDb, setPreampDb] = useState<number>(0);
  const [preampAuto, setPreampAuto] = useState<boolean>(false);
  // The preamp a device's sound profile came with, and the bands it came with.
  const [profilePreamp, setProfilePreamp] = useState<{ bands: string; db: number } | null>(null);
  const preampSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 3. DSP Vibes & Presets
  const [presets, setPresets] = useState<DspPresetRecord[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [activeDspVibe, setActiveDspVibe] = useState<'nightcore' | 'slowed' | 'vocal' | 'bass' | 'flat' | null>(null);

  // 4. Freeverb Reverb State
  const [reverbEnabled, setReverbEnabled] = useState<boolean>(false);
  const [reverbRoomSize, setReverbRoomSize] = useState<number>(0.5);
  const [reverbDamping, setReverbDamping] = useState<number>(0.5);
  const [reverbWidth, setReverbWidth] = useState<number>(1.0);
  const [reverbLevel, setReverbLevel] = useState<number>(0.2);

  // Throttling refs for real-time slider drag
  const pitchThrottleRef = useRef<{ timer: number | null; lastVal: number | null }>({ timer: null, lastVal: null });
  const tempoThrottleRef = useRef<{ timer: number | null; lastVal: number | null }>({ timer: null, lastVal: null });
  const rateThrottleRef = useRef<{ timer: number | null; lastVal: number | null }>({ timer: null, lastVal: null });

  // Load DSP presets and initial settings on mount
  const loadPresets = useCallback(async () => {
    try {
      const list = await invoke<DspPresetRecord[]>('list_dsp_presets');
      setPresets(list);
    } catch (e: unknown) {
      console.warn('Failed to load presets:', errorMessage(e));
    }
  }, []);

  useEffect(() => {
    loadPresets();
    invoke<EqualizerPreset[]>('get_equalizer_presets')
      // AutoEQ cards may already be there (a restored sound profile): keep them.
      .then((presets) => setEqPresets((prev) => [...(presets ?? []), ...prev.filter((p) => p.category === 'autoeq')]))
      .catch((err: unknown) => console.warn('Failed to fetch EQ presets:', errorMessage(err)));

    getSetting('dsp_restore_on_startup')
      .then((val) => {
        const enabled = val === 'true';
        setDspAutoStartup(enabled);
        dspAutoStartupRef.current = enabled;
      })
      .catch((e: unknown) => console.warn('Failed to read dsp_restore_on_startup:', errorMessage(e)));

    getSetting('dsp_default_engine')
      .then((val) => {
        if (val === 'RubberBand' || val === 'SoundTouch' || val === 'Bypass') {
          setDspDefaultEngine(val);
        }
      })
      .catch((e: unknown) => console.warn('Failed to read dsp_default_engine:', errorMessage(e)));

    invoke<number>('get_audio_buffer_duration_ms')
      .then((val) => {
        if (typeof val === 'number' && val > 0) {
          setAudioBufferMs(val);
        }
      })
      .catch((e: unknown) => console.warn('Failed to read get_audio_buffer_duration_ms:', errorMessage(e)));

    invoke<number>('get_dsp_block_size')
      .then((val) => {
        if (typeof val === 'number' && val > 0) {
          setDspBlockSize(val);
        }
      })
      .catch((e: unknown) => console.warn('Failed to read get_dsp_block_size:', errorMessage(e)));

    // The engine value is re-applied by useAppBootstrap; this only restores the controls.
    getSetting('preamp_db')
      .then((val) => setPreampDb(clampPreampDb(parseFiniteSetting(val, 0))))
      .catch((e: unknown) => console.warn('Failed to read preamp_db:', errorMessage(e)));

    getSetting('preamp_auto')
      .then((val) => setPreampAuto(val === 'true'))
      .catch((e: unknown) => console.warn('Failed to read preamp_auto:', errorMessage(e)));
  }, [loadPresets]);

  useEffect(() => {
    const pitchRef = pitchThrottleRef;
    const tempoRef = tempoThrottleRef;
    const rateRef = rateThrottleRef;
    return () => {
      if (dspSaveTimeoutRef.current) clearTimeout(dspSaveTimeoutRef.current);
      if (preampSaveTimeoutRef.current) clearTimeout(preampSaveTimeoutRef.current);
      if (pitchRef.current.timer !== null) clearTimeout(pitchRef.current.timer);
      if (tempoRef.current.timer !== null) clearTimeout(tempoRef.current.timer);
      if (rateRef.current.timer !== null) clearTimeout(rateRef.current.timer);
    };
  }, []);

  // Persist DSP settings debounced
  const persistDspSettings = useCallback((engine: DspSettings['engine'], pitch: number, tempo: number, rate: number) => {
    if (!dspAutoStartupRef.current) return;
    const own = ownDsp({ engine, pitchSemitones: pitch, tempoRatio: tempo, rateRatio: rate });
    if (dspSaveTimeoutRef.current) {
      clearTimeout(dspSaveTimeoutRef.current);
    }
    dspSaveTimeoutRef.current = setTimeout(async () => {
      try {
        await saveDspStartupSettings(own);
      } catch (err: unknown) {
        console.warn('Failed to save the DSP start-up settings:', errorMessage(err));
      }
    }, 250);
  }, [ownDsp]);

  // Handlers for real-time DSP pitch, tempo, and rate
  const handlePitchChange = useCallback(
    (semitones: number) => {
      setActiveDspVibe(null);
      setStatus((prev) => ({ ...prev, pitch_semitones: semitones }));
      persistDspSettings(status.engine, semitones, status.tempo_ratio ?? 1.0, status.rate_ratio ?? 1.0);

      pitchThrottleRef.current.lastVal = semitones;
      if (pitchThrottleRef.current.timer === null) {
        invoke('set_pitch', { semitones }).catch((e: unknown) => {
          showMessage(`${loc.common.errorPrefix} ${e}`, true);
        });

        pitchThrottleRef.current.timer = window.setTimeout(() => {
          pitchThrottleRef.current.timer = null;
          const finalVal = pitchThrottleRef.current.lastVal;
          if (finalVal !== null && finalVal !== semitones) {
            invoke('set_pitch', { semitones: finalVal }).catch((e: unknown) => {
              showMessage(`${loc.common.errorPrefix} ${e}`, true);
            });
          }
        }, 35);
      }
    },
    [status.engine, status.tempo_ratio, status.rate_ratio, persistDspSettings, setStatus, showMessage, loc]
  );

  const handleTempoChange = useCallback(
    (tempoRatio: number) => {
      setActiveDspVibe(null);
      setStatus((prev) => ({ ...prev, tempo_ratio: tempoRatio }));
      persistDspSettings(status.engine, status.pitch_semitones ?? 0.0, tempoRatio, status.rate_ratio ?? 1.0);

      tempoThrottleRef.current.lastVal = tempoRatio;
      if (tempoThrottleRef.current.timer === null) {
        invoke('set_tempo', { tempoRatio }).catch((e: unknown) => {
          showMessage(`${loc.common.errorPrefix} ${e}`, true);
        });

        tempoThrottleRef.current.timer = window.setTimeout(() => {
          tempoThrottleRef.current.timer = null;
          const finalVal = tempoThrottleRef.current.lastVal;
          if (finalVal !== null && finalVal !== tempoRatio) {
            invoke('set_tempo', { tempoRatio: finalVal }).catch((e: unknown) => {
              showMessage(`${loc.common.errorPrefix} ${e}`, true);
            });
          }
        }, 35);
      }
    },
    [status.engine, status.pitch_semitones, status.rate_ratio, persistDspSettings, setStatus, showMessage, loc]
  );

  const handleRateChange = useCallback(
    (rateRatio: number) => {
      setActiveDspVibe(null);
      setStatus((prev) => ({ ...prev, rate_ratio: rateRatio }));
      persistDspSettings(status.engine, status.pitch_semitones ?? 0.0, status.tempo_ratio ?? 1.0, rateRatio);

      rateThrottleRef.current.lastVal = rateRatio;
      if (rateThrottleRef.current.timer === null) {
        invoke('set_rate', { rateRatio }).catch((e: unknown) => {
          showMessage(`${loc.common.errorPrefix} ${e}`, true);
        });

        rateThrottleRef.current.timer = window.setTimeout(() => {
          rateThrottleRef.current.timer = null;
          const finalVal = rateThrottleRef.current.lastVal;
          if (finalVal !== null && finalVal !== rateRatio) {
            invoke('set_rate', { rateRatio: finalVal }).catch((e: unknown) => {
              showMessage(`${loc.common.errorPrefix} ${e}`, true);
            });
          }
        }, 35);
      }
    },
    [status.engine, status.pitch_semitones, status.tempo_ratio, persistDspSettings, setStatus, showMessage, loc]
  );

  const handleResetDsp = useCallback(async () => {
    try {
      setActiveDspVibe('flat');
      const res = await invoke<PlaybackStatus>('reset_dsp');
      setStatus(res);
      persistDspSettings(res.engine, res.pitch_semitones, res.tempo_ratio, res.rate_ratio);
      showMessage(loc.notifications.dspResetDefaultsMsg);
      return true;
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${e}`, true);
      return false;
    }
  }, [persistDspSettings, setStatus, showMessage, loc]);

  const handleEngineChange = useCallback(
    async (engine: 'Bypass' | 'RubberBand' | 'SoundTouch') => {
      if (engine !== 'Bypass') {
        lastActiveDspEngineRef.current = engine;
      }
      try {
        const res = await invoke<PlaybackStatus>('set_dsp_engine', { engine });
        setStatus(res);
        persistDspSettings(engine, res.pitch_semitones, res.tempo_ratio, res.rate_ratio);
        showMessage(fmt(loc.notifications.dspEngineSwitchedMsg, res.capabilities?.name ?? engine));
        return true;
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${e}`, true);
        return false;
      }
    },
    [persistDspSettings, setStatus, showMessage, loc]
  );

  const handleCycleDspEngine = useCallback(async () => {
    const engines: ('Bypass' | 'RubberBand' | 'SoundTouch')[] = ['Bypass', 'RubberBand', 'SoundTouch'];
    const curIdx = engines.indexOf(status.engine);
    const nextEngine = engines[(curIdx + 1) % engines.length];
    await handleEngineChange(nextEngine);
  }, [status.engine, handleEngineChange]);

  const handleRestoreOriginalTrack = useCallback(async () => {
    try {
      await invoke('restore_original_track');
      showMessage(loc.notifications.restoredOriginalTrack);
      return true;
    } catch (err: unknown) {
      showMessage(fmt(loc.notifications.restoreOriginalTrackError, errorMessage(err)), true);
      return false;
    }
  }, [showMessage, loc]);

  // DSP Auto Startup Configuration
  const handleToggleDspAutoStartup = useCallback(async () => {
    const newVal = !dspAutoStartup;
    setDspAutoStartup(newVal);
    dspAutoStartupRef.current = newVal;
    try {
      await setSetting('dsp_restore_on_startup', newVal ? 'true' : 'false');
      if (newVal) {
        const own = ownDsp(dspSettingsOf(status));
        await setSetting('dsp_default_engine', own.engine);
        await saveDspStartupSettings(own);
        setDspDefaultEngine(own.engine);
        showMessage(loc.notifications.dspAutostartOn);
      } else {
        showMessage(loc.notifications.dspAutostartOff);
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${e}`, true);
    }
  }, [dspAutoStartup, status, ownDsp, showMessage, loc]);

  const handleSetDefaultDspEngine = useCallback(
    async (eng: 'Bypass' | 'RubberBand' | 'SoundTouch') => {
      setDspDefaultEngine(eng);
      try {
        await setSetting('dsp_default_engine', eng);
        showMessage(
          fmt(loc.notifications.dspStartupEngineSaved, eng === 'Bypass' ? 'Direct Bypass' : eng)
        );
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${e}`, true);
      }
    },
    [showMessage, loc]
  );

  const handleSetAudioBuffer = useCallback(
    async (val: number) => {
      const clamped = Math.max(50, Math.min(4000, Math.round(val)));
      setAudioBufferMs(clamped);
      try {
        await invoke('set_audio_buffer_duration_ms', { bufferMs: clamped });
        showMessage(
          fmt(loc.notifications.audioBufferSet, String(clamped), clamped === 600 ? ' (default)' : '')
        );
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${e}`, true);
      }
    },
    [showMessage, loc]
  );

  const handleSetDspBlockSize = useCallback(
    async (size: number) => {
      const clamped = Math.max(256, Math.min(16384, Math.round(size)));
      setDspBlockSize(clamped);
      try {
        await invoke('set_dsp_block_size', { blockSize: clamped });
        showMessage(
          fmt(loc.notifications.dspBlockSizeSet, String(clamped), clamped === 2048 ? ' (default)' : '')
        );
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${e}`, true);
      }
    },
    [showMessage, loc]
  );

  const handleSaveDspStartupDefault = useCallback(async () => {
    try {
      const own = ownDsp(dspSettingsOf(status));
      await setSetting('dsp_restore_on_startup', 'true');
      await setSetting('dsp_default_engine', own.engine);
      await saveDspStartupSettings(own);
      setDspDefaultEngine(own.engine);
      setDspAutoStartup(true);
      dspAutoStartupRef.current = true;
      showMessage(`${loc.notifications.dspSavedAsStartup} (${own.engine})`);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${e}`, true);
    }
  }, [status, ownDsp, showMessage, loc]);

  // DSP Presets
  const handleSavePreset = useCallback(async () => {
    if (!newPresetName.trim()) {
      showMessage(loc.notifications.dspPresetNamePrompt, true);
      return;
    }
    try {
      await invoke('save_dsp_preset', { name: newPresetName.trim() });
      showMessage(`Saved preset '${newPresetName.trim()}' in the SQLite database`);
      setNewPresetName('');
      await loadPresets();
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${e}`, true);
    }
  }, [newPresetName, loadPresets, showMessage, loc]);

  const handleLoadPreset = useCallback(
    async (preset: DspPresetRecord) => {
      try {
        const res = await invoke<PlaybackStatus>('load_dsp_preset', { preset });
        setStatus(res);
        showMessage(fmt(loc.notifications.dspPresetLoadedMsg, preset.name, preset.engine));
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${e}`, true);
      }
    },
    [setStatus, showMessage, loc]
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
          engine: vibe !== 'flat' && status.engine === 'Bypass' ? 'RubberBand' : null,
          tempoRatio: targetTempo,
          pitchSemitones: targetPitch,
          rateRatio: targetRate,
          equalizerBands: bands,
          equalizerEnabled: true,
        });

        showMessage(msg);
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${e}`, true);
      }
    },
    [activeDspVibe, status.engine, setStatus, showMessage, loc]
  );

  // Equalizer Handlers
  const handleEqBandChange = useCallback(
    async (bandIndex: number, gainDb: number) => {
      // Move the fader first: waiting for the backend would make it snap back while dragging.
      setStatus((prev) => {
        const newBands = [...(prev.equalizer_bands || [0, 0, 0, 0, 0, 0, 0, 0, 0, 0])];
        newBands[bandIndex] = gainDb;
        // A band edit never flips the EQ switch: only the user's toggle enables it.
        return { ...prev, equalizer_bands: newBands };
      });
      setSelectedEqPreset(CUSTOM_EQ_PRESET_ID);
      try {
        await invoke('set_equalizer_band', { band: bandIndex, gainDb });
      } catch (e: unknown) {
        console.error('Failed to change the EQ band:', errorMessage(e));
      }
    },
    [setStatus]
  );

  const handleEqToggle = useCallback(async () => {
    const newEnabled = !status.equalizer_enabled;
    try {
      await invoke('set_equalizer_enabled', { enabled: newEnabled });
      setStatus((prev) => ({ ...prev, equalizer_enabled: newEnabled }));
      showMessage(newEnabled ? loc.notifications.eqEnabledMsg : loc.notifications.eqDisabledMsg);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [status.equalizer_enabled, setStatus, showMessage, loc]);

  const handleApplyEqPreset = useCallback(
    async (presetId: string) => {
      const preset = eqPresets.find((p) => p.id === presetId);
      // The presets may not be loaded yet; Flat is always available.
      const targetBands =
        preset?.bands ?? (presetId === FLAT_EQ_PRESET_ID ? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] : null);
      if (!targetBands) return;

      setSelectedEqPreset(presetId);
      setIsEqPresetMenuOpen(false);

      try {
        await invoke('set_equalizer_params', { enabled: Boolean(status.equalizer_enabled), bands: targetBands });
        await invoke('set_equalizer_bands', { bands: targetBands }).catch((e: unknown) =>
          console.warn('Failed to mirror EQ bands:', errorMessage(e))
        );
        // The bands come with their own preamp (an AutoEQ profile's cut, otherwise none); with Auto
        // preamp on, the effect below sets it from the bands instead.
        if (!preampAuto) {
          await invoke('set_equalizer_preamp', { preampDb: preset?.preampDb ?? 0 }).catch((e: unknown) =>
            console.warn('Failed to set the EQ preamp for the preset:', errorMessage(e))
          );
        }
        setStatus((prev) => ({ ...prev, equalizer_bands: [...targetBands] }));
        showMessage(fmt(loc.notifications.eqAppliedPreset, presetLabel(loc, 'eq', presetId, preset?.name ?? presetId)));
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      }
    },
    [eqPresets, preampAuto, status.equalizer_enabled, setStatus, showMessage, loc]
  );

  const handleResetEq = useCallback(async () => {
    const flatBands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    try {
      await invoke('set_equalizer_params', { enabled: Boolean(status.equalizer_enabled), bands: flatBands });
      await invoke('set_equalizer_bands', { bands: flatBands }).catch((e: unknown) =>
        console.warn('Failed to reset EQ bands:', errorMessage(e))
      );
      await invoke('set_equalizer_preamp', { preampDb: 0.0 }).catch((e: unknown) =>
        console.warn('Failed to reset EQ preamp:', errorMessage(e))
      );
      setSelectedEqPreset(FLAT_EQ_PRESET_ID);
      setIsEqPresetMenuOpen(false);
      setStatus((prev) => ({ ...prev, equalizer_bands: flatBands }));
      showMessage(loc.notifications.dspPresetFlat);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [status.equalizer_enabled, setStatus, showMessage, loc]);

  const handleApplyAutoEqProfile = useCallback(
    async (bands: number[], preampDb: number, profileName: string): Promise<boolean> => {
      try {
        await invoke('apply_auto_eq_profile', {
          profileName,
          bands,
          preampDb: preampDb || 0,
        });
        const entry = autoEqPreset(profileName, bands, preampDb || 0);
        // Applying a profile again refreshes its card: the bands and cut of the newest apply win.
        setEqPresets((prev) =>
          prev.some((p) => p.id === entry.id) ? prev.map((p) => (p.id === entry.id ? entry : p)) : [...prev, entry],
        );
        setSelectedEqPreset(entry.id);
        setStatus((prev) => ({ ...prev, equalizer_bands: bands, equalizer_enabled: true }));
        showMessage(
          preampDb !== 0
            ? fmt(loc.notifications.autoEqAppliedWithPreamp, profileName, preampDb.toFixed(1))
            : fmt(loc.notifications.autoEqApplied, profileName)
        );
        return true;
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        return false;
      }
    },
    [loc.common.errorPrefix, loc.notifications.autoEqApplied, loc.notifications.autoEqAppliedWithPreamp, setStatus, showMessage],
  );

  /** Labels a graphic EQ the backend loaded itself (a device's sound profile). */
  const adoptEqualizer = useCallback(
    (bands: number[], preampDb: number, autoEqName: string | null) => {
      setProfilePreamp({ bands: bands.join(), db: preampDb });
      if (autoEqName) {
        const entry = autoEqPreset(autoEqName, bands, preampDb);
        setEqPresets((prev) => [...prev.filter((p) => p.id !== entry.id), entry]);
        setSelectedEqPreset(entry.id);
        return;
      }
      const match = eqPresets.find((p) => p.bands.every((gain, i) => gain === bands[i]));
      const flat = bands.every((gain) => gain === 0);
      setSelectedEqPreset(match?.id ?? (flat ? FLAT_EQ_PRESET_ID : CUSTOM_EQ_PRESET_ID));
    },
    [eqPresets],
  );

  // Preamp Handlers
  const handlePreampChange = useCallback(async (db: number) => {
    const next = clampPreampDb(db);
    setPreampDb(next);
    let applied = true;
    try {
      await invoke('set_preamp', { preampDb: next });
    } catch (e: unknown) {
      console.warn('Failed to set the preamp:', errorMessage(e));
      applied = false;
    }
    // Slider drags send many values: save only the last one.
    if (preampSaveTimeoutRef.current) clearTimeout(preampSaveTimeoutRef.current);
    preampSaveTimeoutRef.current = setTimeout(() => {
      setSetting('preamp_db', String(next)).catch((e: unknown) =>
        console.warn('Failed to save preamp_db:', errorMessage(e))
      );
    }, 250);
    return applied;
  }, []);

  // The clip LED latches in the engine; clicking it clears the latch.
  const handleResetClipIndicator = useCallback(async () => {
    try {
      await invoke('reset_clip_indicator');
      setStatus((prev) => (prev.clip_detected ? { ...prev, clip_detected: false } : prev));
    } catch (e: unknown) {
      console.warn('Failed to reset the clip indicator:', errorMessage(e));
    }
  }, [setStatus]);

  const handleTogglePreampAuto = useCallback(async () => {
    const next = !preampAuto;
    setPreampAuto(next);
    setProfilePreamp(null);
    setSetting('preamp_auto', next ? 'true' : 'false').catch((e: unknown) =>
      console.warn('Failed to save preamp_auto:', errorMessage(e))
    );
    // Turning Auto off drops its cut; while on, the effect below keeps it in step with the bands.
    if (!next) {
      await invoke('set_equalizer_preamp', { preampDb: 0 }).catch((e: unknown) =>
        console.warn('Failed to reset the EQ preamp:', errorMessage(e))
      );
    }
  }, [preampAuto]);

  // A loaded device profile keeps its own preamp until one of its bands is changed. The bands and
  // the profile arrive separately, in either order.
  const bands = status.equalizer_bands ?? [];
  const autoPreampValue = profilePreamp?.bands === bands.join() ? profilePreamp.db : autoPreampDb(bands);
  // Only while Auto is on: otherwise a band change would overwrite an AutoEQ profile's preamp.
  useEffect(() => {
    if (!preampAuto || !status.equalizer_enabled) return;
    invoke('set_equalizer_preamp', { preampDb: autoPreampValue }).catch((e: unknown) =>
      console.warn('Failed to apply the Auto preamp:', errorMessage(e))
    );
  }, [preampAuto, status.equalizer_enabled, autoPreampValue]);

  // Reverb Handlers
  const handleUpdateReverb = useCallback(
    async (
      enabled: boolean,
      roomSize: number = reverbRoomSize,
      damping: number = reverbDamping,
      width: number = reverbWidth,
      level: number = reverbLevel
    ) => {
      setReverbEnabled(enabled);
      setReverbRoomSize(roomSize);
      setReverbDamping(damping);
      setReverbWidth(width);
      setReverbLevel(level);
      try {
        await invoke('set_reverb_params', {
          enabled,
          roomSize,
          damping,
          width,
          level,
        });
        return true;
      } catch (e: unknown) {
        console.warn('Failed to update the reverb parameters:', errorMessage(e));
        return false;
      }
    },
    [reverbRoomSize, reverbDamping, reverbWidth, reverbLevel]
  );

  return {
    eqPresets,
    setEqPresets,
    selectedEqPreset,
    setSelectedEqPreset,
    isEqPresetMenuOpen,
    setIsEqPresetMenuOpen,
    dspAutoStartup,
    setDspAutoStartup,
    dspDefaultEngine,
    setDspDefaultEngine,
    audioBufferMs,
    setAudioBufferMs,
    dspBlockSize,
    setDspBlockSize,
    isDspQuickMenuOpen,
    setIsDspQuickMenuOpen,
    presets,
    setPresets,
    newPresetName,
    setNewPresetName,
    loadPresets,
    activeDspVibe,
    setActiveDspVibe,
    reverbEnabled,
    setReverbEnabled,
    reverbRoomSize,
    setReverbRoomSize,
    reverbDamping,
    setReverbDamping,
    reverbWidth,
    setReverbWidth,
    reverbLevel,
    setReverbLevel,
    handlePitchChange,
    handleTempoChange,
    handleRateChange,
    handleResetDsp,
    handleEngineChange,
    handleCycleDspEngine,
    handleRestoreOriginalTrack,
    handleToggleDspAutoStartup,
    handleSetDefaultDspEngine,
    handleSetAudioBuffer,
    handleSetDspBlockSize,
    handleSaveDspStartupDefault,
    handleSavePreset,
    handleLoadPreset,
    handleApplyDspVibe,
    handleEqBandChange,
    handleEqToggle,
    handleApplyEqPreset,
    handleApplyAutoEqProfile,
    handleResetEq,
    adoptEqualizer,
    preampDb,
    preampAuto,
    autoPreampValue,
    handlePreampChange,
    handleTogglePreampAuto,
    handleResetClipIndicator,
    handleUpdateReverb,
    lastActiveDspEngineRef,
    ownDspRef,
  };
}
