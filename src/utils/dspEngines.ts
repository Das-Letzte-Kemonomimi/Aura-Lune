import type { DspEngineType } from '../types/playback';

/** Engine names as the listener sees them. The ids stay as the backend stores them. */
export const DSP_ENGINE_NAMES: Record<DspEngineType, string> = {
  Bypass: 'Bypass',
  RubberBand: 'Rubber Band R2',
  RubberBandR3: 'Rubber Band R3',
  SoundTouch: 'SoundTouch',
};

export function isDspEngine(id: unknown): id is DspEngineType {
  return typeof id === 'string' && Object.hasOwn(DSP_ENGINE_NAMES, id);
}

/**
 * The Rubber Band engine for a sound the app turns on by itself: R3 if the listener already uses
 * it, otherwise R2, which needs far less CPU.
 */
export function rubberBandFor(current: DspEngineType): DspEngineType {
  return current === 'RubberBandR3' ? 'RubberBandR3' : 'RubberBand';
}
