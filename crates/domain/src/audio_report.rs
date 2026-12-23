//! What a track's file measures: levels, loudness, stereo image, bandwidth, silence and clipping.
//!
//! The analyser fills the models in; the arithmetic between them lives here. A value that does not
//! exist (the level of digital silence, the balance of a mono file) is `None`, never infinite.

use serde::{Deserialize, Serialize};

/// Loudness that ReplayGain 2.0 brings a track to.
pub const REPLAYGAIN_TARGET_LUFS: f64 = -18.0;
/// Highest true peak that still leaves room for a lossy encoder or a DAC (EBU R128).
pub const TRUE_PEAK_CEILING_DBTP: f64 = -1.0;

/// Decibels of an amplitude, or `None` for silence.
pub fn amplitude_db(amplitude: f64) -> Option<f64> {
    finite(20.0 * amplitude.log10())
}

/// Decibels of a power ratio, or `None` when either side is silent.
pub fn power_ratio_db(power: f64, reference: f64) -> Option<f64> {
    finite(10.0 * (power / reference).log10())
}

fn finite(value: f64) -> Option<f64> {
    value.is_finite().then_some(value)
}

/// A level and the moment it was reached.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct TimedLevel {
    pub level: f64,
    pub at_ms: u64,
}

/// Sample format the decoder produced.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecodedFormat {
    pub bits: u32,
    pub is_float: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ChannelLevels {
    pub peak_db: Option<f64>,
    pub rms_db: Option<f64>,
    /// Peak minus RMS.
    pub crest_db: Option<f64>,
    pub dynamic_range: Option<f64>,
}

impl ChannelLevels {
    pub fn new(peak: f64, mean_square: f64, dynamic_range: Option<f64>) -> Self {
        let peak_db = amplitude_db(peak);
        let rms_db = amplitude_db(mean_square.sqrt());
        Self {
            peak_db,
            rms_db,
            crest_db: peak_db.zip(rms_db).map(|(peak, rms)| peak - rms),
            dynamic_range,
        }
    }
}

/// How the two channels of a stereo file relate.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct StereoImage {
    /// 1 = identical, 0 = unrelated, -1 = opposite in phase.
    pub correlation: Option<f64>,
    /// RMS of the left channel minus the right one.
    pub balance_db: Option<f64>,
    /// Energy of L-R against L+R.
    pub side_mid_db: Option<f64>,
}

impl StereoImage {
    /// From the mean of L², R² and L·R over the track.
    pub fn new(left_square: f64, right_square: f64, product: f64) -> Self {
        let correlation = finite(product / (left_square * right_square).sqrt());
        let sum = left_square + right_square;
        // Identical channels leave only rounding noise in the difference.
        let side = sum - 2.0 * product;
        let side = if side > sum * 1e-12 { side } else { 0.0 };
        Self {
            correlation: correlation.map(|c| c.clamp(-1.0, 1.0)),
            balance_db: power_ratio_db(left_square, right_square),
            side_mid_db: power_ratio_db(side, sum + 2.0 * product),
        }
    }
}

/// Energy of each band against the whole audible range (20 Hz to 20 kHz).
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct ToneBalance {
    /// Below 20 Hz.
    pub subsonic_db: Option<f64>,
    /// 20 to 250 Hz.
    pub bass_db: Option<f64>,
    /// 250 Hz to 4 kHz.
    pub mid_db: Option<f64>,
    /// 4 to 20 kHz.
    pub treble_db: Option<f64>,
}

/// Where the spectrum ends.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SpectralCutoff {
    /// No steep drop before the highest frequency the file can hold.
    FullBand,
    At {
        hz: f64,
    },
}

/// Runs of samples stuck at full scale.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Clipping {
    pub events: u64,
    pub samples: u64,
    pub first_at_ms: Option<u64>,
    pub longest_at_ms: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SilentGap {
    pub start_ms: u64,
    pub end_ms: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SilenceSummary {
    pub leading_ms: u64,
    pub trailing_ms: u64,
    /// Longer silent stretches inside the track.
    pub gaps: Vec<SilentGap>,
}

/// EBU R128 loudness.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct LoudnessSummary {
    pub integrated_lufs: Option<f64>,
    pub range_lu: Option<f64>,
    /// Loudest 400 ms and where they start.
    pub max_momentary: Option<TimedLevel>,
    /// Loudest 3 s and where they start.
    pub max_short_term: Option<TimedLevel>,
}

/// Everything measured from the decoded samples of a file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AudioMeasurements {
    pub sample_rate: u32,
    pub channels: u32,
    /// Samples per channel.
    pub frames: u64,
    pub decoded_format: Option<DecodedFormat>,
    pub peak: Option<TimedLevel>,
    pub true_peak: Option<TimedLevel>,
    pub rms_db: Option<f64>,
    pub dc_offset_percent: f64,
    pub dynamic_range: Option<u32>,
    pub per_channel: Vec<ChannelLevels>,
    /// Only for files with exactly two channels.
    pub stereo: Option<StereoImage>,
    pub tone: ToneBalance,
    /// `None` for a silent file.
    pub cutoff: Option<SpectralCutoff>,
    pub clipping: Clipping,
    pub silence: SilenceSummary,
    pub loudness: LoudnessSummary,
}

/// Spectrogram of a whole track. A plane is `columns * rows` bytes, column by column with the
/// lowest frequency first; 0 is `floor_db` and 255 is 0 dBFS.
#[derive(Debug, Clone, PartialEq)]
pub struct TrackSpectrogram {
    pub columns: usize,
    pub rows: usize,
    /// Length of one column.
    pub column_ms: f64,
    /// Frequency range of the rows, on a logarithmic scale.
    pub min_hz: f64,
    pub max_hz: f64,
    pub floor_db: f64,
    /// Mean power of all channels.
    pub all: Vec<u8>,
    /// The front left and right channels; empty for a mono file.
    pub front: Vec<Vec<u8>>,
}

/// What loudness and peak mean for playback with ReplayGain.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct GainSummary {
    /// Gain that brings the track to [`REPLAYGAIN_TARGET_LUFS`].
    pub suggested_gain_db: Option<f64>,
    /// Gain stored in the file's own tag.
    pub tag_gain_db: Option<f64>,
    /// Gain left before the true peak passes [`TRUE_PEAK_CEILING_DBTP`].
    pub headroom_db: Option<f64>,
    pub after_suggested_dbtp: Option<f64>,
    pub after_tag_dbtp: Option<f64>,
    /// Peak to loudness ratio.
    pub plr_db: Option<f64>,
}

impl GainSummary {
    pub fn new(
        integrated_lufs: Option<f64>,
        true_peak_dbtp: Option<f64>,
        tag_gain_db: Option<f64>,
    ) -> Self {
        let suggested_gain_db = integrated_lufs.map(|lufs| REPLAYGAIN_TARGET_LUFS - lufs);
        let peak_after =
            |gain: Option<f64>| true_peak_dbtp.zip(gain).map(|(peak, gain)| peak + gain);
        Self {
            suggested_gain_db,
            tag_gain_db,
            headroom_db: true_peak_dbtp.map(|peak| TRUE_PEAK_CEILING_DBTP - peak),
            after_suggested_dbtp: peak_after(suggested_gain_db),
            after_tag_dbtp: peak_after(tag_gain_db),
            plr_db: true_peak_dbtp
                .zip(integrated_lufs)
                .map(|(peak, lufs)| peak - lufs),
        }
    }
}
