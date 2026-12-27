use crate::DomainError;
use serde::{Deserialize, Serialize};
use std::path::Path;

/// A single track entry in an M3U/M3U8 file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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
        let mut pending_duration: Option<i64> = None;
        let mut pending_artist: Option<String> = None;
        let mut pending_title: Option<String> = None;
        // Some Windows programs start the file with a byte order mark.
        let content = content.strip_prefix('\u{feff}').unwrap_or(content);

        for raw_line in content.lines() {
            let line = raw_line.trim();
            if line.is_empty() {
                continue;
            }

            if let Some(info_content) = line.strip_prefix("#EXTINF:") {
                if let Some(comma_idx) = info_content.find(',') {
                    let dur_part = info_content[..comma_idx].trim();
                    let title_part = info_content[comma_idx + 1..].trim();

                    if let Ok(dur) = dur_part.parse::<i64>() {
                        pending_duration = Some(dur);
                    }

                    // Try to split into "Artist - Title"
                    if let Some(dash_idx) = title_part.find(" - ") {
                        let artist = title_part[..dash_idx].trim().to_string();
                        let title = title_part[dash_idx + 3..].trim().to_string();
                        pending_artist = if !artist.is_empty() {
                            Some(artist)
                        } else {
                            None
                        };
                        pending_title = if !title.is_empty() { Some(title) } else { None };
                    } else if !title_part.is_empty() {
                        pending_title = Some(title_part.to_string());
                    }
                }
                continue;
            }

            // Ignore other header directives and comments starting with #
            if line.starts_with('#') {
                continue;
            }

            // Normalise Windows path separators (\ -> /) for Linux compatibility
            let normalized_path = line.replace('\\', "/");

            let is_win_drive = normalized_path.len() >= 3
                && normalized_path.as_bytes()[0].is_ascii_alphabetic()
                && normalized_path.as_bytes()[1] == b':'
                && normalized_path.as_bytes()[2] == b'/';
            let resolved_path = if normalized_path.starts_with("file://")
                || normalized_path.starts_with("http://")
                || normalized_path.starts_with("https://")
                || normalized_path.starts_with('/')
                || is_win_drive
            {
                normalized_path
            } else if let Some(dir) = base_dir {
                let joined = dir.join(&normalized_path);
                // Canonicalise or simplify the path
                normalize_path(&joined)
            } else {
                normalized_path
            };

            entries.push(M3uEntry {
                path_or_uri: resolved_path,
                title: pending_title.take(),
                artist: pending_artist.take(),
                duration_seconds: pending_duration.take(),
            });
        }

        Ok(M3uPlaylist {
            name: playlist_name.to_string(),
            entries,
        })
    }

    /// Exports the playlist entries in the `#EXTM3U` format (UTF-8 M3U8).
    pub fn export_to_m3u8(
        playlist_name: &str,
        entries: &[M3uEntry],
        base_dir: Option<&Path>,
        use_relative_paths: bool,
    ) -> String {
        let mut out = String::from("#EXTM3U\n");
        out.push_str(&format!("#PLAYLIST:{playlist_name}\n\n"));

        for entry in entries {
            let dur = entry.duration_seconds.unwrap_or(-1);
            let title = entry.title.as_deref().unwrap_or("Unknown Title");
            let artist = entry.artist.as_deref().unwrap_or("Unknown Artist");

            out.push_str(&format!("#EXTINF:{dur},{artist} - {title}\n"));

            let path_to_write = if use_relative_paths {
                if let Some(base) = base_dir {
                    compute_relative_path(&entry.path_or_uri, base)
                } else {
                    entry.path_or_uri.clone()
                }
            } else {
                entry.path_or_uri.clone()
            };

            out.push_str(&path_to_write);
            out.push('\n');
        }

        out
    }
}

/// Simplifies and normalises a system path (removes redundant . and ..).
fn normalize_path(path: &Path) -> String {
    let mut components = Vec::new();
    let mut has_prefix = false;
    let mut has_root = false;

    for comp in path.components() {
        match comp {
            std::path::Component::Prefix(p) => {
                has_prefix = true;
                components.push(p.as_os_str().to_string_lossy().to_string());
            }
            std::path::Component::RootDir => {
                has_root = true;
            }
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                if components.len() > usize::from(has_prefix) {
                    components.pop();
                }
            }
            std::path::Component::Normal(s) => {
                components.push(s.to_string_lossy().to_string());
            }
        }
    }

    if has_prefix {
        components.join("/")
    } else if has_root {
        if components.is_empty() {
            "/".to_string()
        } else {
            format!("/{}", components.join("/"))
        }
    } else if components.is_empty() {
        ".".to_string()
    } else {
        components.join("/")
    }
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

    let clean_path = crate::paths::strip_file_uri_str(target_path);
    let base_raw = base_dir.to_string_lossy();
    let base_clean = crate::paths::strip_verbatim_prefix_str(&base_raw);

    if crate::paths::is_windows_path(&clean_path) || crate::paths::is_windows_path(&base_clean) {
        let target_norm = clean_path.replace('/', "\\");
        let base_norm = base_clean.replace('/', "\\");
        let base_trimmed = base_norm.trim_end_matches('\\');
        if crate::paths::starts_with_ignore_ascii_case(&target_norm, base_trimmed)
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
