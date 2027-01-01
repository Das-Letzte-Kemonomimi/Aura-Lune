/**
 * Playback speed relative to real time.
 *
 * `position_ms` from the backend is source time. In Bypass mode the sound flows bit-perfect at 1.0× speed;
 * in the other DSP engines the source time runs at `tempo * rate` speed.
 */
import { totalPitchShiftSemitones } from './keyTranspose';

interface DspInput {
  engine?: string;
  rate?: number;
  /** Explicit flag for whether DSP modulates the stream (overrides the inference from `engine`). */
  isDspActive?: boolean;
}

const isActive = ({ engine, isDspActive = engine !== 'Bypass' && Boolean(engine) }: DspInput) => isDspActive;

export function playbackSpeed({ tempo, rate, ...dsp }: DspInput & { tempo?: number }): number {
  if (!isActive(dsp)) return 1;
  return Math.max(0.1, Math.min(4, (tempo || 1) * (rate || 1)));
}

/** Total pitch shift in semitones (explicit pitch + tape/vinyl rate shift) when DSP is active. */
export function effectivePitchSemitones({ pitchSemitones = 0, rate = 1, ...dsp }: DspInput & { pitchSemitones?: number }): number {
  return isActive(dsp) ? Math.round(totalPitchShiftSemitones(pitchSemitones, rate) * 100) / 100 : 0;
}
