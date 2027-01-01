//! Saves a chosen cover for an album.

use super::*;
use crate::commands::paths;
use crate::commands::uploads::decode_upload;

const MAX_CUSTOM_COVER_BYTES: usize = 25 * 1024 * 1024;

/// The album that gets a cover, as the page knows it.
pub(super) struct CoverTarget {
    pub(super) album_id: i64,
    pub(super) album_title: Option<String>,
    pub(super) artist: Option<String>,
    /// Track to move to this album, when the album was created for it.
    pub(super) track_id: Option<i64>,
}

impl CoverTarget {
    /// The same album, which is created when it has no id yet.
    async fn existing(mut self, db: &storage::Database) -> Result<Self, CommandError> {
        if self.album_id <= 0 {
            let Some(title) = self.album_title.as_deref() else {
                return Err(CommandError::validation("Invalid album ID"));
            };
            let artist = self.artist.as_deref();
            let artist = artist.unwrap_or(domain::album_grouping::UNKNOWN_ARTIST);
            self.album_id = db.upsert_album(title, artist, None, None, None).await?;
        }
        Ok(self)
    }
}

/// Saves the cover file at `path` as that of an existing album and returns its address. `mbid`
/// and `remote_url` tell where it came from.
pub(super) async fn show_album_cover(
    state: &AppState,
    target: CoverTarget,
    path: &Path,
    mbid: Option<&str>,
    remote_url: Option<&str>,
) -> Result<String, CommandError> {
    let album_id = target.album_id;
    let path_str = path.to_string_lossy();
    state
        .db
        .update_album_cover(album_id, &path_str, mbid)
        .await?;
    let _ = state
        .db
        .set_album_remote_cover_url(album_id, remote_url)
        .await;

    if let Some(track_id) = target.track_id {
        match state.db.link_track_to_album(track_id, album_id).await {
            Ok(()) => crate::commands::library_refresh::regroup_library(state).await,
            Err(e) => warn!("Failed to move track #{track_id} to album #{album_id}: {e}"),
        }
    }

    // Lookups saved for the old cover would bring it back.
    if let Err(e) = state.db.delete_discord_cover_lookups(album_id).await {
        warn!("Failed to forget the Discord cover lookups of album #{album_id}: {e}");
    }
    if let (Some(artist), Some(title)) = (target.artist, target.album_title) {
        let url = remote_url.map(str::to_string);
        // It asks the engine what is playing, which can wait for its lock.
        state
            .run_blocking(move |state| {
                replace_discord_cover(state, Some(album_id), &artist, &title, url.as_deref());
            })
            .await?;
    }

    state.cover_versions.bump(album_id);
    Ok(state.cover_versions.url(album_id, &path_str))
}

pub(super) async fn download_cover(
    state: &AppState,
    target: CoverTarget,
    cover_url: &str,
) -> Result<String, CommandError> {
    info!(
        "Downloading a cover for album {} from '{}'",
        target.album_id,
        domain::redact::redact_urls(cover_url)
    );
    let target = target.existing(&state.db).await?;
    let path = state
        .cover_archive
        .download_cover_from_url(cover_url, &format!("album_{}", target.album_id))
        .await?;
    show_album_cover(state, target, &path, None, Some(cover_url)).await
}

#[tauri::command]
pub async fn apply_cover_url(
    album_id: i64,
    cover_url: String,
    album_title: Option<String>,
    artist: Option<String>,
    track_id: Option<i64>,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    let target = CoverTarget {
        album_id,
        album_title,
        artist,
        track_id,
    };
    download_cover(&state, target, &cover_url).await
}

#[tauri::command]
pub async fn apply_custom_cover_file(
    album_id: i64,
    file_path: String,
    album_title: Option<String>,
    artist: Option<String>,
    track_id: Option<i64>,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    info!("Tauri command: apply_custom_cover_file(album_id: {album_id}, path: '{file_path}')");
    let file = paths::ensure_readable_async(file_path, paths::IMAGE_EXTENSIONS).await?;
    let meta = tokio::fs::metadata(&file)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to read the file"))?;
    if meta.len() > MAX_CUSTOM_COVER_BYTES as u64 {
        return Err(CommandError::validation(
            "The image file is too large (max. 25 MB)",
        ));
    }

    let target = CoverTarget {
        album_id,
        album_title,
        artist,
        track_id,
    };
    let target = target.existing(&state.db).await?;
    let saved = state
        .cover_archive
        .save_custom_cover_file(target.album_id, &file)
        .await?;
    show_album_cover(&state, target, &saved, None, None).await
}

#[tauri::command]
pub async fn apply_custom_cover_data(
    album_id: i64,
    data_base64: String,
    extension: String,
    album_title: Option<String>,
    artist: Option<String>,
    track_id: Option<i64>,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    info!("Tauri command: apply_custom_cover_data(album_id: {album_id}, ext: '{extension}')");
    let bytes = tokio::task::spawn_blocking(move || {
        decode_upload(&data_base64, MAX_CUSTOM_COVER_BYTES, "image file")
    })
    .await??;
    let extension = paths::normalize_media_ext(&extension)
        .filter(|extension| paths::IMAGE_EXTENSIONS.contains(extension))
        .unwrap_or("jpg");

    let target = CoverTarget {
        album_id,
        album_title,
        artist,
        track_id,
    };
    let target = target.existing(&state.db).await?;
    let saved = state
        .cover_archive
        .save_custom_cover_bytes(target.album_id, &bytes, extension)
        .await?;
    show_album_cover(&state, target, &saved, None, None).await
}
