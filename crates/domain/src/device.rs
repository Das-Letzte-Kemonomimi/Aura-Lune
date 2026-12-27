use serde::{Deserialize, Serialize};

/// Output audio quality mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum AudioQualityMode {
    /// Standard system mixer.
    #[default]
    Standard,
    /// Professional audio (bit-perfect, avoids resampling, direct ALSA / PipeWire profile).
    ProAudio,
}

/// Advanced Bluetooth A2DP codecs.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum BluetoothCodec {
    /// Sony LDAC (do 990 kbps, 96 kHz / 24-bit).
    Ldac,
    /// Qualcomm aptX HD (do 576 kbps, 48 kHz / 24-bit).
    AptxHd,
    /// Qualcomm aptX.
    Aptx,
    /// MPEG-4 AAC.
    Aac,
    /// SBC-XQ (Subband Codec - eXtra Quality).
    SbcXq,
    /// Standard SBC.
    Sbc,
    /// Other / non-standard codec.
    Other(String),
}

impl BluetoothCodec {
    /// Recognises the codec of a Bluetooth card profile.
    ///
    /// PipeWire gives the plain name `a2dp-sink` to the best codec the headphones support, whichever
    /// that is, and names the codec only in the description. The name alone is the fallback.
    pub fn from_profile(name: &str, description: &str) -> Option<Self> {
        if !is_a2dp(name) {
            return None;
        }
        Self::named_in(description)
            .or_else(|| unknown_codec(description))
            .or_else(|| Self::from_profile_name(name))
    }

    /// Recognises the codec from the PipeWire / PulseAudio profile name.
    pub fn from_profile_name(profile: &str) -> Option<Self> {
        if !is_a2dp(profile) {
            return None;
        }
        let plain_sink = ["a2dp-sink", "a2dp_sink"]
            .iter()
            .any(|name| profile.eq_ignore_ascii_case(name));
        Self::named_in(profile).or(plain_sink.then_some(Self::Sbc))
    }

    /// The codec whose name occurs in `text`. Descriptions are translated, codec names are not.
    fn named_in(text: &str) -> Option<Self> {
        let other = |name: &str| Self::Other(name.to_string());
        let text = text.to_lowercase().replace(['_', ' '], "-");
        // Names that contain another one come first.
        [
            ("ldac", Self::Ldac),
            ("aptx-hd", Self::AptxHd),
            ("aptx-ll", other("aptX-LL")),
            ("aptx", Self::Aptx),
            ("aac-eld", other("AAC-ELD")),
            ("aac", Self::Aac),
            ("faststream", other("FastStream")),
            ("lc3plus", other("LC3plus HR")),
            ("opus-05", other("Opus 05")),
            ("opus", other("Opus")),
            ("sbc-xq", Self::SbcXq),
            ("sbc", Self::Sbc),
        ]
        .into_iter()
        .find(|(name, _)| text.contains(name))
        .map(|(_, codec)| codec)
    }

    /// Readable codec name for display in the UI.
    pub fn display_name(&self) -> &'static str {
        match self {
            Self::Ldac => "Sony LDAC (High-Res 990 kbps)",
            Self::AptxHd => "Qualcomm aptX HD (48 kHz / 24-bit)",
            Self::Aptx => "Qualcomm aptX",
            Self::Aac => "AAC (MPEG-4)",
            Self::SbcXq => "SBC-XQ (High Quality)",
            Self::Sbc => "SBC (Standard)",
            Self::Other(_) => "Other codec",
        }
    }
}

/// Whether a card profile is for music. Headset profiles have codecs of their own (mSBC, CVSD).
fn is_a2dp(profile_name: &str) -> bool {
    profile_name.to_lowercase().starts_with("a2dp")
}

/// A codec this app does not know, from an English description: `… (A2DP Sink, codec NEW)`.
fn unknown_codec(description: &str) -> Option<BluetoothCodec> {
    let (_, name) = description.rsplit_once("codec ")?;
    let name = name.trim_end_matches(')').trim();
    (!name.is_empty()).then(|| BluetoothCodec::Other(name.to_string()))
}

/// What an output device is, for its icon and short description.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AudioSinkKind {
    Usb,
    Hdmi,
    Bluetooth,
    Analog,
    Virtual,
    Other,
}

/// An output device (a PulseAudio / PipeWire "sink") playback can be sent to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioSink {
    /// Stable system identifier, e.g. `alsa_output.usb-….analog-stereo`.
    pub name: String,
    /// Short human name, e.g. the monitor or headset model.
    pub label: String,
    /// The mode the device runs in, e.g. "Digital Stereo (HDMI)".
    pub detail: Option<String>,
    pub kind: AudioSinkKind,
    pub sample_rate_hz: Option<u32>,
    /// PulseAudio sample format, e.g. `s16le` or `float32le`.
    pub sample_format: Option<String>,
}

/// Sound card profile.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioCardProfile {
    pub name: String,
    pub description: String,
    pub available: bool,
    pub is_pro_audio: bool,
    pub bluetooth_codec: Option<BluetoothCodec>,
}

/// A sound card in the PipeWire system.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioCard {
    pub index: u32,
    pub name: String,
    pub description: String,
    pub is_bluetooth: bool,
    pub active_profile: Option<String>,
    pub profiles: Vec<AudioCardProfile>,
}

impl AudioCard {
    /// Checks whether the card supports the Pro Audio profile.
    pub fn supports_pro_audio(&self) -> bool {
        self.profiles.iter().any(|p| p.is_pro_audio)
    }

    /// The profile to return to when leaving Pro Audio: a stereo output if there is one,
    /// otherwise any other profile that can play sound.
    pub fn standard_output_profile(&self) -> Option<&AudioCardProfile> {
        let playable = || {
            self.profiles.iter().filter(|p| {
                p.available && !p.is_pro_audio && p.name != "off" && !p.name.starts_with("input:")
            })
        };
        playable()
            .find(|p| p.name.contains("stereo"))
            .or_else(|| playable().next())
    }
}
