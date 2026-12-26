//! Album and track cover search, download, custom upload and Discord RPC artwork sync.

mod apply;
mod discord;
mod fetch;

use super::super::error::CommandError;
use crate::AppState;
use audio_engine::sync::RwLockExt;
use metadata::CoverCandidateDto;
use metadata::cover_query::{AlbumLookupContext, CandidateContext, match_score_with_context};
use std::path::Path;
use tauri::State;
use tracing::{info, warn};

pub use apply::*;
use apply::{AppliedCover, apply_cover_url_inner, finalize_applied_album_cover};
use discord::clear_discord_cover_cache;
pub use discord::*;
pub use fetch::*;

pub(crate) fn album_lookup_context_from_storage(
    ctx: &storage::AlbumCoverLookupContext,
) -> AlbumLookupContext {
    AlbumLookupContext {
        year: ctx.album.year,
        track_count: Some(ctx.track_count),
        sample_tracks: ctx.sample_tracks.clone(),
        release_mbid: ctx.release_mbid.clone(),
    }
}

async fn has_audio_thumbnail(path: std::path::PathBuf) -> Result<bool, CommandError> {
    let found = crate::media_cache::run_thumbnail_job(move || {
        crate::media_cache::thumbnail_for_audio(&path, crate::media_protocol::DEFAULT_COVER_SIZE)
            .is_some()
    })
    .await?;
    Ok(found)
}

#[tauri::command]
pub async fn get_track_cover(
    track_path: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, CommandError> {
    if let Some(track) = state.db.find_track_by_path_or_uri(&track_path).await? {
        if let Some(album_id) = track.album_id
            && let Some(album) = state.db.get_album_by_id(album_id).await?
            && !domain::album_grouping::is_placeholder_album(&album.title)
        {
            let cover = album.cover_path.as_deref();
            if let Some(url) = state.cover_versions.url_opt(album.id, cover) {
                return Ok(Some(url));
            }
        }

        let track_id = track.id;
        let path_buf = audio_engine::uri::local_path(&track.path);
        let version =
            crate::media_protocol::track_cover_version(track.modified_time, track.file_size);
        let found = has_audio_thumbnail(path_buf).await?;
        return Ok(found.then(|| crate::media_protocol::track_cover_url(track_id, &version)));
    }

    // Outside library: never read arbitrary UI strings; serve only the engine's current local track.
    let engine = state.engine.clone();
    let engine_path = tokio::task::spawn_blocking(move || {
        crate::media_protocol::engine_local_track_path(&engine)
    })
    .await?;
    let Some(engine_path) = engine_path else {
        return Ok(None);
    };
    let version = format!(
        "{:016x}",
        crate::media_cache::fnv64(&engine_path.to_string_lossy())
    );
    let found = has_audio_thumbnail(engine_path).await?;
    Ok(found.then(|| crate::media_protocol::current_cover_url(&version)))
}
