//! Now-playing data of the stations that publish it.

use super::*;

const RADIO_API_TIMEOUT: Duration = Duration::from_secs(6);

/// Radio stations that provide a JSON REST API for live artwork.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StationApi {
    GensokyoRadio,
    NightwavePlaza,
}

/// Song metadata and artwork URL returned by a station's REST API.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StationNowPlaying {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub art_url: Option<String>,
}

/// Identifies whether a station exposes a supported REST metadata endpoint.
pub fn detect_station_api(station_id: &str, stream_url: &str) -> Option<StationApi> {
    let lower_id = station_id.trim().to_ascii_lowercase();
    let lower_url = stream_url.trim().to_ascii_lowercase();
    if lower_id == "gensokyo-radio" || lower_url.contains("gensokyoradio.net") {
        Some(StationApi::GensokyoRadio)
    } else if lower_id == "nightwave-plaza" || lower_url.contains("plaza.one") {
        Some(StationApi::NightwavePlaza)
    } else {
        None
    }
}

fn upgrade_to_https(url: &str) -> String {
    match url.strip_prefix("http://") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_string(),
    }
}

/// Normalizes an `ALBUMART` value returned by Gensokyo Radio into a public HTTPS URL.
pub fn normalize_gensokyo_album_art(raw: &str) -> Option<String> {
    const CDN: &str = "https://cdn.gensokyoradio.net";
    let art = raw.trim();
    if art.is_empty() {
        return None;
    }
    Some(if is_web_url(art) {
        upgrade_to_https(art)
    } else if art.starts_with('/') {
        format!("{CDN}{art}")
    } else if art.starts_with("images/") {
        format!("{CDN}/{art}")
    } else if art.contains('/') {
        format!("{CDN}/images/albums/{art}")
    } else {
        format!("{CDN}/images/albums/500/{art}")
    })
}

/// The song whose title, artist and album are under `keys`, unless nothing is known about it.
fn now_playing(
    song: &Value,
    keys: [&str; 3],
    art_url: Option<String>,
) -> Option<StationNowPlaying> {
    let [title, artist, album] =
        keys.map(|key| song[key].as_str().unwrap_or_default().trim().to_string());
    let is_known = !title.is_empty() || !artist.is_empty() || art_url.is_some();
    is_known.then_some(StationNowPlaying {
        title,
        artist,
        album,
        art_url,
    })
}

/// Extracts track info and cover art URL from `https://api.plaza.one/status`.
pub fn parse_nightwave_plaza_status(json: &Value) -> Option<StationNowPlaying> {
    let song = json.get("song")?;
    let art_url = song
        .get("artwork_src")
        .or_else(|| song.get("artwork_sm_src"))
        .and_then(Value::as_str)
        .map(|url| upgrade_to_https(url.trim()))
        .filter(|url| url.starts_with("https://"));
    now_playing(song, ["title", "artist", "album"], art_url)
}

/// Extracts track info and cover art URL from `https://gensokyoradio.net/api/station/playing/`.
pub fn parse_gensokyo_playing(json: &Value) -> Option<StationNowPlaying> {
    let art_url = json["MISC"]["ALBUMART"]
        .as_str()
        .and_then(normalize_gensokyo_album_art);
    now_playing(json.get("SONGINFO")?, ["TITLE", "ARTIST", "ALBUM"], art_url)
}

pub(super) async fn fetch_station_now_playing(api: StationApi) -> Option<StationNowPlaying> {
    let url = match api {
        StationApi::GensokyoRadio => "https://gensokyoradio.net/api/station/playing/",
        StationApi::NightwavePlaza => "https://api.plaza.one/status",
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
    match api {
        StationApi::GensokyoRadio => parse_gensokyo_playing(&json),
        StationApi::NightwavePlaza => parse_nightwave_plaza_status(&json),
    }
}
