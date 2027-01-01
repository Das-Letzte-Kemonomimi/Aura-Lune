import { useMemo } from 'react';
import type { PlaybackStatus } from '../types/playback';
import { DSP_ENGINE_NAMES } from '../utils/dspEngines';
import { getTransposedKey } from '../utils/harmonicMixing';

const signed = (semitones: number) => `${semitones >= 0 ? '+' : ''}${semitones.toFixed(2)}`;

/** What pitch, tempo and rate add up to for this track, and the badge that says so. */
export function useDspSummary(status: PlaybackStatus, activeTrackKeyBpm: { key: string | null; bpm: number | null }) {
  const { engine, pitch_semitones: pitch, tempo_ratio: tempo, rate_ratio: rate } = status;
  const { key, bpm } = activeTrackKeyBpm;

  return useMemo(() => {
    const rateSemitones = 12 * Math.log2(Math.max(0.01, rate));
    const totalPitchSemitones = Math.round((pitch + rateSemitones) * 100) / 100;
    const totalSpeedRatio = Math.round(tempo * rate * 1000) / 1000;
    const totalKey = key ? getTransposedKey(key, totalPitchSemitones) : null;
    const totalBpm = bpm ? Math.round(bpm * totalSpeedRatio * 10) / 10 : null;

    const dspBadgeTitle =
      engine === 'Bypass'
        ? 'DSP Bypass'
        : `${DSP_ENGINE_NAMES[engine]} [T: ${tempo.toFixed(2)}x, P: ${signed(pitch)}st, ` +
          `R: ${rate.toFixed(2)}x (${signed(rateSemitones)}st)] → ` +
          `Σ Speed: ${totalSpeedRatio.toFixed(2)}x, Σ Pitch: ${signed(totalPitchSemitones)}st` +
          (totalKey ? ` • Key: ${totalKey.camelot} (${totalKey.keyName})` : '') +
          (totalBpm ? ` • Tempo: ${totalBpm} BPM` : '');

    return {
      dspCombination: {
        rateSemitones,
        totalPitchSemitones,
        totalSpeedRatio,
        totalKey,
        totalBpm,
        hasRate: Math.abs(rate - 1) > 0.005,
      },
      dspBadgeTitle,
    };
  }, [engine, pitch, tempo, rate, key, bpm]);
}
