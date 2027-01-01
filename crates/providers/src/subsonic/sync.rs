//! Navidrome write-back through the Subsonic API.

use super::NavidromeProvider;
use crate::ProviderError;
use crate::json::rows;
use crate::sync::{
    ServerPlaylist, ServerSync, ServerTrackState, require_id, require_name, stale_playlist,
};
use async_trait::async_trait;

impl NavidromeProvider {
    /// A change to what browsing shows; cached results would otherwise keep the old state.
    async fn write(&self, endpoint: &str, params: &[(&str, &str)]) -> Result<(), ProviderError> {
        self.client.change(endpoint, params).await?;
        self.browse_cache.invalidate_user_library();
        Ok(())
    }
}

#[async_trait]
impl ServerSync for NavidromeProvider {
    async fn report_play(&self, track_id: &str, started_at: i64) -> Result<(), ProviderError> {
        let time = started_at.saturating_mul(1000).to_string();
        let params = [
            ("id", require_id(track_id)?),
            ("time", &time),
            ("submission", "true"),
        ];
        // No cached page shows plays, so none is forgotten.
        self.client.change("scrobble.view", &params).await
    }

    async fn track_state(&self, track_id: &str) -> Result<ServerTrackState, ProviderError> {
        let params = [("id", require_id(track_id)?)];
        let response = self.client.get("getSong.view", &params).await?;
        let song = response
            .get("song")
            .ok_or_else(|| ProviderError::NotFound("Song not found on the server.".to_string()))?;
        Ok(ServerTrackState {
            // `starred` holds the date the song was starred and is absent otherwise.
            favorite: !song["starred"].is_null(),
            rating: Some(song["userRating"].as_u64().unwrap_or(0).min(5) as u8),
        })
    }

    async fn set_favorite(&self, track_id: &str, favorite: bool) -> Result<(), ProviderError> {
        let endpoint = if favorite { "star.view" } else { "unstar.view" };
        self.write(endpoint, &[("id", require_id(track_id)?)]).await
    }

    async fn set_rating(&self, track_id: &str, stars: u8) -> Result<(), ProviderError> {
        let rating = stars.min(5).to_string();
        self.write(
            "setRating.view",
            &[("id", require_id(track_id)?), ("rating", &rating)],
        )
        .await
    }

    async fn playlists(&self) -> Result<Vec<ServerPlaylist>, ProviderError> {
        let response = self.client.get("getPlaylists.view", &[]).await?;
        let own = self.config().username.trim();
        Ok(rows(&response["playlists"]["playlist"])
            .iter()
            // Only the owner may change a playlist, and smart playlists are read-only.
            .filter(|playlist| {
                let owner = playlist["owner"].as_str();
                playlist["readonly"] != true && owner.is_none_or(|o| o.eq_ignore_ascii_case(own))
            })
            .filter_map(|playlist| {
                Some(ServerPlaylist {
                    id: playlist["id"].as_str()?.to_string(),
                    name: playlist["name"].as_str()?.to_string(),
                    track_count: playlist["songCount"].as_u64().unwrap_or(0),
                })
            })
            .collect())
    }

    async fn create_playlist(&self, name: &str, track_ids: &[String]) -> Result<(), ProviderError> {
        let mut params = vec![("name", require_name(name)?)];
        params.extend(track_ids.iter().map(|id| ("songId", id.as_str())));
        self.write("createPlaylist.view", &params).await
    }

    async fn add_to_playlist(
        &self,
        playlist_id: &str,
        track_ids: &[String],
    ) -> Result<(), ProviderError> {
        if track_ids.is_empty() {
            return Ok(());
        }
        let mut params = vec![("playlistId", require_id(playlist_id)?)];
        params.extend(track_ids.iter().map(|id| ("songIdToAdd", id.as_str())));
        self.write("updatePlaylist.view", &params).await
    }

    async fn remove_from_playlist(
        &self,
        playlist_id: &str,
        index: usize,
        track_id: &str,
    ) -> Result<(), ProviderError> {
        let playlist_id = require_id(playlist_id)?;
        let params = [("id", playlist_id)];
        let response = self.client.get("getPlaylist.view", &params).await?;
        if response["playlist"]["entry"][index]["id"].as_str() != Some(track_id) {
            return Err(stale_playlist());
        }
        let index = index.to_string();
        self.write(
            "updatePlaylist.view",
            &[("playlistId", playlist_id), ("songIndexToRemove", &index)],
        )
        .await
    }

    async fn rename_playlist(&self, playlist_id: &str, name: &str) -> Result<(), ProviderError> {
        self.write(
            "updatePlaylist.view",
            &[
                ("playlistId", require_id(playlist_id)?),
                ("name", require_name(name)?),
            ],
        )
        .await
    }

    async fn delete_playlist(&self, playlist_id: &str) -> Result<(), ProviderError> {
        self.write("deletePlaylist.view", &[("id", require_id(playlist_id)?)])
            .await
    }
}
