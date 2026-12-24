import { useMemo } from 'react';
import type { PlaybackStatus } from '../types/player';
import { DSP_ENGINE_NAMES } from '../utils/dspEngines';
import { getTransposedKey } from '../utils/harmonicMixing';

/** What pitch, tempo and rate add up to for this track, and the badge that says so. */
export function useDspSummary(status: PlaybackStatus, activeTrackKeyBpm: { key: string | null; bpm: number | null }) {
  const dspCombination = useMemo(() => {
    const pitchSt = status.pitch_semitones ?? 0.0;
    const tempoRatio = status.tempo_ratio ?? 1.0;
    const rateRatio = status.rate_ratio ?? 1.0;
    const engine = status.engine || 'RubberBand';

    const rateSemitones = 12 * Math.log2(Math.max(0.01, rateRatio));
    const totalPitchSemitones = Math.round((pitchSt + rateSemitones) * 100) / 100;
    const totalSpeedRatio = Math.round(tempoRatio * rateRatio * 1000) / 1000;

    const totalKey = activeTrackKeyBpm.key
      ? getTransposedKey(activeTrackKeyBpm.key, totalPitchSemitones)
      : null;

    const totalBpm = activeTrackKeyBpm.bpm
      ? Math.round(activeTrackKeyBpm.bpm * totalSpeedRatio * 10) / 10
      : null;

    const hasPitch = Math.abs(pitchSt) > 0.005;
    const hasTempo = Math.abs(tempoRatio - 1.0) > 0.005;
    const hasRate = Math.abs(rateRatio - 1.0) > 0.005;
    const isCombined = (hasPitch ? 1 : 0) + (hasTempo ? 1 : 0) + (hasRate ? 1 : 0) > 1;

    return {
      pitchSt,
      tempoRatio,
      rateRatio,
      rateSemitones,
      totalPitchSemitones,
      totalSpeedRatio,
      totalKey,
      totalBpm,
      hasPitch,
      hasTempo,
      hasRate,
      isCombined,
      engine,
    };
  }, [status.pitch_semitones, status.tempo_ratio, status.rate_ratio, status.engine, activeTrackKeyBpm]);

  const dspBadgeText = useMemo(() => {
    if (status.engine === 'Bypass') return 'Bypass';
    const { hasPitch, hasTempo, hasRate, totalSpeedRatio, totalPitchSemitones, tempoRatio, pitchSt, rateRatio, rateSemitones } = dspCombination;
    const engine = DSP_ENGINE_NAMES[dspCombination.engine];

    if (!hasPitch && !hasTempo && !hasRate) {
      return `${engine} 1.00x`;
    }
    if (hasTempo && !hasPitch && !hasRate) {
      return `${engine} ${tempoRatio.toFixed(2)}x`;
    }
    if (hasPitch && !hasTempo && !hasRate) {
      return `${engine} ${pitchSt > 0 ? `+${pitchSt.toFixed(2)}` : pitchSt.toFixed(2)}st`;
    }
    if (hasRate && !hasTempo && !hasPitch) {
      return `Rate ${rateRatio.toFixed(2)}x (${rateSemitones > 0 ? `+${rateSemitones.toFixed(2)}` : rateSemitones.toFixed(2)}st)`;
    }
    const pitchStr = Math.abs(totalPitchSemitones) > 0.005 ? `${totalPitchSemitones > 0 ? `+${totalPitchSemitones.toFixed(2)}` : totalPitchSemitones.toFixed(2)}st` : '';
    const speedStr = `${totalSpeedRatio.toFixed(2)}x`;
    if (pitchStr) {
      return `${engine} Σ ${speedStr}, ${pitchStr}`;
    }
    return `${engine} Σ ${speedStr}`;
  }, [status.engine, dspCombination]);

  const dspBadgeTitle = useMemo(() => {
    if (status.engine === 'Bypass') return 'DSP Bypass';
    const { tempoRatio, pitchSt, rateRatio, rateSemitones, totalSpeedRatio, totalPitchSemitones, totalKey, totalBpm } = dspCombination;
    const engine = DSP_ENGINE_NAMES[dspCombination.engine];
    let text = `${engine} [T: ${tempoRatio.toFixed(2)}x, P: ${pitchSt >= 0 ? `+${pitchSt.toFixed(2)}` : pitchSt.toFixed(2)}st, R: ${rateRatio.toFixed(2)}x (${rateSemitones >= 0 ? `+${rateSemitones.toFixed(2)}` : rateSemitones.toFixed(2)}st)] → Σ Speed: ${totalSpeedRatio.toFixed(2)}x, Σ Pitch: ${totalPitchSemitones >= 0 ? `+${totalPitchSemitones.toFixed(2)}` : totalPitchSemitones.toFixed(2)}st`;
    if (totalKey) {
      text += ` • Key: ${totalKey.camelot} (${totalKey.keyName})`;
    }
    if (totalBpm) {
      text += ` • Tempo: ${totalBpm} BPM`;
    }
    return text;
  }, [status.engine, dspCombination]);

  return { dspCombination, dspBadgeText, dspBadgeTitle };
}
