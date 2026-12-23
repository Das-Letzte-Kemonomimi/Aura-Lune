//! Now-playing data of the stations that publish it.

use super::*;

const GENSOKYO_PLAYING_API: &str = "https://gensokyoradio.net/api/station/playing/";

const NIGHTWAVE_PLAZA_API: &str = "https://api.plaza.one/status";

const RADIO_API_TIMEOUT: Duration = Duration::from_secs(6);

/// Recognized radio stations that provide a JSON REST API for live artwork.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StationApiKind {
    GensokyoRadio,
    NightwavePlaza,
    None,
}

/// Song metadata and artwork URL returned by a station's REST API.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StationNowPlaying {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub art_url: Option<String>,
}

/// Identifies whether a station exposes a supported REST metadata endpoint.
pub fn detect_station_api(station_id: &str, stream_url: &str) -> StationApiKind {
    let lower_id = station_id.trim().to_ascii_lowercase();
    let lower_url = stream_url.trim().to_ascii_lowercase();
    if lower_id == "gensokyo-radio" || lower_url.contains("gensokyoradio.net") {
        StationApiKind::GensokyoRadio
    } else if lower_id == "nightwave-plaza" || lower_url.contains("plaza.one") {
        StationApiKind::NightwavePlaza
    } else {
        StationApiKind::None
    }
}

/// Normalizes an `ALBUMART` value returned by Gensokyo Radio into a public HTTPS URL.
pub fn normalize_gensokyo_album_art(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with("https://") {
        return Some(trimmed.to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("http://") {
        return Some(format!("https://{rest}"));
    }
    if trimmed.starts_with('/') {
        return Some(format!("https://cdn.gensokyoradio.net{trimmed}"));
    }
    if trimmed.starts_with("images/") {
        return Some(format!("https://cdn.gensokyoradio.net/{trimmed}"));
    }
    if trimmed.contains('/') {
        return Some(format!(
            "https://cdn.gensokyoradio.net/images/albums/{trimmed}"
        ));
    }
    Some(format!(
        "https://cdn.gensokyoradio.net/images/albums/500/{trimmed}"
    ))
}

/// Extracts track info and cover art URL from `https://api.plaza.one/status`.
pub fn parse_nightwave_plaza_status(json: &Value) -> Option<StationNowPlaying> {
    let song = json.get("song")?;
    let title = song
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let artist = song
        .get("artist")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let album = song
        .get("album")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let art_url = song
        .get("artwork_src")
        .or_else(|| song.get("artwork_sm_src"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            if let Some(rest) = s.strip_prefix("http://") {
                format!("https://{rest}")
            } else {
                s.to_string()
            }
        })
        .filter(|s| s.starts_with("https://"));

    if title.is_empty() && artist.is_empty() && art_url.is_none() {
        return None;
    }
    Some(StationNowPlaying {
        title,
        artist,
        album,
        art_url,
    })
}

/// Extracts track info and cover art URL from `https://gensokyoradio.net/api/station/playing/`.
pub fn parse_gensokyo_playing(json: &Value) -> Option<StationNowPlaying> {
    let song = json.get("SONGINFO")?;
    let title = song
        .get("TITLE")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let artist = song
        .get("ARTIST")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let album = song
        .get("ALBUM")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let art_url = json
        .get("MISC")
        .and_then(|m| m.get("ALBUMART"))
        .and_then(|v| v.as_str())
        .and_then(normalize_gensokyo_album_art)
        .filter(|s| s.starts_with("https://"));

    if title.is_empty() && artist.is_empty() && art_url.is_none() {
        return None;
    }
    Some(StationNowPlaying {
        title,
        artist,
        album,
        art_url,
    })
}

pub(super) async fn fetch_station_now_playing(kind: StationApiKind) -> Option<StationNowPlaying> {
    let url = match kind {
        StationApiKind::GensokyoRadio => GENSOKYO_PLAYING_API,
        StationApiKind::NightwavePlaza => NIGHTWAVE_PLAZA_API,
        StationApiKind::None => return None,
    };
    let client = metadata::http::build_client(RADIO_API_TIMEOUT).ok()?;
    let resp = tokio::time::timeout(RADIO_API_TIMEOUT, client.get(url).send())
        .await
        .ok()?
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let json: Value = resp.json().await.ok()?;
    match kind {
        StationApiKind::GensokyoRadio => parse_gensokyo_playing(&json),
        StationApiKind::NightwavePlaza => parse_nightwave_plaza_status(&json),
        StationApiKind::None => None,
    }
}
