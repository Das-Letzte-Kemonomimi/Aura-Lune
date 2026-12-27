export interface AudioCardProfile {
  name: string;
  description: string;
  available: boolean;
  is_pro_audio: boolean;
  /** `Other` carries the name of a codec without a variant of its own. */
  bluetooth_codec: string | { Other: string } | null;
}

export interface AudioCard {
  index: number;
  name: string;
  description: string;
  is_bluetooth: boolean;
  active_profile: string | null;
  profiles: AudioCardProfile[];
}

export type AudioSinkKind = 'usb' | 'hdmi' | 'bluetooth' | 'analog' | 'virtual' | 'other';

/** An output device playback can be sent to. */
export interface AudioSink {
  name: string;
  label: string;
  detail: string | null;
  kind: AudioSinkKind;
  sample_rate_hz: number | null;
  sample_format: string | null;
}

export interface AudioOutputs {
  outputs: AudioSink[];
  system_default: string | null;
  /** The user's choice; `null` follows the system default. */
  selected: string | null;
  /** Where the sound is going right now; `null` while nothing is playing. */
  active: string | null;
  /** False when the audio backend cannot be pointed at a particular device. */
  can_select: boolean;
}
