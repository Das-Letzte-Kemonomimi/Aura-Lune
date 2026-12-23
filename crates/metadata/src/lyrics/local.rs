//! Lyrics that need no network: the .lrc file next to the track and the audio file's tags.

use super::{LyricsDto, parse_lrc_content};
use encoding_rs::Encoding;
use lofty::config::ParseOptions;
use lofty::file::TaggedFileExt;
use lofty::probe::Probe;
use lofty::tag::ItemKey;
use std::fs;
use std::path::Path;
use tracing::{debug, info};

/// Far above any real .lrc file; a larger one is something else.
const MAX_LRC_BYTES: u64 = 2 * 1024 * 1024;

/// Text of an .lrc file. Files without a byte order mark that are not UTF-8 are usually old
/// Japanese (Shift-JIS) or Chinese (GB18030) ones, so the encoding is guessed from the content.
fn decode_lrc(bytes: &[u8]) -> String {
    if let Some((encoding, bom_len)) = Encoding::for_bom(bytes) {
        return encoding
            .decode_without_bom_handling(&bytes[bom_len..])
            .0
            .into_owned();
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_string();
    }
    let mut detector = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Allow);
    detector.feed(bytes, true);
    let encoding = detector.guess(None, chardetng::Utf8Detection::Deny);
    debug!("Reading an LRC file as {}", encoding.name());
    encoding.decode_without_bom_handling(bytes).0.into_owned()
}

/// Tries to find a local .lrc file next to the audio track.
pub fn find_local_lrc(track_path: &str) -> Option<LyricsDto> {
    let lrc_path = Path::new(track_path).with_extension("lrc");
    let info = fs::metadata(&lrc_path).ok()?;
    if !info.is_file() || info.len() > MAX_LRC_BYTES {
        return None;
    }
    let lines = parse_lrc_content(&decode_lrc(&fs::read(&lrc_path).ok()?));
    if lines.is_empty() {
        return None;
    }
    info!("Loaded local LRC lyrics file: {lrc_path:?}");
    Some(LyricsDto {
        is_synced: true,
        lines,
        source: "local_lrc".to_string(),
        ..Default::default()
    })
}

/// Reads the lyrics stored in the audio file's tags (ID3v2 `USLT`, Vorbis `LYRICS` /
/// `UNSYNCEDLYRICS`, MP4 `©lyr`). Blocking.
pub fn find_embedded_lyrics(track_path: &str) -> Option<LyricsDto> {
    let options = ParseOptions::new()
        .read_properties(false)
        .read_cover_art(false);
    let file = match Probe::open(track_path).and_then(|probe| probe.options(options).read()) {
        Ok(file) => file,
        Err(e) => {
            debug!("No readable tags for embedded lyrics in {track_path}: {e}");
            return None;
        }
    };

    let texts: Vec<String> = file
        .tags()
        .iter()
        .flat_map(|tag| {
            [ItemKey::Lyrics, ItemKey::UnsyncLyrics]
                .into_iter()
                .flat_map(|key| tag.get_strings(key))
        })
        // Old ID3 taggers end lines with a bare CR.
        .map(|text| {
            text.replace("\r\n", "\n")
                .replace('\r', "\n")
                .trim()
                .to_string()
        })
        .filter(|text| !text.is_empty())
        .collect();

    // Timestamped text wins over plain text, whichever tag holds it. The key is no guide:
    // taggers put LRC into the "unsynchronized" ID3 frame too.
    let synced = texts
        .iter()
        .map(|text| parse_lrc_content(text))
        .find(|lines| !lines.is_empty());
    let (lines, plain_lyrics) = match synced {
        Some(lines) => (lines, None),
        None => (Vec::new(), Some(texts.into_iter().next()?)),
    };

    info!("Loaded lyrics embedded in {track_path}");
    Some(LyricsDto {
        is_synced: plain_lyrics.is_none(),
        lines,
        plain_lyrics,
        source: "embedded".to_string(),
        language: None,
    })
}

/// Lyrics that need no network: the .lrc file next to the track, else its tags. Blocking.
pub fn find_local_lyrics(track_path: &str) -> Option<LyricsDto> {
    find_local_lrc(track_path).or_else(|| find_embedded_lyrics(track_path))
}

pub(super) fn local_path_from_uri(path: &str) -> String {
    if path.starts_with("file://") {
        if let Ok(url) = reqwest::Url::parse(path)
            && let Ok(file_path) = url.to_file_path()
        {
            return file_path.to_string_lossy().into_owned();
        }
        return domain::paths::strip_file_uri_str(path).into_owned();
    }
    path.to_string()
}
