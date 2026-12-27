//! Playing and queueing tracks of a provider.

use super::*;

fn catalog_items_to_queue_items(
    items: &[CatalogItem],
    registry: &ProviderRegistry,
) -> Result<Vec<QueueItem>, CommandError> {
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        if item.kind == CatalogItemKind::Artist {
            return Err(CommandError::validation(
                "Open an artist to pick a playable track or album.",
            ));
        }
        let uri = build_logical_uri(&item.provider_id, item.kind, &item.id);
        let provider_fallback = registry
            .get(&item.provider_id)
            .map(|p| p.display_name())
            .unwrap_or("YouTube Music");
        let artist = item
            .subtitle
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(provider_fallback)
            .to_string();
        out.push(QueueItem {
            id: new_queue_item_id("provider"),
            track_id: None,
            uri,
            title: item.title.clone(),
            artist,
            album: item.album.clone(),
            duration_ms: item.duration_ms.unwrap_or(0),
        });
    }
    Ok(out)
}

async fn expand_catalog_items_for_queue(
    registry: &ProviderRegistry,
    items: Vec<CatalogItem>,
) -> Result<Vec<CatalogItem>, CommandError> {
    let mut expanded = Vec::with_capacity(items.len());
    for item in items {
        match item.kind {
            CatalogItemKind::Track => expanded.push(item),
            CatalogItemKind::Album | CatalogItemKind::Playlist => {
                let provider = registry.get(&item.provider_id)?;
                let detail = provider
                    .get_collection_tracks(item.kind, &item.id, item.browse_params.as_deref())
                    .await?;
                let playable: Vec<CatalogItem> = detail
                    .tracks
                    .into_iter()
                    .filter(|t| t.kind == CatalogItemKind::Track)
                    .collect();
                if playable.is_empty() {
                    return Err(CommandError::not_found(format!(
                        "'{}' does not contain any playable tracks.",
                        item.title
                    )));
                }
                expanded.extend(playable);
            }
            CatalogItemKind::Artist => {
                return Err(CommandError::validation(
                    "Open an artist to pick a playable track or album.",
                ));
            }
        }
    }
    Ok(expanded)
}

#[tauri::command]
pub async fn search_play_items(
    items: Vec<CatalogItem>,
    start_index: Option<usize>,
    mode: Option<SearchPlayMode>,
    state: State<'_, AppState>,
) -> Result<Option<QueueItem>, CommandError> {
    if items.is_empty() {
        return Err(CommandError::validation("No items provided to play."));
    }
    let registry = current_registry(&state).await;
    let expanded = expand_catalog_items_for_queue(&registry, items).await?;
    let queue_items = catalog_items_to_queue_items(&expanded, &registry)?;
    record_provider_covers(&state, &registry, expanded).await;

    let start = start_index
        .unwrap_or(0)
        .min(queue_items.len().saturating_sub(1));
    let streamed = queue_items.get(start).cloned();
    let queue_items = with_downloads(&state.db, queue_items).await;
    // Upcoming items are pre-warmed by the playback ticker once this track has played a moment
    // (`maybe_prewarm_next_provider_track`), not here, where it would compete with its start.
    let state_clone = state.inner().clone();
    let active = tokio::task::spawn_blocking(move || -> Result<Option<QueueItem>, CommandError> {
        clear_radio_state(&state_clone);
        let engine = &state_clone.engine;
        let active = match mode.unwrap_or_default() {
            SearchPlayMode::Replace => engine.set_queue(queue_items, Some(start))?,
            SearchPlayMode::Append => engine.append_and_play(queue_items, start, None)?,
            SearchPlayMode::Single => match streamed.zip(queue_items.into_iter().nth(start)) {
                Some((streamed, download)) => {
                    let item = engine.with_queue(|q| single_to_play(q, streamed, download));
                    engine.play_single(item)?
                }
                None => None,
            },
        };
        after_track_switch(&state_clone, active.as_ref(), true);
        Ok(active)
    })
    .await??;

    Ok(active)
}

#[tauri::command]
pub async fn search_queue_items(
    items: Vec<CatalogItem>,
    mode: QueueInsertMode,
    state: State<'_, AppState>,
) -> Result<QueueMutationAck, CommandError> {
    if items.is_empty() {
        return Err(CommandError::validation("No items provided to queue."));
    }
    let registry = current_registry(&state).await;
    let expanded = expand_catalog_items_for_queue(&registry, items).await?;
    let queue_items = catalog_items_to_queue_items(&expanded, &registry)?;
    record_provider_covers(&state, &registry, expanded).await;
    let queue_items = with_downloads(&state.db, queue_items).await;

    let state_clone = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<QueueMutationAck, CommandError> {
        let ack = match mode {
            QueueInsertMode::PlayNext => {
                let mut last_ack = state_clone.engine.queue_ack();
                for item in queue_items.into_iter().rev() {
                    last_ack = state_clone.engine.add_next_to_queue(item);
                }
                last_ack
            }
            QueueInsertMode::Append => {
                state_clone.engine.extend_queue(queue_items);
                state_clone.engine.queue_ack()
            }
        };
        persist_queue_state(&state_clone);
        Ok(ack)
    })
    .await?
}
