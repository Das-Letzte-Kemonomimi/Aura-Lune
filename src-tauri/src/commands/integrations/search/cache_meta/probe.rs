//! Reads the format and tags of a cached audio file.

use super::*;

fn codec_from_file_type(ft: FileType, path: &Path) -> Option<String> {
    let label = match ft {
        FileType::Flac => "FLAC",
        FileType::Mpeg => "MP3",
        FileType::Opus => "OPUS",
        FileType::Vorbis => "OGG",
        FileType::Mp4 => "AAC",
        FileType::Wav => "WAV",
        FileType::Aiff => "AIFF",
        FileType::Aac => "AAC",
        _ => {
            return path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_uppercase())
                .map(|ext| {
                    if ext == "WEBM" {
                        "OPUS".to_string()
                    } else {
                        ext
                    }
                });
        }
    };
    Some(label.to_string())
}

#[derive(Debug, Default)]
pub struct ProbedAudioFormat {
    pub codec: Option<String>,
    pub bitrate_kbps: Option<u32>,
    pub sample_rate_hz: Option<u32>,
    pub duration_ms: Option<u64>,
}

pub fn probe_local_audio_format(path: &Path) -> ProbedAudioFormat {
    let Ok(probe) = Probe::open(path) else {
        return ProbedAudioFormat::default();
    };
    let Ok(tagged) = probe
        .options(ParseOptions::new().read_cover_art(false))
        .read()
    else {
        return ProbedAudioFormat::default();
    };
    let ft = tagged.file_type();
    let props: &FileProperties = tagged.properties();
    let duration_ms = {
        let ms = props.duration().as_millis() as u64;
        (ms > 0).then_some(ms)
    };
    let bitrate_kbps = props.audio_bitrate().filter(|&b| b > 0);
    let sample_rate_hz = props.sample_rate().filter(|&s| s > 0);
    let codec = codec_from_file_type(ft, path);
    ProbedAudioFormat {
        codec,
        bitrate_kbps,
        sample_rate_hz,
        duration_ms,
    }
}
