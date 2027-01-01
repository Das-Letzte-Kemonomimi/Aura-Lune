import { useEffect, useRef } from 'react';
import { errorMessage, invoke, type CommandName } from '../../api/ipc';
import type { DspEngineType, PlaybackStatus } from '../../types/playback';
import { fmt } from '../../utils/fmt';
import { useAttempt } from '../useAttempt';
import { useStableCallback } from '../useStableCallback';
import type { useDspPresets } from './useDspPresets';
import type { PersistDspSettings } from './useDspStartup';
import type { UseDspManagerOptions } from '../useDspManager';

interface DspPitchTempoOptions extends UseDspManagerOptions {
  persistDspSettings: PersistDspSettings;
  setActiveDspVibe: ReturnType<typeof useDspPresets>['setActiveDspVibe'];
}

const SLIDER_INTERVAL_MS = 35;

/** Sends the first value of a slider drag at once, and the newest one after a short pause. */
function useThrottledSend(send: (value: number) => void) {
  const timerRef = useRef<number | null>(null);
  const latestRef = useRef(0);
  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  return (value: number) => {
    latestRef.current = value;
    if (timerRef.current !== null) return;
    send(value);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (latestRef.current !== value) send(latestRef.current);
    }, SLIDER_INTERVAL_MS);
  };
}

/** The time-stretching engine with its pitch, tempo and rate. */
export function useDspPitchTempo({
  status,
  setStatus,
  showMessage,
  loc,
  persistDspSettings,
  setActiveDspVibe,
}: DspPitchTempoOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const send = (command: CommandName, args: Record<string, number>) => void attempt(() => invoke(command, args));
  const sendPitch = useThrottledSend((semitones) => send('set_pitch', { semitones }));
  const sendTempo = useThrottledSend((tempoRatio) => send('set_tempo', { tempoRatio }));
  const sendRate = useThrottledSend((rateRatio) => send('set_rate', { rateRatio }));

  const showChange = (change: Partial<Pick<PlaybackStatus, 'pitch_semitones' | 'tempo_ratio' | 'rate_ratio'>>) => {
    setActiveDspVibe(null);
    setStatus((prev) => ({ ...prev, ...change }));
    persistDspSettings({ ...status, ...change });
  };

  const handlePitchChange = useStableCallback((semitones: number) => {
    showChange({ pitch_semitones: semitones });
    sendPitch(semitones);
  });

  const handleTempoChange = useStableCallback((tempoRatio: number) => {
    showChange({ tempo_ratio: tempoRatio });
    sendTempo(tempoRatio);
  });

  const handleRateChange = useStableCallback((rateRatio: number) => {
    showChange({ rate_ratio: rateRatio });
    sendRate(rateRatio);
  });

  const handleResetDsp = useStableCallback(() =>
    attempt(async () => {
      setActiveDspVibe('flat');
      const res = await invoke<PlaybackStatus>('reset_dsp');
      setStatus(res);
      persistDspSettings(res);
      showMessage(loc.notifications.dspResetDefaultsMsg);
    }),
  );

  const handleEngineChange = useStableCallback((engine: DspEngineType) =>
    attempt(async () => {
      const res = await invoke<PlaybackStatus>('set_dsp_engine', { engine });
      setStatus(res);
      persistDspSettings({ ...res, engine });
      showMessage(fmt(loc.notifications.dspEngineSwitchedMsg, res.capabilities.name));
    }),
  );

  const handleRestoreOriginalTrack = useStableCallback(async () => {
    try {
      await invoke('restore_original_track');
      showMessage(loc.notifications.restoredOriginalTrack);
      return true;
    } catch (err: unknown) {
      showMessage(fmt(loc.notifications.restoreOriginalTrackError, errorMessage(err)), true);
      return false;
    }
  });

  return {
    handlePitchChange,
    handleTempoChange,
    handleRateChange,
    handleResetDsp,
    handleEngineChange,
    handleRestoreOriginalTrack,
  };
}
