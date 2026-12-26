//! Playlist domain.

use serde::{Deserialize, Serialize};

/// A song that shows its own cover, because it belongs to no album.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackCoverRef {
    pub track_id: i64,
    pub modified_time: i64,
    pub file_size: i64,
}

/// A playlist in the domain.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Playlist {
    pub id: i64,
    pub name: String,
    pub created_at: i64,
    pub track_count: usize,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub total_duration_ms: i64,
    #[serde(default)]
    pub cover_urls: Vec<String>,
    #[serde(default)]
    pub cover_album_ids: Vec<i64>,
    /// For each of `cover_urls`, the song whose own cover is shown instead of the album's.
    #[serde(skip)]
    pub cover_tracks: Vec<Option<TrackCoverRef>>,
    #[serde(default)]
    pub custom_cover_url: Option<String>,
    #[serde(default)]
    pub preview_artists: Vec<String>,
    #[serde(default)]
    pub has_hi_res: bool,
}
