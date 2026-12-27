//! Queued YouTube songs that are in the library as downloads: they play from their file.

use super::*;
use audio_engine::AudioEngine;
use providers::youtube::PROVIDER_ID;
use providers::{CatalogItemKind, build_logical_uri, parse_logical_uri};
use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;
use storage::{Database, TrackRecord};

/// How long a drive may take to say whether the downloaded files are there.
const FILE_CHECK_TIMEOUT: Duration = Duration::from_secs(2);

/// The video a queue address of a YouTube song names.
pub(crate) fn video_id_of(uri: &str) -> Option<String> {
    let (provider_id, kind, video_id) = parse_logical_uri(uri)?;
    (provider_id == PROVIDER_ID && kind == CatalogItemKind::Track).then_some(video_id)
}

/// The library song for each YouTube address of `uris` that was downloaded and whose file is
/// there. The ids of the items are those of the library, not of a queue row.
async fn find_downloads(db: &Database, uris: &[String]) -> HashMap<String, QueueItem> {
    let wanted: Vec<(&String, String)> = uris
        .iter()
        .filter_map(|uri| Some((uri, video_id_of(uri)?)))
        .collect();
    if wanted.is_empty() {
        return HashMap::new();
    }
    let ids: Vec<&str> = wanted.iter().map(|(_, id)| id.as_str()).collect();
    let tracks = match db.get_tracks_by_origin(PROVIDER_ID, "", &ids).await {
        Ok(tracks) => tracks,
        Err(e) => {
            warn!("Failed to look up downloaded songs for the queue: {e}");
            return HashMap::new();
        }
    };
    if tracks.is_empty() {
        return HashMap::new();
    }

    let check = tokio::task::spawn_blocking(move || {
        let first_present = |copies: Vec<(TrackRecord, Option<String>)>| {
            copies
                .into_iter()
                .find(|(track, _)| Path::new(&track.path).is_file())
        };
        tracks
            .into_iter()
            .filter_map(|(id, copies)| {
                let (track, album) = first_present(copies)?;
                Some((id, track.to_queue_item(album)))
            })
            .collect::<HashMap<String, QueueItem>>()
    });
    let Ok(Ok(present)) = tokio::time::timeout(FILE_CHECK_TIMEOUT, check).await else {
        warn!("Could not check the files of downloaded songs in time; they are streamed");
        return HashMap::new();
    };
    wanted
        .into_iter()
        .filter_map(|(uri, id)| Some((uri.clone(), present.get(&id)?.clone())))
        .collect()
}

/// The library song that `uri`, a YouTube address, was downloaded as, while its file is there.
pub async fn find_download(db: &Database, uri: &str) -> Option<QueueItem> {
    find_downloads(db, &[uri.to_string()]).await.remove(uri)
}

/// `items` with the downloaded YouTube songs among them as library songs. Every item keeps its id.
pub async fn with_downloads(db: &Database, items: Vec<QueueItem>) -> Vec<QueueItem> {
    let uris: Vec<String> = items.iter().map(|item| item.uri.clone()).collect();
    let downloads = find_downloads(db, &uris).await;
    items
        .into_iter()
        .map(|item| match downloads.get(&item.uri) {
            Some(download) => QueueItem {
                id: item.id,
                ..download.clone()
            },
            None => item,
        })
        .collect()
}

/// Turns the downloaded YouTube songs that wait in the queue into library songs. Returns whether
/// the queue changed; the caller then saves it.
pub async fn swap_queued_downloads(db: &Database, engine: &AudioEngine) -> bool {
    let uris: Vec<String> = engine.with_queue(|queue| {
        let items = queue.items.iter();
        items.map(|item| item.uri.clone()).collect()
    });
    let downloads = find_downloads(db, &uris).await;
    !downloads.is_empty() && engine.replace_waiting_items(&downloads)
}

/// Which form of a song from Search to play on its own, so that the queue goes on from the row that
/// has it. A row can still hold the stream: the one that played while the song was downloaded. It is
/// found again only by that address, and the stream then plays from the file as well.
pub fn single_to_play(
    queue: &PlaybackQueue,
    streamed: QueueItem,
    download: QueueItem,
) -> QueueItem {
    let is_stream = |item: &QueueItem| item.uri == streamed.uri;
    // The playing song counts first, also when its row was removed from the queue.
    if let Some(current) = queue.current_item() {
        if is_stream(current) {
            return streamed;
        }
        if current.uri == download.uri {
            return download;
        }
    }
    let has_download = queue.items.iter().any(|item| item.uri == download.uri);
    if !has_download && queue.items.iter().any(is_stream) {
        return streamed;
    }
    download
}

/// The addresses under which Search lists a library track: those of the videos it was downloaded as.
#[tauri::command]
pub async fn get_track_catalog_uris(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<Vec<String>, CommandError> {
    let ids = state
        .db
        .get_track_origins(track_id, PROVIDER_ID, "")
        .await?;
    Ok(ids
        .iter()
        .map(|id| build_logical_uri(PROVIDER_ID, CatalogItemKind::Track, id))
        .collect())
}
