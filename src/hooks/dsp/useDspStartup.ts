import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { getSetting, setSetting } from '../../api/settings';
import type { DspEngineType } from '../../types/playback';
import { DSP_ENGINE_NAMES, isDspEngine } from '../../utils/dspEngines';
import { dspSettingsOf, type DspSettings } from '../../utils/practiceMode';
import { fmt } from '../../utils/fmt';
import type { UseDspManagerOptions } from '../useDspManager';

export type PersistDspSettings = (engine: DspSettings['engine'], pitch: number, tempo: number, rate: number) => void;

/** Saves the DSP parameters restored at app start-up (the `dsp_saved_settings` setting). */
function saveDspStartupSettings({ engine, pitchSemitones, tempoRatio, rateRatio }: DspSettings) {
  return setSetting(
    'dsp_saved_settings',
    JSON.stringify({ engine, pitch_semitones: pitchSemitones, tempo_ratio: tempoRatio, rate_ratio: rateRatio }),
  );
}

/** What the engine starts with: the saved DSP settings, the buffer and the block size. */
export function useDspStartup({ status, showMessage, loc }: Omit<UseDspManagerOptions, 'setStatus'>) {
  const [dspAutoStartup, setDspAutoStartup] = useState<boolean>(false);
  const [dspDefaultEngine, setDspDefaultEngine] = useState<DspEngineType>('Bypass');
  const [audioBufferMs, setAudioBufferMs] = useState<number>(600);
  const [dspBlockSize, setDspBlockSize] = useState<number>(2048);
  const dspAutoStartupRef = useRef<boolean>(false);
  const dspSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Set by practice mode while it changes the sound for a while, see `usePracticeMode`.
  const ownDspRef = useRef<((playing: DspSettings) => DspSettings) | null>(null);
  /** The settings that may be saved: without whatever is only temporary. */
  const ownDsp = useCallback((playing: DspSettings) => ownDspRef.current?.(playing) ?? playing, []);

  useEffect(() => {
    getSetting('dsp_restore_on_startup')
      .then((val) => {
        const enabled = val === 'true';
        setDspAutoStartup(enabled);
        dspAutoStartupRef.current = enabled;
      })
      .catch((e: unknown) => console.warn('Failed to read dsp_restore_on_startup:', errorMessage(e)));

    getSetting('dsp_default_engine')
      .then((val) => {
        if (isDspEngine(val)) {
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
  }, []);

  useEffect(
    () => () => {
      if (dspSaveTimeoutRef.current) clearTimeout(dspSaveTimeoutRef.current);
    },
    [],
  );

  // Persist DSP settings debounced
  const persistDspSettings = useCallback<PersistDspSettings>((engine, pitch, tempo, rate) => {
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
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [dspAutoStartup, status, ownDsp, showMessage, loc]);

  const handleSetDefaultDspEngine = useCallback(
    async (eng: DspEngineType) => {
      setDspDefaultEngine(eng);
      try {
        await setSetting('dsp_default_engine', eng);
        showMessage(
          fmt(loc.notifications.dspStartupEngineSaved, eng === 'Bypass' ? 'Direct Bypass' : DSP_ENGINE_NAMES[eng])
        );
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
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
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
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
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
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
      showMessage(`${loc.notifications.dspSavedAsStartup} (${DSP_ENGINE_NAMES[own.engine]})`);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [status, ownDsp, showMessage, loc]);

  return {
    dspAutoStartup,
    setDspAutoStartup,
    dspDefaultEngine,
    setDspDefaultEngine,
    audioBufferMs,
    setAudioBufferMs,
    dspBlockSize,
    setDspBlockSize,
    persistDspSettings,
    handleToggleDspAutoStartup,
    handleSetDefaultDspEngine,
    handleSetAudioBuffer,
    handleSetDspBlockSize,
    handleSaveDspStartupDefault,
    ownDspRef,
  };
}
