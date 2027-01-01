use crate::DomainError;
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};

/// Preview item for renaming a track's file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RenamePreviewItem {
    pub track_id: i64,
    pub old_path: String,
    pub new_path: String,
    pub will_overwrite: bool,
    pub is_valid: bool,
    pub error: Option<String>,
}

/// Replaces characters that are not allowed in file and folder names with safe equivalents.
pub fn sanitize_filename_part(input: &str) -> String {
    let clean: String = input
        .chars()
        .map(|c| {
            let is_forbidden = matches!(c, '/' | '\\') || WINDOWS_FORBIDDEN_CHARS.contains(&c);
            if is_forbidden || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = clean.trim().trim_end_matches(['.', ' ']);
    if trimmed.is_empty() {
        // Tag values "." and ".." must not turn into directory navigation.
        let dots = clean.trim();
        let only_dots = !dots.is_empty() && dots.chars().all(|c| c == '.');
        return if only_dots {
            "_".repeat(dots.len())
        } else {
            "Unknown".to_string()
        };
    }
    let safe = if crate::paths::is_windows_reserved_name(trimmed) {
        format!("_{trimmed}")
    } else {
        trimmed.to_string()
    };
    truncate_to_bytes(&safe, MAX_TAG_PART_BYTES)
        .trim_end_matches(['.', ' '])
        .to_string()
}

/// Length limit of a single tag value in a file name (leaves room for the number and extension).
const MAX_TAG_PART_BYTES: usize = 200;

/// Truncates text to `max` bytes on a UTF-8 character boundary.
fn truncate_to_bytes(s: &str, max: usize) -> &str {
    if s.len() <= max {
        return s;
    }
    s[..s.floor_char_boundary(max)].trim_end()
}

/// Track metadata passed to the file name formatter.
#[derive(Debug, Clone, Default)]
pub struct RenamerTrackInfo<'a> {
    pub title: &'a str,
    pub artist: &'a str,
    pub album_artist: Option<&'a str>,
    pub album: Option<&'a str>,
    pub track_no: Option<i64>,
    pub disc_no: Option<i64>,
    pub ext: &'a str,
}

/// Formats a track's new file name from a foobar2000-style tag pattern.
///
/// Available tags:
/// - `%artist%`: artist
/// - `%albumartist%`: album artist (or artist)
/// - `%album%`: album title
/// - `%title%`: track title
/// - `%track%` / `%tracknumber%`: track number with a leading zero (e.g. 01, 05)
/// - `%disc%`: disc number
/// - `%ext%`: file extension
pub fn format_pattern_for_track(pattern: &str, info: &RenamerTrackInfo) -> String {
    let extension = info.ext.trim_start_matches('.').to_lowercase();
    let value_of = |tag: &str| {
        let value = match tag {
            "artist" => sanitize_filename_part(info.artist),
            "albumartist" => sanitize_filename_part(info.album_artist.unwrap_or(info.artist)),
            "album" => sanitize_filename_part(info.album.unwrap_or("Unknown Album")),
            "title" => sanitize_filename_part(info.title),
            "track" | "tracknumber" => format!("{:02}", info.track_no.unwrap_or(0).max(0)),
            "disc" => info.disc_no.filter(|no| *no > 0).unwrap_or(1).to_string(),
            "ext" => extension.clone(),
            _ => return None,
        };
        Some(value)
    };

    // One pass, so a tag value that looks like a placeholder stays as it is.
    let mut result = String::new();
    let mut rest = pattern;
    while let Some((before, after)) = rest.split_once('%') {
        result.push_str(before);
        let placeholder = after
            .split_once('%')
            .and_then(|(tag, tail)| Some((value_of(tag)?, tail)));
        if let Some((value, tail)) = placeholder {
            result.push_str(&value);
            rest = tail;
        } else {
            result.push('%');
            rest = after;
        }
    }
    result.push_str(rest);

    // If the pattern did not end with the extension, add it automatically
    if !result.to_lowercase().ends_with(&format!(".{extension}")) {
        result.push('.');
        result.push_str(&extension);
    }

    result
}

/// Maximum length of a single path component in bytes (the limit of most file systems).
pub const MAX_PATH_COMPONENT_BYTES: usize = 255;

/// Characters disallowed in Windows file and folder names (in addition to path separators and
/// ASCII control characters).
const WINDOWS_FORBIDDEN_CHARS: &[char] = &['<', '>', ':', '"', '|', '?', '*'];

fn invalid(reason: impl Into<String>) -> DomainError {
    DomainError::Validation(reason.into())
}

/// Validates a single literal/formatted filename or subfolder segment for cross-platform safety.
fn validate_renamed_segment(segment: &str) -> Result<(), DomainError> {
    let problem = if segment.len() > MAX_PATH_COMPONENT_BYTES {
        format!("Path component exceeds {MAX_PATH_COMPONENT_BYTES} bytes")
    } else if segment
        .chars()
        .any(|ch| WINDOWS_FORBIDDEN_CHARS.contains(&ch) || ch.is_control())
    {
        format!("Invalid character in path component: {segment}")
    } else if segment.ends_with(['.', ' ']) {
        format!("Path component must not end with a dot or space: {segment}")
    } else if crate::paths::is_windows_reserved_name(segment) {
        format!("Reserved Windows device name is not allowed: {segment}")
    } else {
        return Ok(());
    };
    Err(invalid(problem))
}

fn parent_of(path: &str) -> Result<&Path, DomainError> {
    Path::new(path)
        .parent()
        .ok_or_else(|| invalid("The file has no parent directory"))
}

/// Builds the full new path of a file, keeping the parent directory or building a folder structure.
///
/// The formatted name may contain subfolders (e.g. `%artist%/%album%/%track% - %title%`), but
/// the resulting path always lies inside the source file's directory: absolute paths,
/// `..` / `.` components, components longer than [`MAX_PATH_COMPONENT_BYTES`], Windows forbidden
/// characters, reserved device names, and trailing dots or spaces are rejected.
pub fn resolve_renamed_path(
    old_path_str: &str,
    formatted_name: &str,
) -> Result<PathBuf, DomainError> {
    let mut new_path = parent_of(old_path_str)?.to_path_buf();
    if formatted_name.trim().is_empty() {
        return Err(invalid("Empty file name"));
    }
    for component in Path::new(formatted_name).components() {
        match component {
            Component::Normal(part) => {
                let text = part
                    .to_str()
                    .ok_or_else(|| invalid("Path component is not valid UTF-8"))?;
                validate_renamed_segment(text)?;
                new_path.push(part);
            }
            Component::RootDir | Component::Prefix(_) => {
                return Err(invalid("The pattern must not create an absolute path"));
            }
            Component::ParentDir | Component::CurDir => {
                return Err(invalid(
                    "The pattern must not contain '.' or '..' components",
                ));
            }
        }
    }
    Ok(new_path)
}

/// Checks whether the target path (e.g. passed from the frontend) is an allowed rename
/// target for the file `old_path_str`: it must lie inside its directory and pass
/// [`resolve_renamed_path`] validation.
pub fn validate_rename_target(
    old_path_str: &str,
    target_path_str: &str,
) -> Result<PathBuf, DomainError> {
    let relative = Path::new(target_path_str)
        .strip_prefix(parent_of(old_path_str)?)
        .map_err(|_| invalid("The target path must lie in the source file's directory"))?;
    let relative = relative
        .to_str()
        .ok_or_else(|| invalid("The target path is not valid UTF-8"))?;
    resolve_renamed_path(old_path_str, relative)
}
