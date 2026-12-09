//! YouTube stream quality tiers and the yt-dlp format selection for each.

use serde::{Deserialize, Serialize};

/// Format selector: the best audio-only format that is not a DRC (dynamic range compressed)
/// variant, falling back to any audio when a track has nothing else.
pub const YTDLP_AUDIO_FORMAT: &str = "bestaudio[format_id!*=drc]/bestaudio";

/// Listener-chosen ceiling for YouTube audio (setting `youtube_stream_quality`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StreamQuality {
    /// Highest bitrate offered: 256 kbps Opus/AAC for Premium accounts, about 130 kbps otherwise.
    #[default]
    Best,
    /// Up to 160 kbps: the usual Opus stream, never the 256 kbps Premium formats.
    Balanced,
    /// About 64 kbps Opus, for metered connections.
    DataSaver,
}

impl StreamQuality {
    /// Parses the stored setting value; anything unknown means [`StreamQuality::Best`].
    pub fn from_setting(raw: &str) -> Self {
        match raw.trim() {
            "balanced" => Self::Balanced,
            "data_saver" => Self::DataSaver,
            _ => Self::Best,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Best => "best",
            Self::Balanced => "balanced",
            Self::DataSaver => "data_saver",
        }
    }

    /// Highest audio bitrate this tier asks for, or `None` for no limit.
    pub fn max_abr_kbps(self) -> Option<u32> {
        match self {
            Self::Best => None,
            Self::Balanced => Some(160),
            Self::DataSaver => Some(70),
        }
    }

    fn rank(self) -> u8 {
        match self {
            Self::DataSaver => 0,
            Self::Balanced => 1,
            Self::Best => 2,
        }
    }

    /// Whether a file downloaded at `self` is good enough when `requested` is asked for. A better
    /// file always is (its data is already spent); a worse one is downloaded again.
    pub fn satisfies(self, requested: StreamQuality) -> bool {
        self.rank() >= requested.rank()
    }

    /// yt-dlp `-S` (format sort) value: Opus first (at equal bitrate it sounds better than AAC,
    /// and bitrate alone ranks AAC 140 at 129.5 kbps above Opus 251 at 128.9 kbps), then the
    /// highest bitrate up to this tier's limit.
    pub fn format_sort(self) -> String {
        match self.max_abr_kbps() {
            Some(limit) => format!("acodec:opus,abr:{limit}"),
            None => "acodec:opus,abr".to_string(),
        }
    }
}
