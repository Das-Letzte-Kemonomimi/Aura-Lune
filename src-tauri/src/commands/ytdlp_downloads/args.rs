//! Argument builders, path/format helpers, and stdout parsers for `yt-dlp` downloads.

use crate::commands::error::CommandError;
use providers::CatalogItemKind;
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

/// The address of a YouTube Music item, and whether it is a list.
pub fn youtube_provider_item_url(
    kind: CatalogItemKind,
    external_id: &str,
) -> Result<(String, bool), CommandError> {
    let id = external_id.trim();
    if id.is_empty() || id.chars().any(char::is_whitespace) {
        return Err(CommandError::validation(
            "Invalid YouTube Music item identifier.",
        ));
    }
    let (page, is_list) = match kind {
        CatalogItemKind::Track => (format!("watch?v={id}"), false),
        CatalogItemKind::Album if id.starts_with("MPREb_") => (format!("browse/{id}"), true),
        CatalogItemKind::Album | CatalogItemKind::Playlist => {
            let list_id = id.strip_prefix("VL").unwrap_or(id);
            (format!("playlist?list={list_id}"), true)
        }
        CatalogItemKind::Artist => {
            return Err(CommandError::validation(
                "Unsupported item kind for download: artist",
            ));
        }
    };
    Ok((format!("https://music.youtube.com/{page}"), is_list))
}

/// Whether `url` is a YouTube or YouTube Music address. Only such a download may carry the
/// YouTube sign-in cookies and the player-client choice.
pub fn is_youtube_url(raw: &str) -> bool {
    url::Url::parse(raw.trim()).is_ok_and(|url| {
        url.scheme() == "https"
            && url.host_str().is_some_and(|host| {
                // The parser has made it lower case.
                host == "youtube.com" || host.ends_with(".youtube.com") || host == "youtu.be"
            })
    })
}

/// Resolves and validates the target download directory.
pub fn resolve_dest_dir(target_dir: Option<&str>) -> Result<PathBuf, CommandError> {
    let chosen = target_dir.map(str::trim).filter(|dir| !dir.is_empty());
    let dir = chosen
        .map(PathBuf::from)
        .or_else(crate::platform::paths::song_downloads_dir)
        .unwrap_or_else(|| PathBuf::from("./Music/Auralune"));
    crate::commands::paths::ensure_writable(&dir)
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
        .map_or_else(|| "ORIGINAL".to_string(), str::to_ascii_uppercase)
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
    /// `true` for the run with yt-dlp's default player clients.
    pub use_fallback_client: bool,
    /// A file with what [`skip_config`] returns, if an earlier run has delivered songs of the list.
    pub skip_config: Option<&'a Path>,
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
    /// pre-roll wait; if that run fails, the caller runs it again with the defaults. A list goes the
    /// other way round: that client cannot serve every song ("Made for kids" videos), so it only
    /// gets what YouTube refused to the defaults.
    ///
    /// A signed-in download keeps yt-dlp's defaults: `visionos` takes no cookies, so yt-dlp (read
    /// in 2026.12.12) drops it when signed in and is left with `web_music` alone, while its own
    /// signed-in defaults are the clients that list the formats of a Premium account.
    pub fn player_client_args(&self) -> Option<String> {
        if self.cookies().is_some() || !is_youtube_url(self.url) {
            return None;
        }
        providers::youtube::player_client_extractor_args(self.use_fallback_client)
    }
}

/// Builds the full `yt-dlp` argument vector for downloading audio with machine-readable progress.
/// The yt-dlp configuration that leaves out these videos. A file, because the ids of a long list do
/// not fit in a command line on Windows.
pub fn skip_config(ids: &[String]) -> String {
    let skip = ids.iter().map(|id| format!("id!='{id}'"));
    format!("--match-filters \"{}\"\n", Vec::from_iter(skip).join(" & "))
}

pub fn build_download_args(spec: &DownloadArgsSpec<'_>) -> Vec<String> {
    let mut args: Vec<String> = Vec::new();
    let mut add = |more: &[&str]| args.extend(more.iter().map(ToString::to_string));
    // Never load the user's yt-dlp config: it could redirect output outside `dest_dir`.
    add(&["--ignore-config", "--newline"]);
    // `--print` below makes yt-dlp quiet, which would drop the progress lines.
    add(&["--progress", "--progress-template", PROGRESS_TEMPLATE]);
    // One bad song of a list must not end the run.
    add(&["--ignore-errors"]);
    // As playback does: YouTube audio comes in fragments, one at a time is several times slower.
    add(&["--concurrent-fragments", "4"]);
    if let Some(clients) = spec.player_client_args() {
        add(&["--extractor-args", &clients]);
    }
    if let Some(cookies) = spec.cookies() {
        add(&["--cookies", &cookies.to_string_lossy()]);
    }

    if spec.is_playlist {
        add(&["--yes-playlist"]);
        let selected = spec.selected_indices.iter().filter(|&&index| index > 0);
        let selected: Vec<String> = selected.map(ToString::to_string).collect();
        if !selected.is_empty() {
            add(&["--playlist-items", &selected.join(",")]);
        }
        if let Some(max) = spec.max_items.filter(|&max| max > 0) {
            add(&["--max-downloads", &max.to_string()]);
        }
        if let Some(file) = spec.skip_config {
            add(&["--config-locations", &file.to_string_lossy()]);
        }
    } else {
        add(&["--no-playlist"]);
    }

    add(&[
        "-f",
        &format!("{}/best", providers::youtube::YTDLP_AUDIO_FORMAT),
        "-S",
        &providers::youtube::StreamQuality::Best.format_sort(),
        "-x",
        "--audio-format",
        spec.audio_fmt,
        "--audio-quality",
        spec.bitrate,
    ]);
    // The app embeds the cover and writes the final tags: see `super::tags`. What yt-dlp writes is
    // left where that is not possible.
    add(&["--add-metadata", "-o", spec.output_template]);
    add(&["--print", AFTER_MOVE_PRINT, "--", spec.url]);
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

/// A song yt-dlp is through with.
#[derive(Debug, Clone, PartialEq)]
pub struct YtDlpDoneLine {
    pub video_id: Option<String>,
    pub source_url: Option<String>,
    pub filepath: PathBuf,
    pub info: Option<Box<YtDlpItemInfo>>,
    /// As in [`ParsedProgress`]: a song already on disk has this line only.
    pub listed_entries: Option<usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum YtDlpStdoutLine {
    Progress(ParsedProgress),
    ItemDone(YtDlpDoneLine),
}

#[derive(Debug, Clone, PartialEq)]
pub struct YtDlpError {
    pub video_id: Option<String>,
    pub message: String,
}

fn clean_field(raw: &str) -> Option<&str> {
    Some(raw.trim()).filter(|text| !matches!(*text, "" | "NA" | "None"))
}

/// A field printed with `%(…)j`, or the text as it stands.
fn text_field(raw: &str) -> Option<String> {
    let raw = clean_field(raw)?;
    serde_json::from_str::<Option<String>>(raw).unwrap_or_else(|_| Some(raw.to_string()))
}

fn number_field(raw: &str) -> Option<f64> {
    let number = clean_field(raw)?.trim_end_matches('%').trim().parse().ok();
    number.filter(|number: &f64| number.is_finite() && *number >= 0.0)
}

fn count_field(raw: &str) -> Option<u64> {
    number_field(raw).map(|number| number.round() as u64)
}

/// Parses one line of `yt-dlp` stdout produced by `--progress-template` or `--print after_move:`.
pub fn parse_stdout_line(line: &str) -> Option<YtDlpStdoutLine> {
    let line = line.trim_end_matches(['\r', '\n']);
    if let Some(rest) = line.strip_prefix(PROGRESS_PREFIX) {
        let fields: Vec<&str> = rest.split('\t').collect();
        let [
            id,
            title,
            percent,
            downloaded,
            total,
            speed,
            eta,
            listed @ ..,
        ] = fields.as_slice()
        else {
            return None;
        };
        return Some(YtDlpStdoutLine::Progress(ParsedProgress {
            video_id: clean_field(id).map(str::to_string),
            title: text_field(title),
            percent: number_field(percent).map(|percent| percent.min(100.0) as f32),
            downloaded_bytes: count_field(downloaded),
            total_bytes: count_field(total),
            speed_bytes_per_sec: number_field(speed),
            eta_seconds: count_field(eta),
            listed_entries: listed_entries(listed),
        }));
    }

    let fields: Vec<&str> = line.strip_prefix(DONE_PREFIX)?.split('\t').collect();
    let [id, page, path, rest @ ..] = fields.as_slice() else {
        return None;
    };
    Some(YtDlpStdoutLine::ItemDone(YtDlpDoneLine {
        video_id: clean_field(id).map(str::to_string),
        source_url: clean_field(page).map(str::to_string),
        filepath: PathBuf::from(text_field(path)?),
        info: rest
            .first()
            .and_then(|json| serde_json::from_str(json).ok()),
        listed_entries: listed_entries(rest.get(1..).unwrap_or_default()),
    }))
}

fn listed_entries(fields: &[&str]) -> Option<usize> {
    count_field(fields.first()?).map(|count| count as usize)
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
    let (video_id, message) = named.map_or((None, message), |(id, reason)| (Some(id), reason));
    Some(YtDlpError {
        video_id: video_id.map(str::to_string),
        message: message.to_string(),
    })
}

#[cfg(test)]
#[path = "args_test.rs"]
mod tests;
