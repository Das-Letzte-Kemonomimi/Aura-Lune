//! Narrow library reads for screens that need some tracks or a few figures, never the whole library.

use super::error::CommandError;
use crate::AppState;
use std::collections::HashMap;
use storage::{
    ArtistSummary, ArtistTracks, FacetSelection, LibraryComposition, LibraryFacets,
    LibraryTrackQuery, MixCandidate, TrackRecord,
};
use tauri::State;

/// Returns the tracks with the given ids, in the order asked for. Ids the library does not hold are left out.
#[tauri::command]
pub async fn get_library_tracks_by_ids(
    track_ids: Vec<i64>,
    state: State<'_, AppState>,
) -> Result<Vec<TrackRecord>, CommandError> {
    let mut found = state.db.get_tracks_with_album_by_ids(&track_ids).await?;
    Ok(track_ids
        .iter()
        .filter_map(|id| found.remove(id).map(|(track, _)| track))
        .collect())
}

/// Names the primary artists of each given track. Tracks without credits are left out.
#[tauri::command]
pub async fn get_primary_artists(
    track_ids: Vec<i64>,
    state: State<'_, AppState>,
) -> Result<HashMap<i64, Vec<String>>, CommandError> {
    let credits = state.db.list_track_artists(&track_ids).await?;
    Ok(credits
        .into_iter()
        .map(|(track_id, artists)| {
            let primary = artists
                .into_iter()
                .filter(|artist| artist.role == "primary");
            (track_id, primary.map(|artist| artist.name).collect())
        })
        .collect())
}

/// Finds the track of a file that is known only by its name, or by the end of its path (as in a cue sheet).
#[tauri::command]
pub async fn find_library_track_by_file_name(
    file_name: String,
    state: State<'_, AppState>,
) -> Result<Option<TrackRecord>, CommandError> {
    state
        .db
        .find_track_by_file_name(&file_name)
        .await
        .map_err(CommandError::from)
}

/// Counts the tracks per file format, largest first.
#[tauri::command]
pub async fn get_library_composition(
    state: State<'_, AppState>,
) -> Result<LibraryComposition, CommandError> {
    state
        .db
        .library_composition()
        .await
        .map_err(CommandError::from)
}

/// Lists the tracks with a known tempo or key, for harmonic mixing.
#[tauri::command]
pub async fn list_mix_candidates(
    state: State<'_, AppState>,
) -> Result<Vec<MixCandidate>, CommandError> {
    state
        .db
        .list_mix_candidates()
        .await
        .map_err(CommandError::from)
}

/// Lists every artist with track, album and play counts, for the Artists view.
#[tauri::command]
pub async fn list_library_artists(
    state: State<'_, AppState>,
) -> Result<Vec<ArtistSummary>, CommandError> {
    Ok(state.db.list_library_artists().await?)
}

/// Loads the tracks of one artist: their own, and those they are a guest on.
#[tauri::command]
pub async fn get_artist_tracks(
    name: String,
    state: State<'_, AppState>,
) -> Result<ArtistTracks, CommandError> {
    Ok(state.db.get_artist_tracks(&name).await?)
}

/// Counts the tracks per genre, artist, album, composer, format and decade, for the filter pane.
#[tauri::command]
pub async fn query_library_facets(
    selection: FacetSelection,
    state: State<'_, AppState>,
) -> Result<LibraryFacets, CommandError> {
    Ok(state.db.query_library_facets(selection).await?)
}

/// Lists the ids of every track that matches a query, in its order. The page is ignored.
#[tauri::command]
pub async fn query_library_track_ids(
    query: LibraryTrackQuery,
    state: State<'_, AppState>,
) -> Result<Vec<i64>, CommandError> {
    Ok(state.db.query_library_track_ids(&query).await?)
}

/// Finds the place of a track in the whole list of a query, counted from 0.
#[tauri::command]
pub async fn find_library_track_index(
    query: LibraryTrackQuery,
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<Option<u64>, CommandError> {
    Ok(state.db.find_library_track_index(&query, track_id).await?)
}
