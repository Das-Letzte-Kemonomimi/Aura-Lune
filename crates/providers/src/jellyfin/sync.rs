//! Jellyfin write-back: played state, favorites and playlists.

use super::JellyfinProvider;
use super::parser::is_track;
use crate::ProviderError;
use crate::model::encode_uri_segment;
use crate::sync::{
    ServerPlaylist, ServerSync, ServerTrackState, require_id, require_name, stale_playlist,
};
use async_trait::async_trait;
use reqwest::Method;
use serde_json::{Value, json};

impl JellyfinProvider {
    fn user_id(&self) -> &str {
        self.config.user_id.trim()
    }

    /// A change to what browsing shows; cached results would otherwise keep the old state.
    async fn write(
        &self,
        method: Method,
        path: &str,
        params: &[(&str, &str)],
        body: Option<&Value>,
    ) -> Result<(), ProviderError> {
        self.client
            .send_write(&self.config, method, path, params, body)
            .await?;
        self.browse_cache.invalidate_user_library();
        Ok(())
    }

    async fn item(&self, item_id: &str) -> Result<Value, ProviderError> {
        self.client.require_configured(&self.config)?;
        let uid = encode_uri_segment(self.user_id());
        let id = encode_uri_segment(require_id(item_id)?);
        self.client
            .get_json(&self.config, &format!("Users/{uid}/Items/{id}"), &[])
            .await
    }
}

#[async_trait]
impl ServerSync for JellyfinProvider {
    async fn report_play(&self, track_id: &str, _started_at: i64) -> Result<(), ProviderError> {
        // Sent while the track is still playing, so the server's own clock is the play date.
        let id = encode_uri_segment(require_id(track_id)?);
        // No cached page shows plays, so none is forgotten.
        self.client
            .send_write(
                &self.config,
                Method::POST,
                &format!("UserPlayedItems/{id}"),
                &[("userId", self.user_id())],
                None,
            )
            .await?;
        Ok(())
    }

    async fn track_state(&self, track_id: &str) -> Result<ServerTrackState, ProviderError> {
        let item = self.item(track_id).await?;
        let favorite = item
            .get("UserData")
            .and_then(|d| d.get("IsFavorite"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        Ok(ServerTrackState {
            favorite,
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
            &[("userId", self.user_id())],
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
        self.client.require_configured(&self.config)?;
        let uid = encode_uri_segment(self.user_id());
        let body = self
            .client
            .get_json(
                &self.config,
                &format!("Users/{uid}/Items"),
                &[
                    ("Recursive", "true"),
                    ("IncludeItemTypes", "Playlist"),
                    ("Fields", "ChildCount"),
                    ("SortBy", "SortName"),
                ],
            )
            .await?;
        let items = body.get("Items").and_then(Value::as_array);
        Ok(items
            .into_iter()
            .flatten()
            .filter_map(|item| {
                Some(ServerPlaylist {
                    id: item.get("Id")?.as_str()?.to_string(),
                    name: item.get("Name")?.as_str()?.to_string(),
                    track_count: item.get("ChildCount").and_then(Value::as_u64).unwrap_or(0),
                })
            })
            .collect())
    }

    async fn create_playlist(&self, name: &str, track_ids: &[String]) -> Result<(), ProviderError> {
        let body = json!({
            "Name": require_name(name)?,
            "Ids": track_ids,
            "UserId": self.user_id(),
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
            &[("ids", &ids), ("userId", self.user_id())],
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
        self.client.require_configured(&self.config)?;
        let id = encode_uri_segment(require_id(playlist_id)?);
        let path = format!("Playlists/{id}/Items");
        let body = self
            .client
            .get_json(&self.config, &path, &[("userId", self.user_id())])
            .await?;
        // An entry has its own ID, because a playlist may hold one track several times.
        // `index` counts the entries the app lists, so what it leaves out is skipped here too.
        let entry_id = body
            .get("Items")
            .and_then(Value::as_array)
            .and_then(|items| items.iter().filter(|item| is_track(item)).nth(index))
            .filter(|item| item.get("Id").and_then(Value::as_str) == Some(track_id))
            .and_then(|item| item.get("PlaylistItemId"))
            .and_then(Value::as_str)
            .ok_or_else(stale_playlist)?;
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
        let item = self.item(playlist_id).await?;
        if item.get("Type").and_then(Value::as_str) != Some("Playlist") {
            return Err(ProviderError::Validation(
                "Only playlists can be deleted.".to_string(),
            ));
        }
        let id = encode_uri_segment(require_id(playlist_id)?);
        self.write(Method::DELETE, &format!("Items/{id}"), &[], None)
            .await
    }
}
