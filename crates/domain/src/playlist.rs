//! Playlist domain.

use serde::{Deserialize, Serialize};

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
    #[serde(default)]
    pub custom_cover_url: Option<String>,
    #[serde(default)]
    pub preview_artists: Vec<String>,
    #[serde(default)]
    pub has_hi_res: bool,
}
