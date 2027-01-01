//! Reads the format and tags of a cached audio file.

use super::*;

fn codec_from_file_type(ft: FileType, path: &Path) -> Option<String> {
    let label = match ft {
        FileType::Flac => "FLAC",
        FileType::Mpeg => "MP3",
        FileType::Opus => "OPUS",
        FileType::Vorbis => "OGG",
        FileType::Mp4 | FileType::Aac => "AAC",
        FileType::Wav => "WAV",
        FileType::Aiff => "AIFF",
        _ => {
            let extension = path.extension()?.to_str()?.to_ascii_uppercase();
            return Some(match extension.as_str() {
                "WEBM" => "OPUS".to_string(),
                _ => extension,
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
    let options = ParseOptions::new().read_cover_art(false);
    let Some(tagged) = Probe::open(path)
        .ok()
        .and_then(|probe| probe.options(options).read().ok())
    else {
        return ProbedAudioFormat::default();
    };
    let props: &FileProperties = tagged.properties();
    ProbedAudioFormat {
        codec: codec_from_file_type(tagged.file_type(), path),
        bitrate_kbps: props.audio_bitrate().filter(|&b| b > 0),
        sample_rate_hz: props.sample_rate().filter(|&s| s > 0),
        duration_ms: Some(props.duration().as_millis() as u64).filter(|&ms| ms > 0),
    }
}
