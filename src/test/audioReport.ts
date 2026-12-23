import type { AudioFileReport } from '../types/audioReport';

const plane = (bytes: number[]) => btoa(String.fromCharCode(...bytes));

/** A stereo FLAC as `analyze_audio_file` reports it; the spectrogram has 2 columns of 3 rows. */
export function audioReport(overrides: Partial<AudioFileReport> = {}): AudioFileReport {
  return {
    file: { codec: 'FLAC', lossless: true, bit_depth: 16, bitrate_kbps: 912, size_bytes: 25_165_824, duration_ms: 214_000 },
    measurements: {
      sample_rate: 44_100,
      channels: 2,
      frames: 9_437_400,
      decoded_format: { bits: 16, is_float: false },
      peak: { level: -0.12, at_ms: 112_234 },
      true_peak: { level: 0.35, at_ms: 112_200 },
      rms_db: -15.5,
      dc_offset_percent: -0.0001,
      dynamic_range: 8,
      per_channel: [
        { peak_db: -0.12, rms_db: -15.1, crest_db: 14.98, dynamic_range: 8.2 },
        { peak_db: -0.4, rms_db: -15.9, crest_db: 15.5, dynamic_range: 7.9 },
      ],
      stereo: { correlation: 0.62, balance_db: -0.8, side_mid_db: -6.4 },
      tone: { subsonic_db: -48.2, bass_db: -2.1, mid_db: -4.6, treble_db: -14.3 },
      cutoff: { kind: 'at', hz: 20_600 },
      clipping: { events: 2, samples: 7, first_at_ms: 61_000, longest_at_ms: 90_500 },
      silence: { leading_ms: 380, trailing_ms: 2830, gaps: [{ start_ms: 60_000, end_ms: 61_500 }] },
      loudness: {
        integrated_lufs: -13.48,
        range_lu: 5.2,
        max_momentary: { level: -8.1, at_ms: 100_000 },
        max_short_term: { level: -9.6, at_ms: 98_000 },
      },
    },
    gain: {
      suggested_gain_db: -4.52,
      tag_gain_db: null,
      headroom_db: -1.35,
      after_suggested_dbtp: -4.17,
      after_tag_dbtp: null,
      plr_db: 13.83,
    },
    spectrogram: {
      columns: 2,
      rows: 3,
      column_ms: 107_000,
      min_hz: 20,
      max_hz: 22_050,
      floor_db: -120,
      all: plane([255, 0, 0, 0, 0, 255]),
      front: [plane([255, 0, 0, 0, 0, 0]), plane([0, 0, 0, 0, 0, 255])],
    },
    ...overrides,
  };
}
