//! Finds covers online.

use super::*;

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
