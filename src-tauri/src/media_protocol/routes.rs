//! The URLs of the media protocol: how they are built and what they may name.

use super::{DEFAULT_COVER_SIZE, MEDIA_SCHEME, media_origin};
use crate::commands::paths::{BACKGROUND_EXTENSIONS, IMAGE_EXTENSIONS};

/// Builds a media URL for a library track's embedded or folder artwork.
pub fn track_cover_url(track_id: i64, version: &str) -> String {
    format!(
        "{}/cover/track/{track_id}?s={DEFAULT_COVER_SIZE}&v={version}",
        media_origin()
    )
}

/// The version of a library track's own artwork: it changes when the file does, because answers
/// are cached for a year. `src/utils/trackCover.ts` builds the same one.
pub fn track_cover_version(modified_time: i64, file_size: i64) -> String {
    format!("{modified_time}-{file_size}")
}

/// Builds a media URL for the audio engine's currently loaded non-library track artwork.
pub fn current_cover_url(version: &str) -> String {
    format!(
        "{}/cover/current?s={DEFAULT_COVER_SIZE}&v={version}",
        media_origin()
    )
}

/// Builds a media URL for a content-addressed background file in `app_data/backgrounds/`.
pub fn background_url(file_name: &str) -> String {
    format!("{}/bg/{file_name}", media_origin())
}

/// Builds a media URL for a content-addressed custom radio station cover in `app_data/radio-covers/`.
pub fn radio_cover_url(file_name: &str) -> String {
    format!("{}/radio-cover/{file_name}", media_origin())
}

/// Builds a media URL for a content-addressed custom playlist cover in `app_data/playlist-covers/`.
pub fn playlist_cover_url(file_name: &str) -> String {
    format!("{}/playlist-cover/{file_name}", media_origin())
}

/// Validates a content-addressed playlist cover filename (`{sha256}.{ext}`).
pub fn is_valid_playlist_cover_filename(file_name: &str) -> bool {
    is_valid_hashed_filename(file_name, IMAGE_EXTENSIONS)
}

/// Parsed route targets accepted by the `auralune-media` protocol.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MediaRoute {
    AlbumCover {
        album_id: i64,
        size: u32,
    },
    TrackCover {
        track_id: i64,
        size: u32,
    },
    CurrentCover {
        size: u32,
    },
    Background {
        file_name: String,
    },
    RadioCover {
        file_name: String,
    },
    PlaylistCover {
        file_name: String,
    },
    ProviderCover {
        provider_id: String,
        cover_id: String,
    },
    TrackAudio {
        track_id: i64,
    },
}

fn parse_cover_size(query: Option<&str>) -> Option<u32> {
    let Some(q) = query else {
        return Some(DEFAULT_COVER_SIZE);
    };
    for pair in q.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (key, val) = pair.split_once('=').unwrap_or((pair, ""));
        if key == "s" {
            return match val {
                "256" => Some(256),
                "768" => Some(768),
                _ => None,
            };
        }
    }
    Some(DEFAULT_COVER_SIZE)
}

fn is_valid_hashed_filename(name: &str, allowed_extensions: &[&str]) -> bool {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return false;
    }
    let Some((stem, ext)) = name.split_once('.') else {
        return false;
    };
    // Single extension only, safe token stem, allow-listed media format.
    !ext.contains('.')
        && domain::paths::is_safe_file_token(stem)
        && allowed_extensions
            .iter()
            .any(|allowed| allowed.eq_ignore_ascii_case(ext))
}

fn parse_id(raw: &str) -> Option<i64> {
    raw.parse().ok().filter(|&id| id > 0)
}

/// Pure route parser for `auralune-media://localhost/...`, `https://auralune-media.localhost/...`,
/// or `/path?query` URIs.
pub fn parse_media_route(raw: &str) -> Option<MediaRoute> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\\') || trimmed.contains("..") {
        return None;
    }

    let path_and_query = if let Some(rest) = trimmed.strip_prefix(&format!("{MEDIA_SCHEME}://")) {
        let (_, path_part) = rest.split_once('/')?;
        path_part
    } else if let Some(rest) = trimmed.strip_prefix("https://auralune-media.localhost/") {
        rest
    } else if trimmed.contains("://") {
        // Reject unknown schemes (including plain http://auralune-media.localhost/).
        return None;
    } else {
        trimmed.trim_start_matches('/')
    };

    let (path, query) = match path_and_query.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (path_and_query, None),
    };

    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    match segments.as_slice() {
        ["cover", "album", id_str] => {
            let album_id = parse_id(id_str)?;
            let size = parse_cover_size(query)?;
            Some(MediaRoute::AlbumCover { album_id, size })
        }
        ["cover", "track", id_str] => {
            let track_id = parse_id(id_str)?;
            let size = parse_cover_size(query)?;
            Some(MediaRoute::TrackCover { track_id, size })
        }
        ["cover", "current"] => {
            let size = parse_cover_size(query)?;
            Some(MediaRoute::CurrentCover { size })
        }
        ["bg", file_name] => {
            if !is_valid_hashed_filename(file_name, BACKGROUND_EXTENSIONS) {
                return None;
            }
            Some(MediaRoute::Background {
                file_name: (*file_name).to_string(),
            })
        }
        ["audio", "track", id_str] => {
            let track_id = parse_id(id_str)?;
            Some(MediaRoute::TrackAudio { track_id })
        }
        ["radio-cover", file_name] => {
            if !is_valid_hashed_filename(file_name, IMAGE_EXTENSIONS) {
                return None;
            }
            Some(MediaRoute::RadioCover {
                file_name: (*file_name).to_string(),
            })
        }
        ["playlist-cover", file_name] => {
            if !is_valid_playlist_cover_filename(file_name) {
                return None;
            }
            Some(MediaRoute::PlaylistCover {
                file_name: (*file_name).to_string(),
            })
        }
        ["provider-cover", provider_id, encoded_id] => {
            if provider_id.is_empty()
                || !provider_id
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            {
                return None;
            }
            let cover_id = providers::decode_uri_segment(encoded_id)?;
            if cover_id.trim().is_empty() || cover_id.contains('\\') || cover_id.contains("..") {
                return None;
            }
            Some(MediaRoute::ProviderCover {
                provider_id: (*provider_id).to_string(),
                cover_id,
            })
        }
        _ => None,
    }
}
