import type { StemMixerState } from '../types/analysis';

/** What `get_stem_mixer_state` answers before anything was changed. */
export function stemMixerState(overrides: Partial<StemMixerState> = {}): StemMixerState {
  return {
    enabled: false,
    vocals_volume: 1,
    drums_volume: 1,
    bass_volume: 1,
    other_volume: 1,
    piano_volume: 1,
    guitar_volume: 1,
    vocals_mute: false,
    drums_mute: false,
    bass_mute: false,
    other_mute: false,
    piano_mute: false,
    guitar_mute: false,
    karaoke_mode: false,
    ...overrides,
  };
}
