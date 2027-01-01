//! Playing and queueing tracks of a provider.

use super::*;

fn catalog_item_to_queue_item(item: &CatalogItem, registry: &ProviderRegistry) -> QueueItem {
    let artist = cache_meta::filled(item.subtitle.as_deref()).map_or_else(
        || {
            let provider = registry.get(&item.provider_id);
            provider
                .map_or("YouTube Music", |p| p.display_name())
                .to_string()
        },
        str::to_string,
    );
    QueueItem {
        id: new_queue_item_id("provider"),
        track_id: None,
        uri: build_logical_uri(&item.provider_id, item.kind, &item.id),
        title: item.title.clone(),
        artist,
        album: item.album.clone(),
        duration_ms: item.duration_ms.unwrap_or(0),
    }
}

/// The tracks of `items`, albums and playlists included, as rows for the queue. Remembers what the
/// provider lists about them.
async fn tracks_for_queue(
    state: &AppState,
    items: Vec<CatalogItem>,
) -> Result<Vec<QueueItem>, CommandError> {
    if items.is_empty() {
        return Err(CommandError::validation("No items were provided."));
    }
    let registry = current_registry(state).await;
    let mut tracks = Vec::with_capacity(items.len());
    for item in items {
        match item.kind {
            CatalogItemKind::Track => tracks.push(item),
            CatalogItemKind::Album | CatalogItemKind::Playlist => {
                let detail = registry
                    .get(&item.provider_id)?
                    .get_collection_tracks(item.kind, &item.id, item.browse_params.as_deref())
                    .await?;
                let before = tracks.len();
                let listed = detail.tracks.into_iter();
                tracks.extend(listed.filter(|track| track.kind == CatalogItemKind::Track));
                if tracks.len() == before {
                    return Err(CommandError::not_found(format!(
                        "'{}' does not contain any playable tracks.",
                        item.title
                    )));
                }
            }
            CatalogItemKind::Artist => {
                return Err(CommandError::validation(
                    "Open an artist to pick a playable track or album.",
                ));
            }
        }
    }
    let rows = tracks
        .iter()
        .map(|track| catalog_item_to_queue_item(track, &registry))
        .collect();
    record_provider_covers(state, &registry, tracks).await;
    Ok(rows)
}

#[tauri::command]
pub async fn search_play_items(
    items: Vec<CatalogItem>,
    start_index: Option<usize>,
    mode: Option<SearchPlayMode>,
    state: State<'_, AppState>,
) -> Result<Option<QueueItem>, CommandError> {
    let rows = tracks_for_queue(&state, items).await?;
    let start = start_index.unwrap_or(0).min(rows.len().saturating_sub(1));
    let streamed = rows.get(start).cloned();
    let rows = with_downloads(&state.db, rows).await;
    // Upcoming items are pre-warmed by the playback ticker once this track has played a moment
    // (`maybe_prewarm_next_provider_track`), not here, where it would compete with its start.
    state
        .try_blocking(move |state| {
            clear_radio_state(state);
            let engine = &state.engine;
            let active = match mode.unwrap_or_default() {
                SearchPlayMode::Replace => engine.set_queue(rows, Some(start))?,
                SearchPlayMode::Append => engine.append_and_play(rows, start, None)?,
                SearchPlayMode::Single => match streamed.zip(rows.into_iter().nth(start)) {
                    Some((streamed, download)) => {
                        let item = engine.with_queue(|q| single_to_play(q, streamed, download));
                        engine.play_single(item)?
                    }
                    None => None,
                },
            };
            after_track_switch(state, active.as_ref(), true);
            Ok::<_, CommandError>(active)
        })
        .await
}

#[tauri::command]
pub async fn search_queue_items(
    items: Vec<CatalogItem>,
    mode: QueueInsertMode,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    let rows = tracks_for_queue(&state, items).await?;
    let rows = with_downloads(&state.db, rows).await;
    edit_queue(&state, move |engine| {
        match mode {
            QueueInsertMode::PlayNext => {
                for row in rows.into_iter().rev() {
                    engine.add_next_to_queue(row);
                }
            }
            QueueInsertMode::Append => engine.extend_queue(rows),
        }
        engine.queue_ack()
    })
    .await
}
