import { useEffect, useRef, useState } from 'react';
import { invoke, logFailure } from '../../api/ipc';
import { restoreSetting, setSetting } from '../../api/settings';
import type { DspEngineType, PlaybackStatus } from '../../types/playback';
import { DSP_ENGINE_NAMES, isDspEngine } from '../../utils/dspEngines';
import { dspSettingsOf, type DspSettings } from '../../utils/practiceMode';
import { fmt } from '../../utils/fmt';
import { useAttempt } from '../useAttempt';
import type { UseDspManagerOptions } from '../useDspManager';
import { useStableCallback } from '../useStableCallback';

/** Remembers the sound that plays now for the next start, if the user asked for that. */
export type PersistDspSettings = (playing: PlaybackStatus) => void;

/** Saves the DSP parameters restored at app start-up (the `dsp_saved_settings` setting). */
function saveDspStartupSettings({ engine, pitchSemitones, tempoRatio, rateRatio }: DspSettings) {
  return setSetting(
    'dsp_saved_settings',
    JSON.stringify({ engine, pitch_semitones: pitchSemitones, tempo_ratio: tempoRatio, rate_ratio: rateRatio }),
  );
}

/** What the engine starts with: the saved DSP settings, the buffer and the block size. */
export function useDspStartup({ status, showMessage, loc }: Omit<UseDspManagerOptions, 'setStatus'>) {
  const attempt = useAttempt({ showMessage, loc });
  const [dspAutoStartup, setDspAutoStartup] = useState<boolean>(false);
  const [dspDefaultEngine, setDspDefaultEngine] = useState<DspEngineType>('Bypass');
  const [audioBufferMs, setAudioBufferMs] = useState<number>(600);
  const [dspBlockSize, setDspBlockSize] = useState<number>(2048);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Set by practice mode while it changes the sound for a while, see `usePracticeMode`.
  const ownDspRef = useRef<((playing: DspSettings) => DspSettings) | null>(null);
  /** The settings that may be saved: without whatever is only temporary. */
  const ownDsp = (playing: PlaybackStatus) => {
    const settings = dspSettingsOf(playing);
    return ownDspRef.current?.(settings) ?? settings;
  };

  useEffect(() => {
    void restoreSetting('dsp_restore_on_startup', (val) => setDspAutoStartup(val === 'true'));
    void restoreSetting('dsp_default_engine', (val) => {
      if (isDspEngine(val)) setDspDefaultEngine(val);
    });
    invoke<number>('get_audio_buffer_duration_ms')
      .then((val) => val > 0 && setAudioBufferMs(val))
      .catch(logFailure('Failed to read the audio buffer length'));
    invoke<number>('get_dsp_block_size')
      .then((val) => val > 0 && setDspBlockSize(val))
      .catch(logFailure('Failed to read the DSP block size'));
    return () => clearTimeout(saveTimerRef.current);
  }, []);

  // Slider drags send many values: save only the last one.
  const persistDspSettings: PersistDspSettings = useStableCallback((playing) => {
    if (!dspAutoStartup) return;
    const own = ownDsp(playing);
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveDspStartupSettings(own).catch(logFailure('Failed to save the DSP start-up settings'));
    }, 250);
  });

  /** Makes the sound that plays now the one the app starts with. */
  const saveCurrentSound = async () => {
    const own = ownDsp(status);
    await setSetting('dsp_restore_on_startup', 'true');
    await setSetting('dsp_default_engine', own.engine);
    await saveDspStartupSettings(own);
    setDspDefaultEngine(own.engine);
    return own.engine;
  };

  const handleToggleDspAutoStartup = useStableCallback(async () => {
    const enabled = !dspAutoStartup;
    setDspAutoStartup(enabled);
    await attempt(async () => {
      if (enabled) await saveCurrentSound();
      else await setSetting('dsp_restore_on_startup', 'false');
      showMessage(enabled ? loc.notifications.dspAutostartOn : loc.notifications.dspAutostartOff);
    });
  });

  const handleSaveDspStartupDefault = useStableCallback(async () => {
    await attempt(async () => {
      const engine = await saveCurrentSound();
      setDspAutoStartup(true);
      showMessage(`${loc.notifications.dspSavedAsStartup} (${DSP_ENGINE_NAMES[engine]})`);
    });
  });

  const handleSetDefaultDspEngine = useStableCallback(async (engine: DspEngineType) => {
    setDspDefaultEngine(engine);
    await attempt(async () => {
      await setSetting('dsp_default_engine', engine);
      const name = engine === 'Bypass' ? 'Direct Bypass' : DSP_ENGINE_NAMES[engine];
      showMessage(fmt(loc.notifications.dspStartupEngineSaved, name));
    });
  });

  const handleSetAudioBuffer = useStableCallback(async (val: number) => {
    const bufferMs = Math.max(50, Math.min(4000, Math.round(val)));
    setAudioBufferMs(bufferMs);
    await attempt(async () => {
      await invoke('set_audio_buffer_duration_ms', { bufferMs });
      showMessage(fmt(loc.notifications.audioBufferSet, String(bufferMs), bufferMs === 600 ? ' (default)' : ''));
    });
  });

  const handleSetDspBlockSize = useStableCallback(async (size: number) => {
    const blockSize = Math.max(256, Math.min(16384, Math.round(size)));
    setDspBlockSize(blockSize);
    await attempt(async () => {
      await invoke('set_dsp_block_size', { blockSize });
      showMessage(fmt(loc.notifications.dspBlockSizeSet, String(blockSize), blockSize === 2048 ? ' (default)' : ''));
    });
  });

  return {
    dspAutoStartup,
    dspDefaultEngine,
    audioBufferMs,
    dspBlockSize,
    persistDspSettings,
    handleToggleDspAutoStartup,
    handleSetDefaultDspEngine,
    handleSetAudioBuffer,
    handleSetDspBlockSize,
    handleSaveDspStartupDefault,
    ownDspRef,
  };
}
