//! Finds covers online.

use super::*;

async fn load_album_lookup_context(
    db: &storage::Database,
    album_id: Option<i64>,
) -> AlbumLookupContext {
    let Some(id) = album_id.filter(|&id| id > 0) else {
        return AlbumLookupContext::default();
    };
    match db.get_album_cover_context(id).await {
        Ok(Some(ctx)) => album_lookup_context_from_storage(&ctx),
        _ => AlbumLookupContext::default(),
    }
}

#[tauri::command]
pub async fn fetch_and_apply_cover(
    album_id: i64,
    mbid: String,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    info!("Tauri command: fetch_and_apply_cover(album_id: {album_id}, mbid: '{mbid}')");
    let album = state.db.get_album_by_id(album_id).await?;
    let (album_title, artist) = album.map(|album| (album.title, album.album_artist)).unzip();
    let target = CoverTarget {
        album_id,
        album_title,
        artist,
        track_id: None,
    };
    let path = state.cover_archive.fetch_and_cache_cover(&mbid).await?;
    let url = format!("https://coverartarchive.org/release/{mbid}/front-500");
    show_album_cover(&state, target, &path, Some(&mbid), Some(&url)).await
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
