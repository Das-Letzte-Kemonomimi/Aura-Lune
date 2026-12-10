//! Writing back to a self-hosted server: plays, favorites, ratings and playlist edits.
//!
//! Reading stays on [`MusicProvider`](crate::MusicProvider); a provider that can also change
//! the server returns this trait from `MusicProvider::server_sync`.

use crate::ProviderError;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};

/// What the server knows about one track for the signed-in user.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ServerTrackState {
    pub favorite: bool,
    /// Stars from 0 (unrated) to 5; `None` when the server has no star ratings.
    pub rating: Option<u8>,
}

/// A playlist on the server that the signed-in user can edit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ServerPlaylist {
    pub id: String,
    pub name: String,
    pub track_count: u64,
}

#[async_trait]
pub trait ServerSync: Send + Sync {
    /// Records one play that started at `started_at` (Unix seconds).
    async fn report_play(&self, track_id: &str, started_at: i64) -> Result<(), ProviderError>;

    async fn track_state(&self, track_id: &str) -> Result<ServerTrackState, ProviderError>;

    async fn set_favorite(&self, track_id: &str, favorite: bool) -> Result<(), ProviderError>;

    /// Sets 1–5 stars, or clears the rating with 0.
    async fn set_rating(&self, track_id: &str, stars: u8) -> Result<(), ProviderError>;

    async fn playlists(&self) -> Result<Vec<ServerPlaylist>, ProviderError>;

    async fn create_playlist(&self, name: &str, track_ids: &[String]) -> Result<(), ProviderError>;

    async fn add_to_playlist(
        &self,
        playlist_id: &str,
        track_ids: &[String],
    ) -> Result<(), ProviderError>;

    /// Removes the entry at `index` (0-based, playlist order). Fails without changing anything
    /// when that entry is no longer `track_id`, so a stale view cannot remove another song.
    async fn remove_from_playlist(
        &self,
        playlist_id: &str,
        index: usize,
        track_id: &str,
    ) -> Result<(), ProviderError>;

    async fn rename_playlist(&self, playlist_id: &str, name: &str) -> Result<(), ProviderError>;

    async fn delete_playlist(&self, playlist_id: &str) -> Result<(), ProviderError>;
}

/// A trimmed, non-empty server ID.
pub(crate) fn require_id(id: &str) -> Result<&str, ProviderError> {
    let id = id.trim();
    if id.is_empty() {
        return Err(ProviderError::Validation(
            "The server item ID must not be empty.".to_string(),
        ));
    }
    Ok(id)
}

/// A trimmed, non-empty playlist name.
pub(crate) fn require_name(name: &str) -> Result<&str, ProviderError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(ProviderError::Validation(
            "The playlist name must not be empty.".to_string(),
        ));
    }
    Ok(name)
}

pub(crate) fn stale_playlist() -> ProviderError {
    ProviderError::Validation(
        "The playlist changed on the server. Open it again and retry.".to_string(),
    )
}
