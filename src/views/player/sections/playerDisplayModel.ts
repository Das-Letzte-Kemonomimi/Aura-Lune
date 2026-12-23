import type { TrackRecord } from '../../../types/player';
import type { DspCombinationInfo } from '../../dsp/DspStudioView';
import { formatSampleRate, trackBitrateKbps } from '../../library/sections/trackModel';

/** What the display footer gives up to stay on one line: key and BPM, then the names of the
 * unselected waveform styles, then the lamps that are off, then the single line itself. */
export const DISPLAY_FOOTER_STEPS = ['', 'key', 'key styles', 'key styles unlit', 'key styles unlit wrap'] as const;

const two = (n: number) => String(n).padStart(2, '0');

/** Counter digits: time played, or time left in the song. Hours appear only when needed. */
export function counterText(positionSec: number, durationMs: number | null, remaining: boolean): string {
  const total = remaining ? Math.max(0, Math.floor((durationMs ?? 0) / 1000) - positionSec) : Math.max(0, positionSec);
  const hours = Math.floor(total / 3600);
  const clock = `${two(Math.floor((total % 3600) / 60))}:${two(total % 60)}`;
  return hours > 0 ? `${hours}:${clock}` : clock;
}

/** The file format for the display, e.g. `FLAC 24/96 kHz` or `MP3 320 kbps`; `null` when unknown. */
export function formatReadout(track: TrackRecord | null | undefined): string | null {
  if (!track?.format) return null;
  const format = track.format.toUpperCase();
  if (track.bit_depth && track.sample_rate) return `${format} ${track.bit_depth}/${formatSampleRate(track.sample_rate)}`;
  const kbps = trackBitrateKbps(track);
  return kbps ? `${format} ${kbps} kbps` : format;
}

/** Total speed and pitch change for the DSP lamp, e.g. `1.25x +3.9 st`; empty when neither is changed. */
export function dspChangeText(dsp: DspCombinationInfo): string {
  const parts: string[] = [];
  if (Math.abs(dsp.totalSpeedRatio - 1) > 0.005) parts.push(`${dsp.totalSpeedRatio.toFixed(2)}x`);
  if (Math.abs(dsp.totalPitchSemitones) > 0.005) {
    parts.push(`${dsp.totalPitchSemitones > 0 ? '+' : ''}${dsp.totalPitchSemitones.toFixed(1)} st`);
  }
  return parts.join(' ');
}
