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
    /// Recognises the codec from the PipeWire / PulseAudio profile name.
    pub fn from_profile_name(profile: &str) -> Option<Self> {
        let p = profile.to_lowercase();
        if p.contains("ldac") {
            Some(Self::Ldac)
        } else if p.contains("aptx_hd") || p.contains("aptx-hd") {
            Some(Self::AptxHd)
        } else if p.contains("aptx") {
            Some(Self::Aptx)
        } else if p.contains("aac") {
            Some(Self::Aac)
        } else if p.contains("sbc_xq") || p.contains("sbc-xq") {
            Some(Self::SbcXq)
        } else if p.contains("sbc") || p == "a2dp-sink" || p == "a2dp_sink" {
            Some(Self::Sbc)
        } else {
            None
        }
    }

    /// Returns the PipeWire profile identifier for this codec.
    pub fn to_profile_name(&self) -> &'static str {
        match self {
            Self::Ldac => "a2dp-sink-ldac",
            Self::AptxHd => "a2dp-sink-aptx_hd",
            Self::Aptx => "a2dp-sink-aptx",
            Self::Aac => "a2dp-sink-aac",
            Self::SbcXq => "a2dp-sink-sbc_xq",
            Self::Sbc => "a2dp-sink",
            Self::Other(_) => "a2dp-sink",
        }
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

    /// Returns the list of Bluetooth codecs available for this card.
    pub fn available_bluetooth_codecs(&self) -> Vec<BluetoothCodec> {
        self.profiles
            .iter()
            .filter_map(|p| p.bluetooth_codec.clone())
            .collect()
    }
}
