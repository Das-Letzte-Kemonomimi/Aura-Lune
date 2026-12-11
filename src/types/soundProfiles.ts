import type { ParametricEqStateDto } from '../utils/parametricEqMath';

/** The sound settings remembered for one output device. */
export interface SoundProfile {
  equalizer_enabled: boolean;
  equalizer_bands: number[];
  equalizer_preamp_db: number;
  auto_eq_name: string | null;
  parametric_eq: ParametricEqStateDto;
  crossfeed: {
    enabled: boolean;
    preset: 'Default' | 'ChuMoy' | 'JanMeier' | 'Custom';
    fcut_hz: number;
    feed_tenth_db: number;
  };
  replaygain: {
    mode: 'Off' | 'Track' | 'Album' | 'Auto';
    pre_amp_db: number;
    fallback_gain_db: number;
    prevent_clipping: boolean;
  };
}

/** A sound the backend just loaded; `device_label` is null for the one other devices share. */
export interface AppliedSoundProfile {
  device_label: string | null;
  profile: SoundProfile;
}

export interface SoundProfileDevice {
  device: string;
  label: string;
}

export interface SoundProfilesOverview {
  /** Where the sound goes now; null when the sound server does not say. */
  current: SoundProfileDevice | null;
  saved: SoundProfileDevice[];
}
