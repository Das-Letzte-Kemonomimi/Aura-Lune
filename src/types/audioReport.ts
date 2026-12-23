/** Contracts of `analyze_audio_file` (Rust: `domain::audio_report`, `commands/audio_report.rs`). */

/** A level and the moment it was reached. */
export interface TimedLevel {
  level: number;
  at_ms: number;
}

export interface ChannelLevels {
  peak_db: number | null;
  rms_db: number | null;
  crest_db: number | null;
  dynamic_range: number | null;
}

export type SpectralCutoff = { kind: 'full_band' } | { kind: 'at'; hz: number };

export interface AudioMeasurements {
  sample_rate: number;
  channels: number;
  /** Samples per channel. */
  frames: number;
  decoded_format: { bits: number; is_float: boolean } | null;
  peak: TimedLevel | null;
  true_peak: TimedLevel | null;
  rms_db: number | null;
  dc_offset_percent: number;
  dynamic_range: number | null;
  per_channel: ChannelLevels[];
  /** Only for files with exactly two channels. */
  stereo: { correlation: number | null; balance_db: number | null; side_mid_db: number | null } | null;
  tone: { subsonic_db: number | null; bass_db: number | null; mid_db: number | null; treble_db: number | null };
  cutoff: SpectralCutoff | null;
  clipping: { events: number; samples: number; first_at_ms: number | null; longest_at_ms: number | null };
  silence: { leading_ms: number; trailing_ms: number; gaps: { start_ms: number; end_ms: number }[] };
  loudness: {
    integrated_lufs: number | null;
    range_lu: number | null;
    max_momentary: TimedLevel | null;
    max_short_term: TimedLevel | null;
  };
}

export interface GainSummary {
  suggested_gain_db: number | null;
  tag_gain_db: number | null;
  headroom_db: number | null;
  after_suggested_dbtp: number | null;
  after_tag_dbtp: number | null;
  plr_db: number | null;
}

/**
 * Levels of the whole track. A plane is Base64 of `columns * rows` bytes, column by column with the
 * lowest frequency first; 0 is `floor_db` and 255 is 0 dBFS. The rows are spaced logarithmically.
 */
export interface ReportSpectrogramData {
  columns: number;
  rows: number;
  column_ms: number;
  min_hz: number;
  max_hz: number;
  floor_db: number;
  all: string;
  /** The front left and right channels; empty for a mono file. */
  front: string[];
}

export interface AudioFileReport {
  file: {
    codec: string;
    lossless: boolean | null;
    bit_depth: number | null;
    bitrate_kbps: number | null;
    size_bytes: number;
    duration_ms: number;
  };
  measurements: AudioMeasurements;
  gain: GainSummary;
  spectrogram: ReportSpectrogramData;
}
