//! Saves a chosen cover for an album.

use super::*;
use crate::commands::uploads::decode_upload;

const MAX_CUSTOM_COVER_BYTES: usize = 25 * 1024 * 1024;

async fn resolve_or_create_album_id(
    db: &storage::Database,
    album_id: i64,
    album_title: Option<&str>,
    artist: Option<&str>,
) -> Result<i64, CommandError> {
    if album_id > 0 {
        return Ok(album_id);
    }
    let Some(title) = album_title else {
        return Err(CommandError::validation("Invalid album ID"));
    };
    let art = artist.unwrap_or(domain::album_grouping::UNKNOWN_ARTIST);
    db.upsert_album(title, art, None, None, None)
        .await
        .map_err(CommandError::from)
}

/// A cover file chosen for an album, and what is known about where it came from.
pub(super) struct AppliedCover<'a> {
    pub(super) album_id: i64,
    pub(super) path: &'a Path,
    pub(super) mbid: Option<&'a str>,
    pub(super) remote_url: Option<&'a str>,
    pub(super) artist: Option<&'a str>,
    pub(super) album_title: Option<&'a str>,
    /// Track to move to this album, when the album was created for it.
    pub(super) track_id: Option<i64>,
}

pub(super) async fn finalize_applied_album_cover(
    state: &AppState,
    cover: AppliedCover<'_>,
) -> Result<String, CommandError> {
    let AppliedCover {
        album_id,
        path,
        mbid,
        remote_url,
        artist,
        album_title,
        track_id,
    } = cover;
    let path_str = path.to_string_lossy();
    state
        .db
        .update_album_cover(album_id, &path_str, mbid)
        .await?;
    let _ = state
        .db
        .set_album_remote_cover_url(album_id, remote_url)
        .await;

    if let Some(tid) = track_id {
        match state.db.link_track_to_album(tid, album_id).await {
            Ok(()) => crate::commands::library_refresh::regroup_library(state).await,
            Err(e) => warn!("Failed to move track #{tid} to album #{album_id}: {e}"),
        }
    }

    // Lookups saved for the old cover would bring it back.
    if let Err(e) = state.db.delete_discord_cover_lookups(album_id).await {
        warn!("Failed to forget the Discord cover lookups of album #{album_id}: {e}");
    }

    // Both ask the engine what is playing, which can wait for its lock.
    let state_bg = state.clone();
    let [remote_url, artist, album_title] =
        [remote_url, artist, album_title].map(|text| text.map(str::to_string));
    tokio::task::spawn_blocking(move || {
        let (artist, album_title) = (artist.as_deref(), album_title.as_deref());
        match remote_url {
            Some(url) => {
                sync_cover_to_discord_cache(&state_bg, Some(album_id), artist, album_title, &url);
            }
            None => clear_discord_cover_cache(&state_bg, Some(album_id), artist, album_title),
        }
    })
    .await?;

    state.cover_versions.bump(album_id);
    Ok(state.cover_versions.url(album_id, &path_str))
}

pub(super) async fn apply_cover_url_inner(
    state: &AppState,
    album_id: i64,
    cover_url: &str,
    album_title: Option<String>,
    artist: Option<String>,
    track_id: Option<i64>,
) -> Result<String, CommandError> {
    info!(
        "Tauri command: apply_cover_url(album_id: {}, url: '{}')",
        album_id,
        domain::redact::redact_urls(cover_url)
    );

    let actual_album_id = resolve_or_create_album_id(
        &state.db,
        album_id,
        album_title.as_deref(),
        artist.as_deref(),
    )
    .await?;

    let path = state
        .cover_archive
        .download_cover_from_url(cover_url, &format!("album_{actual_album_id}"))
        .await?;
    finalize_applied_album_cover(
        state,
        AppliedCover {
            album_id: actual_album_id,
            path: &path,
            mbid: None,
            remote_url: Some(cover_url),
            artist: artist.as_deref(),
            album_title: album_title.as_deref(),
            track_id,
        },
    )
    .await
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
    apply_cover_url_inner(&state, album_id, &cover_url, album_title, artist, track_id).await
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
    info!(
        "Tauri command: apply_custom_cover_file(album_id: {}, path: '{}')",
        album_id, file_path
    );
    let resolved = super::super::super::paths::ensure_readable_async(
        file_path,
        super::super::super::paths::IMAGE_EXTENSIONS,
    )
    .await?;
    let meta = tokio::fs::metadata(&resolved)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to read the file"))?;
    if meta.len() > MAX_CUSTOM_COVER_BYTES as u64 {
        return Err(CommandError::validation(
            "The image file is too large (max. 25 MB)",
        ));
    }

    let actual_album_id = resolve_or_create_album_id(
        &state.db,
        album_id,
        album_title.as_deref(),
        artist.as_deref(),
    )
    .await?;
    let saved_path = state
        .cover_archive
        .save_custom_cover_file(actual_album_id, &resolved)
        .await?;
    finalize_applied_album_cover(
        &state,
        AppliedCover {
            album_id: actual_album_id,
            path: &saved_path,
            mbid: None,
            remote_url: None,
            artist: artist.as_deref(),
            album_title: album_title.as_deref(),
            track_id,
        },
    )
    .await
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
    info!(
        "Tauri command: apply_custom_cover_data(album_id: {}, ext: '{}')",
        album_id, extension
    );

    let bytes = tokio::task::spawn_blocking(move || {
        decode_upload(&data_base64, MAX_CUSTOM_COVER_BYTES, "image file")
    })
    .await??;

    let clean_ext = super::super::super::paths::normalize_media_ext(&extension)
        .filter(|e| matches!(*e, "png" | "jpg" | "webp" | "gif"))
        .unwrap_or("jpg");

    let actual_album_id = resolve_or_create_album_id(
        &state.db,
        album_id,
        album_title.as_deref(),
        artist.as_deref(),
    )
    .await?;

    let saved_path = state
        .cover_archive
        .save_custom_cover_bytes(actual_album_id, &bytes, clean_ext)
        .await?;
    finalize_applied_album_cover(
        &state,
        AppliedCover {
            album_id: actual_album_id,
            path: &saved_path,
            mbid: None,
            remote_url: None,
            artist: artist.as_deref(),
            album_title: album_title.as_deref(),
            track_id,
        },
    )
    .await
}
