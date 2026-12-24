import type { QueueItem } from './queue';

export type AlbumPlaybackBehavior = 'replace' | 'append' | 'single';

/** `RubberBand` is Rubber Band's faster engine (R2), `RubberBandR3` its finer one. */
export type DspEngineType = 'Bypass' | 'RubberBand' | 'RubberBandR3' | 'SoundTouch';

export interface DspCapabilities {
  engine: DspEngineType;
  name: string;
  min_pitch_semitones: number;
  max_pitch_semitones: number;
  min_tempo_ratio: number;
  max_tempo_ratio: number;
  supports_formants: boolean;
  description: string;
}

export interface DspPresetRecord {
  id: number;
  name: string;
  engine: string;
  pitch_semitones: number;
  tempo_ratio: number;
  rate_ratio: number;
}

/** A stage that changes sample values; mirrors `domain::bit_perfect::ProcessingStage`. */
export type ProcessingStage =
  | 'stem_mixer'
  | 'replay_gain'
  | 'crossfade'
  | 'resample'
  | 'channel_mix'
  | 'dsp_engine'
  | 'pitch_tempo'
  | 'reverb'
  | 'graphic_eq'
  | 'preamp'
  | 'parametric_eq'
  | 'bass_boost'
  | 'compressor'
  | 'saturator'
  | 'stereo_widener'
  | 'crossfeed'
  | 'limiter'
  | 'sample_format'
  | 'volume';

/** Mirrors `domain::output_path::AudioPathInfo`. `null` means the engine does not know the value. */
export interface AudioPathInfo {
  source_sample_rate: number | null;
  source_channels: number | null;
  dsp_latency_ms: number | null;
  /** GStreamer factory name of the output element. */
  sink: string | null;
  output_format: string | null;
  output_sample_rate: number | null;
  buffer_ms: number;
}

/** Payload of `auralune://playback-progress`, sent between two full statuses. */
export interface PlaybackProgress {
  position_ms: number;
  duration_ms: number | null;
}

export interface PlaybackStatus {
  state: 'Playing' | 'Paused' | 'Stopped';
  position_ms: number;
  duration_ms: number | null;
  volume: number;
  pitch_semitones: number;
  tempo_ratio: number;
  rate_ratio: number;
  engine: DspEngineType;
  capabilities: DspCapabilities;
  loop_mode?: 'None' | 'Track' | 'Queue';
  shuffle?: boolean;
  stop_after_current?: boolean;
  current_index?: number | null;
  shuffle_cursor?: number;
  queue_items_revision?: number;
  current_track?: QueueItem | null;
  equalizer_enabled?: boolean;
  equalizer_bands?: number[];
  parametric_eq_enabled?: boolean;
  compressor_enabled?: boolean;
  saturator_enabled?: boolean;
  limiter_enabled?: boolean;
  /** A sample above 0 dBFS was seen since the last `reset_clip_indicator`. */
  clip_detected?: boolean;
  replaygain_config?: {
    mode: 'Off' | 'Track' | 'Album';
    pre_amp_db: number;
  };
  replaygain_status?: [number, number, boolean];
  live_stream_title?: string | null;
  live_stream_cover_url?: string | null;
  provider_cover_url?: string | null;
  is_stems_active?: boolean;
  active_stem_project_id?: number | null;
  /** True while a track (e.g. remote YouTube / cached stream) is resolving or downloading. */
  is_loading?: boolean;
  /** Stages that currently change samples, in signal-chain order. Empty means bit-perfect. */
  processing_stages?: ProcessingStage[];
  /** Formats, buffer and latency on the way to the output. */
  audio_path?: AudioPathInfo;
}
