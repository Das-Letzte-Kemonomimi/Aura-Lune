//! Argument builders, path/format helpers, and stdout parsers for `yt-dlp` downloads.

use crate::commands::error::CommandError;
use serde::Deserialize;
use std::path::{Path, PathBuf};

pub const PROGRESS_PREFIX: &str = "AURALUNE_PROGRESS\t";
pub const DONE_PREFIX: &str = "AURALUNE_DONE\t";

/// Text goes through `%(…)j`: JSON is plain ASCII whatever code page yt-dlp writes in. The video's
/// fields carry an `info.` prefix here and none in `--print`.
pub const PROGRESS_TEMPLATE: &str = "download:AURALUNE_PROGRESS\t%(info.id)s\t%(info.title)j\t%(progress._percent_str)s\t%(progress.downloaded_bytes)s\t%(progress.total_bytes,progress.total_bytes_estimate)s\t%(progress.speed)s\t%(progress.eta)s\t%(info.n_entries)s";
pub const AFTER_MOVE_PRINT: &str = "after_move:AURALUNE_DONE\t%(id)s\t%(webpage_url)s\t%(filepath)j\t%(.{track,title,artists,artist,album,album_artist,release_year,release_date,track_number,disc_number,playlist_index,playlist_count,playlist_id,playlist_title,thumbnail,thumbnails,uploader,channel,duration})j\t%(n_entries)s";

/// yt-dlp `--audio-format` for the codec the UI asked for. `best` ("Original", the default)
/// copies the downloaded audio stream without re-encoding.
pub fn ytdlp_audio_format(requested: Option<&str>) -> &'static str {
    match requested.map(|f| f.trim().to_ascii_lowercase()).as_deref() {
        Some("flac") => "flac",
        Some("mp3") => "mp3",
        Some("opus") => "opus",
        Some("m4a") | Some("aac") => "m4a",
        Some("wav") => "wav",
        Some("ogg") | Some("vorbis") => "vorbis",
        _ => "best",
    }
}

/// Whether downloading `url` in this yt-dlp `--audio-format` requires `ffmpeg`: to convert, and for
/// YouTube even with "Original", because its audio comes in WebM.
pub fn needs_ffmpeg(audio_fmt: &str, url: &str) -> bool {
    audio_fmt != "best" || is_youtube_url(url)
}

/// What to tell someone who has no `ffmpeg`. "Original" is offered only where it works without.
pub fn ffmpeg_missing_message(audio_fmt: &str, url: &str) -> String {
    if is_youtube_url(url) {
        return "Downloading audio from YouTube requires ffmpeg. Install ffmpeg from your system package manager.".to_string();
    }
    format!(
        "Converting audio to {} requires ffmpeg. Install ffmpeg from your system package manager, or choose Original (no conversion).",
        audio_fmt.to_uppercase()
    )
}

/// Whether `path` is what the chosen format should have produced. With `--ignore-errors` a failed
/// conversion still reports a file: the one that was never converted.
pub fn is_expected_output(audio_fmt: &str, path: &Path) -> bool {
    let wanted = match audio_fmt {
        // "Original" leaves these as they come, although the library cannot import the last two.
        "best" => {
            return domain::paths::has_allowed_extension(path, domain::paths::AUDIO_EXTENSIONS)
                || domain::paths::has_allowed_extension(path, &["mka", "wma"]);
        }
        "vorbis" => "ogg",
        other => other,
    };
    domain::paths::has_allowed_extension(path, &[wanted])
}

/// Returns whether `ffmpeg` is available on the host `PATH` (outside AppImage `APPDIR`).
pub fn is_ffmpeg_available() -> bool {
    let host_path = crate::platform::env::host_path_without_appdir();
    crate::platform::env::find_executable_path_in_path(host_path.as_deref(), &["ffmpeg"]).is_some()
}

/// Normalizes a requested bitrate string for `--audio-quality`.
pub fn normalize_bitrate(bitrate: Option<&str>) -> &'static str {
    match bitrate.unwrap_or("0").trim().to_ascii_lowercase().as_str() {
        "320" | "320k" | "320kbps" => "320",
        "256" | "256k" | "256kbps" => "256",
        "192" | "192k" | "192kbps" => "192",
        "160" | "160k" | "160kbps" => "160",
        "128" | "128k" | "128kbps" => "128",
        "96" | "96k" | "96kbps" => "96",
        _ => "0",
    }
}

/// Normalizes the folder layout mode (`"flat"`, `"artist_album"`, `"playlist"`). Unset is
/// `"playlist"`, which is what the Downloads form shows then.
pub fn normalize_folder_structure(folder_structure: Option<&str>) -> &'static str {
    match folder_structure
        .map(|s| s.trim().to_ascii_lowercase())
        .as_deref()
    {
        Some("artist_album") => "artist_album",
        Some("flat") => "flat",
        _ => "playlist",
    }
}

/// Maps a YouTube Music provider item `(kind, external_id)` to `(url, is_playlist)`.
pub fn youtube_provider_item_url(
    kind: &str,
    external_id: &str,
) -> Result<(String, bool), CommandError> {
    let clean_id = external_id.trim();
    if clean_id.is_empty() || clean_id.chars().any(char::is_whitespace) {
        return Err(CommandError::validation(
            "Invalid YouTube Music item identifier.",
        ));
    }
    match kind.trim().to_ascii_lowercase().as_str() {
        "track" => Ok((
            format!("https://music.youtube.com/watch?v={clean_id}"),
            false,
        )),
        "playlist" => {
            let list_id = clean_id.strip_prefix("VL").unwrap_or(clean_id);
            Ok((
                format!("https://music.youtube.com/playlist?list={list_id}"),
                true,
            ))
        }
        "album" => {
            if clean_id.starts_with("MPREb_") {
                Ok((format!("https://music.youtube.com/browse/{clean_id}"), true))
            } else {
                let list_id = clean_id.strip_prefix("VL").unwrap_or(clean_id);
                Ok((
                    format!("https://music.youtube.com/playlist?list={list_id}"),
                    true,
                ))
            }
        }
        _ => Err(CommandError::validation(format!(
            "Unsupported item kind for download: {kind}"
        ))),
    }
}

/// Whether `url` is a YouTube or YouTube Music address. Only such a download may carry the
/// YouTube sign-in cookies and the player-client choice.
pub fn is_youtube_url(raw: &str) -> bool {
    let Ok(url) = url::Url::parse(raw.trim()) else {
        return false;
    };
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str().map(str::to_ascii_lowercase) else {
        return false;
    };
    host == "youtube.com" || host.ends_with(".youtube.com") || host == "youtu.be"
}

/// Resolves and validates the target download directory.
pub fn resolve_dest_dir(target_dir: Option<&str>) -> Result<PathBuf, CommandError> {
    if let Some(raw) = target_dir {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return crate::commands::paths::ensure_writable(Path::new(trimmed));
        }
    }

    let default_dir = crate::platform::paths::song_downloads_dir()
        .unwrap_or_else(|| PathBuf::from("./Music/Auralune"));
    crate::commands::paths::ensure_writable(&default_dir)
}

/// How many folders lie between the folder yt-dlp is started in and a video's own. yt-dlp does not
/// neutralise a title or id that is `..`, and each of the three that name a folder could be one.
pub const STAGING_DEPTH: usize = 3;

/// How much of a video's id names its folder: some sites make an id of the whole query of an
/// address, which no file name can hold.
pub const ID_BYTES: usize = 80;

/// Builds the `-o` template, relative to the folder yt-dlp is started in: a path of the user's in
/// it would have its `$NAME` and `~` expanded, and the files would end up somewhere else. Every
/// video gets its own folder, so two songs of one title do not overwrite each other.
pub fn build_output_template(folder_structure: Option<&str>) -> String {
    let template_rel = match normalize_folder_structure(folder_structure) {
        "artist_album" => {
            "%(album_artist,artists.0,artist,uploader,channel|Unknown Artist)s/%(album,playlist_title|Singles)s/%(playlist_index&{:02d} - |)s%(title)s.%(ext)s"
        }
        "playlist" => {
            "%(playlist_title,album,uploader,channel|Downloads)s/%(playlist_index&{:02d} - |)s%(title)s.%(ext)s"
        }
        _ => "%(title)s.%(ext)s",
    };
    format!(
        "{}%(id).{ID_BYTES}B/{template_rel}",
        "_/".repeat(STAGING_DEPTH)
    )
}

/// Format label for an imported file: the chosen target, or with "Original" the file's own extension.
pub fn imported_format_label(audio_fmt: &str, path: &Path) -> String {
    if audio_fmt != "best" {
        return audio_fmt.to_uppercase();
    }
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_uppercase)
        .unwrap_or_else(|| "ORIGINAL".to_string())
}

/// Parameters needed to construct `yt-dlp` download CLI arguments.
pub struct DownloadArgsSpec<'a> {
    pub url: &'a str,
    pub output_template: &'a str,
    pub audio_fmt: &'a str,
    pub bitrate: &'a str,
    pub is_playlist: bool,
    pub max_items: Option<u32>,
    pub selected_indices: &'a [usize],
    /// The YouTube sign-in cookie file, if the user is signed in. Used only for a YouTube URL.
    pub cookies_path: Option<&'a Path>,
    /// `true` for the retry with yt-dlp's default player clients.
    pub use_fallback_client: bool,
}

impl<'a> DownloadArgsSpec<'a> {
    /// The cookie file this run passes to yt-dlp: none for any site but YouTube, so a download
    /// from elsewhere never sees the YouTube session and cannot write into its file.
    pub fn cookies(&self) -> Option<&'a Path> {
        self.cookies_path.filter(|_| is_youtube_url(self.url))
    }

    /// `--extractor-args` value for this run, or `None` for yt-dlp's default player clients.
    ///
    /// A guest download of one track starts with the client playback uses, which skips the
    /// pre-roll wait; if that run fails, the caller runs it again with the defaults.
    ///
    /// A signed-in download keeps yt-dlp's defaults: `visionos` takes no cookies, so yt-dlp (read
    /// in 2026.12.12) drops it when signed in and is left with `web_music` alone, while its own
    /// signed-in defaults are the clients that list the formats of a Premium account.
    ///
    /// A playlist keeps them too: one run downloads all its tracks, so a track the first client
    /// cannot serve ("Made for kids" videos) would be skipped with no second run to fetch it.
    pub fn player_client_args(&self) -> Option<String> {
        if self.is_playlist || self.cookies().is_some() || !is_youtube_url(self.url) {
            return None;
        }
        providers::youtube::player_client_extractor_args(self.use_fallback_client)
    }
}

/// Builds the full `yt-dlp` argument vector for downloading audio with machine-readable progress.
pub fn build_download_args(spec: &DownloadArgsSpec<'_>) -> Vec<String> {
    let mut args = vec![
        // Never load the user's yt-dlp config: it could redirect output outside `dest_dir`.
        "--ignore-config".to_string(),
        "--newline".to_string(),
        // `--print` below makes yt-dlp quiet, which would drop the progress lines.
        "--progress".to_string(),
        // One bad song of a list must not end the run.
        "--ignore-errors".to_string(),
        "--progress-template".to_string(),
        PROGRESS_TEMPLATE.to_string(),
        // As playback does: YouTube audio comes in fragments, one at a time is several times slower.
        "--concurrent-fragments".to_string(),
        "4".to_string(),
    ];
    if let Some(extractor_args) = spec.player_client_args() {
        args.push("--extractor-args".to_string());
        args.push(extractor_args);
    }
    if let Some(cookies) = spec.cookies() {
        args.push("--cookies".to_string());
        args.push(cookies.to_string_lossy().into_owned());
    }

    if spec.is_playlist {
        args.push("--yes-playlist".to_string());
        if !spec.selected_indices.is_empty() {
            let items: Vec<String> = spec
                .selected_indices
                .iter()
                .filter(|&&i| i > 0)
                .map(|i| i.to_string())
                .collect();
            if !items.is_empty() {
                args.push("--playlist-items".to_string());
                args.push(items.join(","));
            }
        }
        if let Some(max) = spec.max_items
            && max > 0
        {
            args.push("--max-downloads".to_string());
            args.push(max.to_string());
        }
    } else {
        args.push("--no-playlist".to_string());
    }

    args.extend([
        "-f".to_string(),
        format!("{}/best", providers::youtube::YTDLP_AUDIO_FORMAT),
        "-S".to_string(),
        providers::youtube::StreamQuality::Best
            .format_sort()
            .to_string(),
        "-x".to_string(),
        "--audio-format".to_string(),
        spec.audio_fmt.to_string(),
        "--audio-quality".to_string(),
        spec.bitrate.to_string(),
    ]);
    // The app embeds the cover and writes the final tags: see `super::tags`. What yt-dlp writes is
    // left where that is not possible.
    args.extend([
        "--add-metadata".to_string(),
        "-o".to_string(),
        spec.output_template.to_string(),
        "--print".to_string(),
        AFTER_MOVE_PRINT.to_string(),
        "--".to_string(),
        spec.url.to_string(),
    ]);

    args
}

#[derive(Debug, Clone, PartialEq)]
pub struct ParsedProgress {
    pub video_id: Option<String>,
    pub title: Option<String>,
    pub percent: Option<f32>,
    pub downloaded_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub speed_bytes_per_sec: Option<f64>,
    pub eta_seconds: Option<u64>,
    /// How many songs of an album or playlist this run is going through.
    pub listed_entries: Option<usize>,
}

/// The details of a finished song this app reads from the JSON of [`AFTER_MOVE_PRINT`]. A value of
/// an unexpected kind counts as missing: every site fills these in its own way.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct YtDlpItemInfo {
    #[serde(deserialize_with = "lenient")]
    pub title: Option<String>,
    /// The name of the song, where the site knows that it is one.
    #[serde(deserialize_with = "lenient")]
    pub track: Option<String>,
    #[serde(deserialize_with = "lenient")]
    pub artists: Option<Vec<String>>,
    #[serde(deserialize_with = "lenient")]
    pub artist: Option<String>,
    #[serde(deserialize_with = "lenient")]
    pub album: Option<String>,
    #[serde(deserialize_with = "lenient")]
    pub album_artist: Option<String>,
    #[serde(deserialize_with = "lenient")]
    pub release_year: Option<u32>,
    /// `YYYYMMDD`.
    #[serde(deserialize_with = "lenient")]
    pub release_date: Option<String>,
    #[serde(deserialize_with = "lenient")]
    pub track_number: Option<u32>,
    #[serde(deserialize_with = "lenient")]
    pub disc_number: Option<u32>,
    #[serde(deserialize_with = "lenient")]
    pub playlist_index: Option<u32>,
    #[serde(deserialize_with = "lenient")]
    pub playlist_count: Option<u32>,
    #[serde(deserialize_with = "lenient")]
    pub playlist_id: Option<String>,
    #[serde(deserialize_with = "lenient")]
    pub playlist_title: Option<String>,
    #[serde(deserialize_with = "lenient")]
    pub thumbnail: Option<String>,
    #[serde(deserialize_with = "lenient")]
    pub thumbnails: Option<Vec<YtDlpThumbnail>>,
    #[serde(deserialize_with = "lenient")]
    pub uploader: Option<String>,
    #[serde(deserialize_with = "lenient")]
    pub channel: Option<String>,
    /// In seconds.
    #[serde(deserialize_with = "lenient")]
    pub duration: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct YtDlpThumbnail {
    pub url: String,
}

fn lenient<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).ok())
}

#[derive(Debug, Clone, PartialEq)]
pub enum YtDlpStdoutLine {
    Progress(ParsedProgress),
    ItemDone {
        video_id: Option<String>,
        source_url: Option<String>,
        filepath: PathBuf,
        info: Option<Box<YtDlpItemInfo>>,
        /// As in [`ParsedProgress`]: a song already on disk has this line only.
        listed_entries: Option<usize>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct YtDlpError {
    pub video_id: Option<String>,
    pub message: String,
}

fn clean_field(raw: &str) -> Option<&str> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "NA" || trimmed == "None" {
        None
    } else {
        Some(trimmed)
    }
}

/// A field printed with `%(…)j`, or the text as it stands.
fn text_field(raw: &str) -> Option<String> {
    let raw = clean_field(raw)?;
    serde_json::from_str::<Option<String>>(raw).unwrap_or_else(|_| Some(raw.to_string()))
}

fn parse_percent(raw: &str) -> Option<f32> {
    let s = clean_field(raw)?.trim_end_matches('%').trim();
    let val = s.parse::<f32>().ok()?;
    if val.is_finite() {
        Some(val.clamp(0.0, 100.0))
    } else {
        None
    }
}

fn parse_u64_field(raw: &str) -> Option<u64> {
    let s = clean_field(raw)?;
    if let Ok(v) = s.parse::<u64>() {
        return Some(v);
    }
    let f = s.parse::<f64>().ok()?;
    if f.is_finite() && f >= 0.0 {
        Some(f.round() as u64)
    } else {
        None
    }
}

fn parse_count(raw: &str) -> Option<usize> {
    parse_u64_field(raw).map(|n| n as usize)
}

fn parse_f64_field(raw: &str) -> Option<f64> {
    let val = clean_field(raw)?.parse::<f64>().ok()?;
    if val.is_finite() && val >= 0.0 {
        Some(val)
    } else {
        None
    }
}

/// Parses one line of `yt-dlp` stdout produced by `--progress-template` or `--print after_move:`.
pub fn parse_stdout_line(line: &str) -> Option<YtDlpStdoutLine> {
    let trimmed = line.trim_end_matches(['\r', '\n']);
    if let Some(rest) = trimmed.strip_prefix(PROGRESS_PREFIX) {
        let fields: Vec<&str> = rest.split('\t').collect();
        if fields.len() < 7 {
            return None;
        }
        return Some(YtDlpStdoutLine::Progress(ParsedProgress {
            video_id: clean_field(fields[0]).map(str::to_string),
            title: text_field(fields[1]),
            percent: parse_percent(fields[2]),
            downloaded_bytes: parse_u64_field(fields[3]),
            total_bytes: parse_u64_field(fields[4]),
            speed_bytes_per_sec: parse_f64_field(fields[5]),
            eta_seconds: parse_u64_field(fields[6]),
            listed_entries: fields.get(7).and_then(|raw| parse_count(raw)),
        }));
    }

    if let Some(rest) = trimmed.strip_prefix(DONE_PREFIX) {
        let fields: Vec<&str> = rest.split('\t').collect();
        if fields.len() < 3 {
            return None;
        }
        let filepath = text_field(fields[2])?;
        return Some(YtDlpStdoutLine::ItemDone {
            video_id: clean_field(fields[0]).map(str::to_string),
            source_url: clean_field(fields[1]).map(str::to_string),
            filepath: PathBuf::from(filepath),
            info: fields
                .get(3)
                .and_then(|json| serde_json::from_str(json).ok()),
            listed_entries: fields.get(4).and_then(|raw| parse_count(raw)),
        });
    }

    None
}

/// Parses an `ERROR:` line of yt-dlp's stderr. It names a video as `[extractor] id: …`; errors about
/// a whole list (`[youtube:tab]`), a transfer (`[download]`) or a conversion name none.
pub fn parse_error_line(line: &str) -> Option<YtDlpError> {
    let message = line.trim().strip_prefix("ERROR: ")?;
    let named = message.strip_prefix('[').and_then(|rest| {
        let (extractor, rest) = rest.split_once("] ")?;
        let (id, reason) = rest.split_once(": ")?;
        (!extractor.contains(':') && !id.contains(char::is_whitespace)).then_some((id, reason))
    });
    Some(match named {
        Some((id, reason)) => YtDlpError {
            video_id: Some(id.to_string()),
            message: reason.to_string(),
        },
        None => YtDlpError {
            video_id: None,
            message: message.to_string(),
        },
    })
}

#[cfg(test)]
#[path = "args_test.rs"]
mod tests;
