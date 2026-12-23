//! Album and track cover search, download, custom upload and Discord RPC artwork sync.

use super::super::error::CommandError;
use crate::AppState;
use audio_engine::sync::RwLockExt;
use base64::Engine;
use metadata::cover_query::{match_score_with_context, AlbumLookupContext, CandidateContext};
use metadata::CoverCandidateDto;
use std::path::Path;
use tauri::State;
use tracing::info;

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

async fn load_album_lookup_context(
    db: &storage::Database,
    album_id: Option<i64>,
) -> AlbumLookupContext {
    let Some(id) = album_id.filter(|&id| id > 0) else {
        return AlbumLookupContext::default();
    };
    let Ok(Some(ctx)) = db.get_album_cover_context(id).await else {
        return AlbumLookupContext::default();
    };
    album_lookup_context_from_storage(&ctx)
}

fn push_discord_track_cover(state: &AppState, artist: &str, album: &str, art_url: Option<String>) {
    let Some(discord) = &state.integrations.discord_rpc else {
        return;
    };
    let dur = state
        .engine
        .duration()
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let pos = state
        .engine
        .position()
        .map(|p| p.as_millis() as u64)
        .unwrap_or(0);
    let current_title = state
        .engine
        .with_queue(|q| q.current_item().map(|i| i.title.clone()))
        .unwrap_or_default();
    discord.update_track(desktop_integration::DiscordTrackInfo {
        title: current_title,
        artist: artist.to_string(),
        album: album.to_string(),
        duration_ms: dur,
        art_url,
    });
    discord.update_playback_status(state.engine.state(), pos, dur);
}

fn is_current_discord_album(state: &AppState, artist: &str, album: &str) -> bool {
    state.engine.with_queue(|q| {
        let Some(item) = q.current_item() else {
            return false;
        };
        let item_album = item.album.as_deref().unwrap_or_default().trim();
        let item_artist = item.artist.trim();
        let album_matches =
            !album.trim().is_empty() && item_album.eq_ignore_ascii_case(album.trim());
        let artist_matches =
            artist.trim().is_empty() || item_artist.eq_ignore_ascii_case(artist.trim());
        album_matches && artist_matches
    })
}

/// Updates Discord RPC and cover cache when a cover is applied.
pub fn sync_cover_to_discord_cache(
    state: &AppState,
    album_id: Option<i64>,
    artist: Option<&str>,
    album_title: Option<&str>,
    cover_url_or_data: &str,
) {
    let (Some(art), Some(alb)) = (artist, album_title) else {
        return;
    };

    let cache_key = format!(
        "{}---{}",
        art.trim().to_lowercase(),
        alb.trim().to_lowercase()
    );

    if cover_url_or_data.starts_with("http://") || cover_url_or_data.starts_with("https://") {
        state
            .integrations
            .discord_covers
            .write_safe()
            .insert_album_and_key(album_id, &cache_key, cover_url_or_data);
        if is_current_discord_album(state, art, alb) {
            push_discord_track_cover(state, art, alb, Some(cover_url_or_data.to_string()));
        }
    }
}

fn clear_discord_cover_cache(
    state: &AppState,
    album_id: Option<i64>,
    artist: Option<&str>,
    album_title: Option<&str>,
) {
    let (Some(art), Some(alb)) = (artist, album_title) else {
        return;
    };
    let cache_key = format!(
        "{}---{}",
        art.trim().to_lowercase(),
        alb.trim().to_lowercase()
    );
    state
        .integrations
        .discord_covers
        .write_safe()
        .remove_album_and_key(album_id, &cache_key);
    if is_current_discord_album(state, art, alb) {
        push_discord_track_cover(state, art, alb, None);
    }
}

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
    let art = artist.unwrap_or("Unknown");
    db.upsert_album(title, art, None, None, None)
        .await
        .map_err(CommandError::from)
}

/// A cover file chosen for an album, and what is known about where it came from.
struct AppliedCover<'a> {
    album_id: i64,
    path: &'a Path,
    mbid: Option<&'a str>,
    remote_url: Option<&'a str>,
    artist: Option<&'a str>,
    album_title: Option<&'a str>,
    /// Track to move to this album, when the album was created for it.
    track_id: Option<i64>,
}

async fn finalize_applied_album_cover(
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
        let _ = state.db.link_track_to_album(tid, album_id).await;
    }

    if let Some(url) = remote_url {
        sync_cover_to_discord_cache(state, Some(album_id), artist, album_title, url);
    } else {
        clear_discord_cover_cache(state, Some(album_id), artist, album_title);
    }

    state.cover_versions.bump(album_id);
    Ok(state.cover_versions.url(album_id, &path_str))
}

async fn apply_cover_url_inner(
    state: &AppState,
    album_id: i64,
    cover_url: &str,
    album_title: Option<String>,
    artist: Option<String>,
    track_id: Option<i64>,
) -> Result<String, CommandError> {
    info!(
        "Tauri command: apply_cover_url(album_id: {}, url: '{}')",
        album_id, cover_url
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
pub async fn fetch_and_apply_cover(
    album_id: i64,
    mbid: String,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    info!(
        "Tauri command: fetch_and_apply_cover(album_id: {}, mbid: '{}')",
        album_id, mbid
    );
    let path = state.cover_archive.fetch_and_cache_cover(&mbid).await?;
    let path_str = path.to_string_lossy().to_string();

    state
        .db
        .update_album_cover(album_id, &path_str, Some(&mbid))
        .await?;

    if let Ok(Some(album)) = state.db.get_album_by_id(album_id).await {
        let caa_url = format!("https://coverartarchive.org/release/{mbid}/front-500");
        let _ = state
            .db
            .set_album_remote_cover_url(album_id, Some(&caa_url))
            .await;
        sync_cover_to_discord_cache(
            &state,
            Some(album_id),
            Some(&album.album_artist),
            Some(&album.title),
            &caa_url,
        );
    }

    state.cover_versions.bump(album_id);
    Ok(state.cover_versions.url(album_id, &path_str))
}

#[tauri::command]
pub async fn auto_fetch_album_cover(
    album_id: i64,
    album_title: String,
    artist: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, CommandError> {
    info!(
        "Tauri command: auto_fetch_album_cover('{}', '{}')",
        album_title, artist
    );
    let ctx = load_album_lookup_context(&state.db, Some(album_id)).await;

    // MusicBrainz first: inspect up to top 3 qualified releases in case #1 has HTTP 404 on CAA.
    match state
        .mb
        .search_releases_with_context(&album_title, &artist, &ctx.sample_tracks)
        .await
    {
        Ok(candidates) => {
            let qualified = candidates
                .into_iter()
                .filter(|c| {
                    let release_year = c
                        .date
                        .as_deref()
                        .and_then(|d| d.get(..4))
                        .and_then(|y| y.parse::<i64>().ok());
                    let cand_ctx = CandidateContext {
                        title: &c.title,
                        artist: &c.artist,
                        year: release_year,
                        track_count: c.track_count,
                        release_mbid: Some(&c.mbid),
                    };
                    c.score >= 85
                        && match_score_with_context(&album_title, &artist, &ctx, &cand_ctx)
                            >= metadata::AUTO_ACCEPT_SCORE
                })
                .take(3);

            for best in qualified {
                match state.cover_archive.fetch_and_cache_cover(&best.mbid).await {
                    Ok(path) => {
                        let caa_url = format!(
                            "https://coverartarchive.org/release/{}/front-500",
                            best.mbid
                        );
                        let url = finalize_applied_album_cover(
                            &state,
                            AppliedCover {
                                album_id,
                                path: &path,
                                mbid: Some(&best.mbid),
                                remote_url: Some(&caa_url),
                                artist: Some(&artist),
                                album_title: Some(&album_title),
                                track_id: None,
                            },
                        )
                        .await?;
                        return Ok(Some(url));
                    }
                    Err(e) => {
                        tracing::warn!("Failed to fetch the cover for MBID {}: {}", best.mbid, e);
                    }
                }
            }
        }
        Err(e) => tracing::warn!("MusicBrainz search failed, trying other sources: {e}"),
    }

    // Deezer / Apple Music / CAA ladder, accepted only when context & metadata match.
    let Some(found) = state
        .cover_archive
        .find_best_cover_for_album(&album_title, &artist, None, &ctx, Some(&state.mb))
        .await
    else {
        return Ok(None);
    };
    let data_uri = apply_cover_url_inner(
        &state,
        album_id,
        &found.full_url,
        Some(album_title),
        Some(artist),
        None,
    )
    .await?;
    Ok(Some(data_uri))
}

#[tauri::command]
pub async fn trigger_background_cover_fetch(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<crate::setup::background_covers::CoverSyncDispatchResult, CommandError> {
    Ok(crate::setup::background_covers::try_dispatch_background_cover_sync(&app, &state).await)
}

#[tauri::command]
pub async fn get_cover_sync_progress(
    state: State<'_, AppState>,
) -> Result<crate::setup::background_covers::CoverSyncProgress, CommandError> {
    Ok(crate::setup::background_covers::current_cover_sync_progress(&state))
}

#[tauri::command]
pub async fn search_cover_candidates(
    album: String,
    artist: String,
    album_id: Option<i64>,
    state: State<'_, AppState>,
) -> Result<Vec<CoverCandidateDto>, CommandError> {
    info!(
        "Tauri command: search_cover_candidates('{}', '{}', album_id={:?})",
        album, artist, album_id
    );
    let ctx = load_album_lookup_context(&state.db, album_id).await;
    Ok(state
        .cover_archive
        .search_cover_candidates_for_album(&album, &artist, &ctx, Some(&state.mb))
        .await)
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
    let resolved = super::super::paths::ensure_readable_async(
        file_path,
        super::super::paths::IMAGE_EXTENSIONS,
    )
    .await?;
    let meta = tokio::fs::metadata(&resolved)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to read the file"))?;
    if meta.len() > 25 * 1024 * 1024 {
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
        // A data URI has its payload after the comma.
        let payload = data_base64
            .split_once(',')
            .map_or(data_base64.as_str(), |(_, payload)| payload);
        base64::engine::general_purpose::STANDARD.decode(payload)
    })
    .await?
    .map_err(|e| CommandError::validation(format!("Base64 decode error: {e}")))?;

    if bytes.len() > 25 * 1024 * 1024 {
        return Err(CommandError::validation(
            "The image file is too large (max. 25 MB)",
        ));
    }

    let clean_ext = super::super::paths::normalize_media_ext(&extension)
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

async fn has_audio_thumbnail(path: std::path::PathBuf) -> Result<(String, bool), CommandError> {
    let version = format!(
        "{:016x}",
        crate::media_cache::fnv64(&path.to_string_lossy())
    );
    let found = crate::media_cache::run_thumbnail_job(move || {
        crate::media_cache::thumbnail_for_audio(&path, crate::media_protocol::DEFAULT_COVER_SIZE)
            .is_some()
    })
    .await?;
    Ok((version, found))
}

#[tauri::command]
pub async fn get_track_cover(
    track_path: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, CommandError> {
    if let Some(track) = state.db.find_track_by_path_or_uri(&track_path).await? {
        if let Some(album_id) = track.album_id {
            if let Some(album) = state.db.get_album_by_id(album_id).await? {
                let cover = album.cover_path.as_deref();
                if let Some(url) = state.cover_versions.url_opt(album.id, cover) {
                    return Ok(Some(url));
                }
            }
        }

        let track_id = track.id;
        let path_buf = audio_engine::uri::local_path(&track.path);
        let (version, found) = has_audio_thumbnail(path_buf).await?;
        return Ok(found.then(|| crate::media_protocol::track_cover_url(track_id, &version)));
    }

    // Outside library: never read arbitrary UI strings; serve only the engine's current local track.
    let Some(engine_path) = crate::media_protocol::engine_local_track_path(&state.engine) else {
        return Ok(None);
    };
    let (version, found) = has_audio_thumbnail(engine_path).await?;
    Ok(found.then(|| crate::media_protocol::current_cover_url(&version)))
}
