import type { VisualizerFrame } from '../../../state/visualizerFeed';
import { OnsetDetector } from '../../../utils/onsetDetector';
import { BAND_COUNT } from '../../../utils/spectrumBands';
import type { AmbiencePulse } from './stage';

/** The pulse of a scene that does not follow the music. */
export const STILL_PULSE: Readonly<AmbiencePulse> = { energy: 0, beat: 0, isHit: false };

/** Loudness (LUFS) at which a song counts as calm (energy 0) and as full on (energy 1). */
const CALM_LUFS = -32;
const LOUD_LUFS = -10;
/** Seconds in which the energy follows the loudness; slow, so that the speed never jerks. */
const ENERGY_TAU = 0.6;
/** A beat is gone after about 0.3 seconds. */
const BEAT_TAU = 0.1;
/** Shortest time between two beats: fewer than three a second, so that no light ever flashes. */
export const BEAT_GAP_SEC = 0.34;
/** How much faster a scene runs at full energy. */
const SPEED_GAIN = 0.35;

/** Turns what is heard into the pulse of a scene; call it once per picture. Returns the same object each time. */
export function createMusicPulse(): (frame: VisualizerFrame, dt: number) => AmbiencePulse {
  const onset = new OnsetDetector();
  const bands = new Float32Array(BAND_COUNT);
  const pulse: AmbiencePulse = { ...STILL_PULSE };
  let sinceHit = BEAT_GAP_SEC;

  return ({ left, right, loudness }, dt) => {
    for (let i = 0; i < BAND_COUNT; i += 1) bands[i] = (left[i] + right[i]) / 2;
    // Silence is -Infinity.
    const target = Math.min(1, Math.max(0, (loudness[0] - CALM_LUFS) / (LOUD_LUFS - CALM_LUFS)));
    pulse.energy += (target - pulse.energy) * (1 - Math.exp(-dt / ENERGY_TAU));

    sinceHit += dt;
    pulse.beat *= Math.exp(-dt / BEAT_TAU);
    const strength = onset.update(bands, BAND_COUNT, dt);
    pulse.isHit = strength > 0 && sinceHit >= BEAT_GAP_SEC;
    if (pulse.isHit) {
      sinceHit = 0;
      pulse.beat = Math.max(pulse.beat, strength);
    }
    return pulse;
  };
}

/** How fast time runs in a scene: wind, fall and flicker all follow the energy. */
export const tempoOf = ({ energy }: AmbiencePulse): number => 1 + SPEED_GAIN * energy;

/** An opacity that a beat raises by up to `gain`, and never above 1 (a canvas ignores such a value). */
export const lit = (alpha: number, { beat }: AmbiencePulse, gain: number): number => Math.min(1, alpha + beat * gain);
