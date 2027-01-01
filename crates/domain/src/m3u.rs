use crate::DomainError;
use crate::paths::{
    is_windows_path, starts_with_ignore_ascii_case, strip_file_uri_str, strip_verbatim_prefix_str,
};
use serde::{Deserialize, Serialize};
use std::path::{Component, Path};

/// A single track entry in an M3U/M3U8 file.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct M3uEntry {
    /// Path to a local file or a URI (e.g. file:// or http(s)://)
    pub path_or_uri: String,
    /// Optional track title from the #EXTINF directive
    pub title: Option<String>,
    /// Optional artist from the #EXTINF directive
    pub artist: Option<String>,
    /// Duration in seconds (-1 if unknown / a stream)
    pub duration_seconds: Option<i64>,
}

/// A parsed M3U/M3U8 playlist.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct M3uPlaylist {
    pub name: String,
    pub entries: Vec<M3uEntry>,
}

/// Result of importing an M3U/M3U8 playlist into the Auralune database.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ImportM3uResult {
    pub playlist_id: i64,
    pub playlist_name: String,
    pub total_entries: usize,
    pub matched_tracks: usize,
    pub missing_tracks: Vec<String>,
}

impl M3uPlaylist {
    /// Parses the contents of a UTF-8 `.m3u` or `.m3u8` file.
    /// If `base_dir` is given, relative paths are resolved against that directory.
    pub fn parse(
        content: &str,
        playlist_name: &str,
        base_dir: Option<&Path>,
    ) -> Result<Self, DomainError> {
        let mut entries = Vec::new();
        // What the last #EXTINF line says about the path that follows it.
        let mut pending = M3uEntry::default();
        // Some Windows programs start the file with a byte order mark.
        let content = content.strip_prefix('\u{feff}').unwrap_or(content);

        for line in content.lines().map(str::trim) {
            if let Some((duration, label)) = line
                .strip_prefix("#EXTINF:")
                .and_then(|info| info.split_once(','))
            {
                let (artist, title) = match label.split_once(" - ") {
                    Some((artist, title)) => (non_blank(artist), non_blank(title)),
                    None => (None, non_blank(label)),
                };
                pending = M3uEntry {
                    path_or_uri: String::new(),
                    title,
                    artist,
                    duration_seconds: duration.trim().parse().ok(),
                };
                continue;
            }
            // Other directives and comments.
            if line.is_empty() || line.starts_with('#') {
                continue;
            }

            // Normalise Windows path separators (\ -> /) for Linux compatibility
            let path = line.replace('\\', "/");
            let is_absolute = ["file://", "http://", "https://", "/"]
                .iter()
                .any(|start| path.starts_with(start))
                || is_windows_path(&path);
            let path_or_uri = match base_dir {
                Some(dir) if !is_absolute => normalize_path(&dir.join(&path)),
                _ => path,
            };
            entries.push(M3uEntry {
                path_or_uri,
                ..std::mem::take(&mut pending)
            });
        }

        Ok(M3uPlaylist {
            name: playlist_name.to_string(),
            entries,
        })
    }

    /// Exports the playlist entries in the `#EXTM3U` format (UTF-8 M3U8). Files inside
    /// `relative_to` are written relative to it.
    pub fn export_to_m3u8(
        playlist_name: &str,
        entries: &[M3uEntry],
        relative_to: Option<&Path>,
    ) -> String {
        // A tag may hold line breaks, and the rest of it would be read as a path.
        let one_line = |text: &str| text.replace(['\r', '\n'], " ");
        let mut out = format!("#EXTM3U\n#PLAYLIST:{}\n\n", one_line(playlist_name));
        for entry in entries {
            let duration = entry.duration_seconds.unwrap_or(-1);
            let artist = one_line(entry.artist.as_deref().unwrap_or("Unknown Artist"));
            let title = one_line(entry.title.as_deref().unwrap_or("Unknown Title"));
            let path = relative_to.map_or_else(
                || entry.path_or_uri.clone(),
                |folder| compute_relative_path(&entry.path_or_uri, folder),
            );
            out.push_str(&format!("#EXTINF:{duration},{artist} - {title}\n{path}\n"));
        }
        out
    }
}

fn non_blank(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_string())
}

/// `path` with forward slashes and without the redundant `.` and `..`.
fn normalize_path(path: &Path) -> String {
    let mut start = String::new();
    let mut names = Vec::new();
    for part in path.components() {
        match part {
            Component::Prefix(prefix) => start.push_str(&prefix.as_os_str().to_string_lossy()),
            Component::RootDir => start.push('/'),
            Component::CurDir => {}
            Component::ParentDir => {
                names.pop();
            }
            Component::Normal(name) => names.push(name.to_string_lossy()),
        }
    }
    format!("{start}{}", names.join("/"))
}

/// A relative path as a playlist line: one that starts with `#` would be read as a comment.
fn not_a_comment(relative: &str) -> String {
    if relative.starts_with('#') {
        return format!("./{relative}");
    }
    relative.to_string()
}

/// Computes the path of `target_path` relative to `base_dir`.
fn compute_relative_path(target_path: &str, base_dir: &Path) -> String {
    // If the target is a remote URI (http:// or https://), leave it unchanged.
    if target_path.starts_with("http://") || target_path.starts_with("https://") {
        return target_path.to_string();
    }

    let clean_path = strip_file_uri_str(target_path);
    let base_raw = base_dir.to_string_lossy();
    let base_clean = strip_verbatim_prefix_str(&base_raw);

    if is_windows_path(&clean_path) || is_windows_path(&base_clean) {
        let target_norm = clean_path.replace('/', "\\");
        let base_norm = base_clean.replace('/', "\\");
        let base_trimmed = base_norm.trim_end_matches('\\');
        if starts_with_ignore_ascii_case(&target_norm, base_trimmed)
            && target_norm.as_bytes().get(base_trimmed.len()) == Some(&b'\\')
        {
            return not_a_comment(&target_norm[base_trimmed.len() + 1..]);
        }
        return clean_path.into_owned();
    }

    let target = Path::new(clean_path.as_ref());
    if let Ok(rel) = target.strip_prefix(base_dir) {
        not_a_comment(&rel.to_string_lossy())
    } else {
        clean_path.into_owned()
    }
}
