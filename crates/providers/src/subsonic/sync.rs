//! Navidrome write-back through the Subsonic API.

use super::{parser, NavidromeProvider};
use crate::sync::{
    require_id, require_name, stale_playlist, ServerPlaylist, ServerSync, ServerTrackState,
};
use crate::ProviderError;
use async_trait::async_trait;
use serde_json::Value;

impl NavidromeProvider {
    /// Calls an endpoint and returns its `subsonic-response`. Subsonic reports failures as HTTP
    /// 200 with `status: "failed"`, so the body decides whether the call worked.
    async fn call(&self, endpoint: &str, params: &[(&str, &str)]) -> Result<Value, ProviderError> {
        let body = self.client.get_json(&self.config, endpoint, params).await?;
        parser::unwrap_subsonic_response(&body).cloned()
    }

    /// A request that changes something, so it is sent exactly once.
    async fn send_change(
        &self,
        endpoint: &str,
        params: &[(&str, &str)],
    ) -> Result<(), ProviderError> {
        let body = self
            .client
            .get_json_once(&self.config, endpoint, params)
            .await?;
        parser::unwrap_subsonic_response(&body)?;
        Ok(())
    }

    /// A change to what browsing shows; cached results would otherwise keep the old state.
    async fn write(&self, endpoint: &str, params: &[(&str, &str)]) -> Result<(), ProviderError> {
        self.send_change(endpoint, params).await?;
        self.browse_cache.invalidate_user_library();
        Ok(())
    }
}

#[async_trait]
impl ServerSync for NavidromeProvider {
    async fn report_play(&self, track_id: &str, started_at: i64) -> Result<(), ProviderError> {
        let time = started_at.saturating_mul(1000).to_string();
        self.send_change(
            "scrobble.view",
            &[
                ("id", require_id(track_id)?),
                ("time", &time),
                ("submission", "true"),
            ],
        )
        .await
    }

    async fn track_state(&self, track_id: &str) -> Result<ServerTrackState, ProviderError> {
        let response = self
            .call("getSong.view", &[("id", require_id(track_id)?)])
            .await?;
        let song = response
            .get("song")
            .ok_or_else(|| ProviderError::NotFound("Song not found on the server.".to_string()))?;
        let rating = song.get("userRating").and_then(Value::as_u64).unwrap_or(0);
        Ok(ServerTrackState {
            // `starred` holds the date the song was starred and is absent otherwise.
            favorite: song.get("starred").is_some_and(|v| !v.is_null()),
            rating: Some(rating.min(5) as u8),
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
        let response = self.call("getPlaylists.view", &[]).await?;
        let own = self.config.username.trim();
        let entries = response
            .get("playlists")
            .and_then(|p| p.get("playlist"))
            .and_then(Value::as_array);
        Ok(entries
            .into_iter()
            .flatten()
            // Only the owner may change a playlist, and smart playlists are read-only.
            .filter(|pl| {
                let owner = pl.get("owner").and_then(Value::as_str);
                let read_only = pl.get("readonly").and_then(Value::as_bool) == Some(true);
                !read_only && owner.is_none_or(|o| o.eq_ignore_ascii_case(own))
            })
            .filter_map(|pl| {
                Some(ServerPlaylist {
                    id: pl.get("id")?.as_str()?.to_string(),
                    name: pl.get("name")?.as_str()?.to_string(),
                    track_count: pl.get("songCount").and_then(Value::as_u64).unwrap_or(0),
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
        let response = self
            .call("getPlaylist.view", &[("id", playlist_id)])
            .await?;
        let entry_id = response
            .get("playlist")
            .and_then(|p| p.get("entry"))
            .and_then(|e| e.get(index))
            .and_then(|e| e.get("id"))
            .and_then(Value::as_str);
        if entry_id != Some(track_id) {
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
