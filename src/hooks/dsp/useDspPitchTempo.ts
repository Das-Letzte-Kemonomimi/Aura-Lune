import { useCallback, useEffect, useRef } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { type DspSettings } from '../../utils/practiceMode';
import type { PlaybackStatus } from '../../types/playback';
import { fmt } from '../../utils/fmt';
import type { useDspPresets } from './useDspPresets';
import type { UseDspManagerOptions } from '../useDspManager';

interface DspPitchTempoOptions extends UseDspManagerOptions {
  persistDspSettings: (engine: DspSettings['engine'], pitch: number, tempo: number, rate: number) => void;
  setActiveDspVibe: ReturnType<typeof useDspPresets>['setActiveDspVibe'];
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
  const lastActiveDspEngineRef = useRef<'RubberBand' | 'SoundTouch'>('RubberBand');

  // Throttling refs for real-time slider drag
  const pitchThrottleRef = useRef<{ timer: number | null; lastVal: number | null }>({ timer: null, lastVal: null });
  const tempoThrottleRef = useRef<{ timer: number | null; lastVal: number | null }>({ timer: null, lastVal: null });
  const rateThrottleRef = useRef<{ timer: number | null; lastVal: number | null }>({ timer: null, lastVal: null });

  useEffect(() => {
    const pitchRef = pitchThrottleRef;
    const tempoRef = tempoThrottleRef;
    const rateRef = rateThrottleRef;
    return () => {
      if (pitchRef.current.timer !== null) clearTimeout(pitchRef.current.timer);
      if (tempoRef.current.timer !== null) clearTimeout(tempoRef.current.timer);
      if (rateRef.current.timer !== null) clearTimeout(rateRef.current.timer);
    };
  }, []);

  // Handlers for real-time DSP pitch, tempo, and rate
  const handlePitchChange = useCallback(
    (semitones: number) => {
      setActiveDspVibe(null);
      setStatus((prev) => ({ ...prev, pitch_semitones: semitones }));
      persistDspSettings(status.engine, semitones, status.tempo_ratio ?? 1.0, status.rate_ratio ?? 1.0);

      pitchThrottleRef.current.lastVal = semitones;
      if (pitchThrottleRef.current.timer === null) {
        invoke('set_pitch', { semitones }).catch((e: unknown) => {
          showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        });

        pitchThrottleRef.current.timer = window.setTimeout(() => {
          pitchThrottleRef.current.timer = null;
          const finalVal = pitchThrottleRef.current.lastVal;
          if (finalVal !== null && finalVal !== semitones) {
            invoke('set_pitch', { semitones: finalVal }).catch((e: unknown) => {
              showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
            });
          }
        }, 35);
      }
    },
    [status.engine, status.tempo_ratio, status.rate_ratio, persistDspSettings, setActiveDspVibe, setStatus, showMessage, loc]
  );

  const handleTempoChange = useCallback(
    (tempoRatio: number) => {
      setActiveDspVibe(null);
      setStatus((prev) => ({ ...prev, tempo_ratio: tempoRatio }));
      persistDspSettings(status.engine, status.pitch_semitones ?? 0.0, tempoRatio, status.rate_ratio ?? 1.0);

      tempoThrottleRef.current.lastVal = tempoRatio;
      if (tempoThrottleRef.current.timer === null) {
        invoke('set_tempo', { tempoRatio }).catch((e: unknown) => {
          showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        });

        tempoThrottleRef.current.timer = window.setTimeout(() => {
          tempoThrottleRef.current.timer = null;
          const finalVal = tempoThrottleRef.current.lastVal;
          if (finalVal !== null && finalVal !== tempoRatio) {
            invoke('set_tempo', { tempoRatio: finalVal }).catch((e: unknown) => {
              showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
            });
          }
        }, 35);
      }
    },
    [status.engine, status.pitch_semitones, status.rate_ratio, persistDspSettings, setActiveDspVibe, setStatus, showMessage, loc]
  );

  const handleRateChange = useCallback(
    (rateRatio: number) => {
      setActiveDspVibe(null);
      setStatus((prev) => ({ ...prev, rate_ratio: rateRatio }));
      persistDspSettings(status.engine, status.pitch_semitones ?? 0.0, status.tempo_ratio ?? 1.0, rateRatio);

      rateThrottleRef.current.lastVal = rateRatio;
      if (rateThrottleRef.current.timer === null) {
        invoke('set_rate', { rateRatio }).catch((e: unknown) => {
          showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        });

        rateThrottleRef.current.timer = window.setTimeout(() => {
          rateThrottleRef.current.timer = null;
          const finalVal = rateThrottleRef.current.lastVal;
          if (finalVal !== null && finalVal !== rateRatio) {
            invoke('set_rate', { rateRatio: finalVal }).catch((e: unknown) => {
              showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
            });
          }
        }, 35);
      }
    },
    [status.engine, status.pitch_semitones, status.tempo_ratio, persistDspSettings, setActiveDspVibe, setStatus, showMessage, loc]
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
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      return false;
    }
  }, [persistDspSettings, setActiveDspVibe, setStatus, showMessage, loc]);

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
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        return false;
      }
    },
    [persistDspSettings, setStatus, showMessage, loc]
  );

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

  return {
    handlePitchChange,
    handleTempoChange,
    handleRateChange,
    handleResetDsp,
    handleEngineChange,
    handleRestoreOriginalTrack,
    lastActiveDspEngineRef,
  };
}
