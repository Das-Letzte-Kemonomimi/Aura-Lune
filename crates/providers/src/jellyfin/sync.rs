//! Jellyfin write-back: played state, favorites and playlists.

use super::JellyfinProvider;
use super::parser::is_track;
use crate::ProviderError;
use crate::json::rows;
use crate::model::encode_uri_segment;
use crate::sync::{
    ServerPlaylist, ServerSync, ServerTrackState, require_id, require_name, stale_playlist,
};
use async_trait::async_trait;
use reqwest::Method;
use serde_json::{Value, json};

impl JellyfinProvider {
    /// A change to what browsing shows; cached results would otherwise keep the old state.
    async fn write(
        &self,
        method: Method,
        path: &str,
        params: &[(&str, &str)],
        body: Option<&Value>,
    ) -> Result<(), ProviderError> {
        self.client.send_write(method, path, params, body).await?;
        self.browse_cache.invalidate_user_library();
        Ok(())
    }
}

#[async_trait]
impl ServerSync for JellyfinProvider {
    async fn report_play(&self, track_id: &str, _started_at: i64) -> Result<(), ProviderError> {
        // Sent while the track is still playing, so the server's own clock is the play date.
        let path = format!(
            "UserPlayedItems/{}",
            encode_uri_segment(require_id(track_id)?)
        );
        let user = [("userId", self.client.user_id())];
        // No cached page shows plays, so none is forgotten.
        self.client
            .send_write(Method::POST, &path, &user, None)
            .await
    }

    async fn track_state(&self, track_id: &str) -> Result<ServerTrackState, ProviderError> {
        let item = self.client.item(require_id(track_id)?).await?;
        Ok(ServerTrackState {
            favorite: item["UserData"]["IsFavorite"] == true,
            rating: None,
        })
    }

    async fn set_favorite(&self, track_id: &str, favorite: bool) -> Result<(), ProviderError> {
        let id = encode_uri_segment(require_id(track_id)?);
        let method = if favorite {
            Method::POST
        } else {
            Method::DELETE
        };
        self.write(
            method,
            &format!("UserFavoriteItems/{id}"),
            &[("userId", self.client.user_id())],
            None,
        )
        .await
    }

    async fn set_rating(&self, _track_id: &str, _stars: u8) -> Result<(), ProviderError> {
        Err(ProviderError::Unsupported(
            "Jellyfin has no star ratings. Use favorites instead.".to_string(),
        ))
    }

    async fn playlists(&self) -> Result<Vec<ServerPlaylist>, ProviderError> {
        let filter = [
            ("IncludeItemTypes", "Playlist"),
            ("Fields", "ChildCount"),
            ("SortBy", "SortName"),
        ];
        let body = self.client.find_items(&filter).await?;
        Ok(rows(&body["Items"])
            .iter()
            .filter_map(|item| {
                Some(ServerPlaylist {
                    id: item["Id"].as_str()?.to_string(),
                    name: item["Name"].as_str()?.to_string(),
                    track_count: item["ChildCount"].as_u64().unwrap_or(0),
                })
            })
            .collect())
    }

    async fn create_playlist(&self, name: &str, track_ids: &[String]) -> Result<(), ProviderError> {
        let body = json!({
            "Name": require_name(name)?,
            "Ids": track_ids,
            "UserId": self.client.user_id(),
            "MediaType": "Audio",
        });
        self.write(Method::POST, "Playlists", &[], Some(&body))
            .await
    }

    async fn add_to_playlist(
        &self,
        playlist_id: &str,
        track_ids: &[String],
    ) -> Result<(), ProviderError> {
        if track_ids.is_empty() {
            return Ok(());
        }
        let id = encode_uri_segment(require_id(playlist_id)?);
        let ids = track_ids.join(",");
        self.write(
            Method::POST,
            &format!("Playlists/{id}/Items"),
            &[("ids", &ids), ("userId", self.client.user_id())],
            None,
        )
        .await
    }

    async fn remove_from_playlist(
        &self,
        playlist_id: &str,
        index: usize,
        track_id: &str,
    ) -> Result<(), ProviderError> {
        let playlist_id = require_id(playlist_id)?;
        let body = self.client.playlist_entries(playlist_id).await?;
        // An entry has its own ID, because a playlist may hold one track several times.
        // `index` counts the entries the app lists, so what it leaves out is skipped here too.
        let entry_id = rows(&body["Items"])
            .iter()
            .filter(|item| is_track(item))
            .nth(index)
            .filter(|item| item["Id"].as_str() == Some(track_id))
            .and_then(|item| item["PlaylistItemId"].as_str())
            .ok_or_else(stale_playlist)?;
        let path = format!("Playlists/{}/Items", encode_uri_segment(playlist_id));
        self.write(Method::DELETE, &path, &[("entryIds", entry_id)], None)
            .await
    }

    async fn rename_playlist(&self, playlist_id: &str, name: &str) -> Result<(), ProviderError> {
        let id = encode_uri_segment(require_id(playlist_id)?);
        let body = json!({ "Name": require_name(name)? });
        self.write(Method::POST, &format!("Playlists/{id}"), &[], Some(&body))
            .await
    }

    async fn delete_playlist(&self, playlist_id: &str) -> Result<(), ProviderError> {
        // Jellyfin deletes any item through this route, music files included, so make sure the
        // ID really is a playlist first.
        let item = self.client.item(require_id(playlist_id)?).await?;
        if item["Type"].as_str() != Some("Playlist") {
            return Err(ProviderError::Validation(
                "Only playlists can be deleted.".to_string(),
            ));
        }
        let id = encode_uri_segment(require_id(playlist_id)?);
        self.write(Method::DELETE, &format!("Items/{id}"), &[], None)
            .await
    }
}
