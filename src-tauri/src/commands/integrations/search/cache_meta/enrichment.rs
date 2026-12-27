//! Fills in track details in the background and remembers them.

use super::*;
use crate::single_flight::SingleFlightLocks;
use std::sync::LazyLock;
use tokio::sync::Semaphore;

/// How many tracks that are only in the queue are looked up at once.
static QUEUE_LOOKUPS: Semaphore = Semaphore::const_new(4);
/// Tracks of the queue whose lookup waits or runs, so that a second request does not repeat it.
static QUEUED_URIS: LazyLock<SingleFlightLocks<String>> = LazyLock::new(Default::default);
/// Tracks being filled in right now.
static RUNNING_URIS: LazyLock<SingleFlightLocks<String>> = LazyLock::new(Default::default);

/// Most entries kept per map of provider metadata.
const MAX_REMEMBERED: usize = 1024;

/// Adds an entry; a full map first forgets half of the others.
fn remember<T>(map: &mut HashMap<String, T>, uri: String, value: T) {
    if map.len() >= MAX_REMEMBERED && !map.contains_key(&uri) {
        let forgotten: Vec<String> = map.keys().take(map.len() / 2).cloned().collect();
        for key in forgotten {
            map.remove(&key);
        }
    }
    map.insert(uri, value);
}

pub fn store_provider_track_meta(state: &AppState, meta: ProviderTrackMeta) {
    let providers = &state.providers;
    if let Some(cover_url) = &meta.cover_url {
        let mut covers = providers.covers.write_safe();
        remember(&mut covers, meta.uri.clone(), cover_url.clone());
    }
    let mut known = providers.track_meta.write_safe();
    remember(&mut known, meta.uri.clone(), meta);
}

fn emit_meta_updated(state: &AppState, meta: &ProviderTrackMeta) {
    if let Some(app) = state.providers.events.get() {
        let _ = app.emit(PROVIDER_TRACK_META_UPDATED_EVENT, meta);
    }
}

/// Remembers the details of a track and shows them in the queue and the player.
fn publish_track_meta(state: &AppState, meta: &ProviderTrackMeta) {
    store_provider_track_meta(state, meta.clone());
    let updated_queue = state.engine.update_item_metadata_by_uri(
        &meta.uri,
        meta.title.as_deref(),
        meta.artist.as_deref(),
        meta.album.as_deref(),
        meta.duration_ms,
    );
    if updated_queue {
        persist_queue_state(state);
    }
    emit_meta_updated(state, meta);
}

/// Asynchronously fetches rich track info, caches cover/audio if enabled, probes audio format,
/// updates live `PlaybackQueue` item fields, and notifies the frontend.
///
/// A track that is about to play comes with `resolved` and always runs. The others wait for a free
/// slot, and are skipped while the same track already waits or runs.
pub fn spawn_async_track_enrichment(
    state: AppState,
    logical_uri: String,
    resolved: Option<ResolvedStream>,
) {
    let Some((provider_id, kind, external_id)) = parse_logical_uri(&logical_uri) else {
        return;
    };
    // `resolved` leads to this server, also if another one is connected when its turn comes.
    let asked_server = ServerScope::current(&state.providers, &provider_id);
    let rt = state.rt.clone();
    rt.spawn(async move {
        let mut queue_turn = None;
        if resolved.is_none() {
            let Ok(queued) = QUEUED_URIS.get(&logical_uri).try_lock_owned() else {
                return;
            };
            queue_turn = Some((queued, QUEUE_LOOKUPS.acquire().await));
        }
        let _running = RUNNING_URIS.get(&logical_uri).lock_owned().await;

        let registry = current_registry(&state).await;
        let Ok(provider) = registry.get(&provider_id) else {
            return;
        };
        let server = ServerScope::of(provider.as_ref());
        if asked_server.is_some_and(|asked| asked != server) {
            return;
        }

        let mut meta = load_cached_track_meta(&state, &logical_uri, resolved.clone())
            .await
            .unwrap_or_else(|| ProviderTrackMeta {
                uri: logical_uri.clone(),
                provider_id: provider_id.clone(),
                quality_label: format_provider_quality_label(&provider_id, None, None, None),
                ..Default::default()
            });

        let needs_info =
            meta.album.is_none() || meta.duration_ms.unwrap_or(0) == 0 || meta.cover_url.is_none();
        if needs_info && let Ok(item) = provider.get_track_info(kind, &external_id).await {
            if meta.title.is_none() && !item.title.trim().is_empty() {
                meta.title = Some(item.title.clone());
            }
            if meta.artist.is_none() {
                meta.artist = item.subtitle.clone();
            }
            if meta.album.is_none() {
                meta.album = item.album.clone();
            }
            if meta.duration_ms.unwrap_or(0) == 0 {
                meta.duration_ms = item.duration_ms;
            }
            if let Some(cov) = effective_provider_cover_url(
                &provider_id,
                kind,
                &external_id,
                item.cover_url.as_deref(),
            ) {
                meta.cover_url = Some(cov);
            }
        }

        // For self-hosted HTTP providers (Navidrome / Jellyfin), optionally cache audio locally in background
        // so repeat plays, offline replay, format probing, and smooth waveforms work seamlessly.
        let (cache_enabled, max_mb) = live_cache_policy(&state);
        let to_download = resolved.as_ref().filter(|stream| {
            provider_id != "youtube"
                && !meta.is_cached
                && cache_enabled
                && (stream.url.starts_with("http://") || stream.url.starts_with("https://"))
        });
        if needs_info && to_download.is_some() {
            // The download may take minutes; the details do not wait for it.
            let Some(_held) = server.hold(&state.providers).await else {
                return;
            };
            publish_track_meta(&state, &meta);
        }
        if let Some(stream) = to_download
            && let Some(cached_path) = download_remote_stream_to_cache(
                &state.providers,
                &server,
                &external_id,
                stream,
                max_bytes_for_mb(max_mb),
            )
            .await
        {
            let p_clone = cached_path.clone();
            if let Ok(probed) =
                tokio::task::spawn_blocking(move || probe_local_audio_format(&p_clone)).await
            {
                if meta.codec.is_none() {
                    meta.codec = probed.codec;
                }
                if meta.bitrate_kbps.is_none() {
                    meta.bitrate_kbps = probed.bitrate_kbps;
                }
                if meta.sample_rate_hz.is_none() {
                    meta.sample_rate_hz = probed.sample_rate_hz;
                }
                if meta.duration_ms.unwrap_or(0) == 0 {
                    meta.duration_ms = probed.duration_ms;
                }
                meta.quality_label = format_provider_quality_label(
                    &provider_id,
                    meta.codec.as_deref(),
                    meta.bitrate_kbps,
                    meta.sample_rate_hz,
                );
                meta.is_cached = true;
            }
        }

        let Some(_held) = server.hold(&state.providers).await else {
            return;
        };
        // Persist sidecar metadata for all providers when caching is enabled
        if cache_enabled {
            let data_dir = state.providers.data_dir.clone();
            let pid = provider_id.clone();
            let eid = external_id.clone();
            let meta_snap = meta.clone();
            let _ = tokio::task::spawn_blocking(move || {
                update_any_sidecar_meta(&data_dir, &pid, &eid, |sidecar| {
                    if sidecar.title.is_none() {
                        sidecar.title = meta_snap.title;
                    }
                    if sidecar.artist.is_none() {
                        sidecar.artist = meta_snap.artist;
                    }
                    if sidecar.album.is_none() {
                        sidecar.album = meta_snap.album;
                    }
                    if sidecar.duration_ms.is_none() {
                        sidecar.duration_ms = meta_snap.duration_ms;
                    }
                    if sidecar.cover_url.is_none() {
                        sidecar.cover_url = meta_snap.cover_url;
                    }
                    if sidecar.codec.is_none() {
                        sidecar.codec = meta_snap.codec;
                    }
                    if sidecar.bitrate_kbps.is_none() {
                        sidecar.bitrate_kbps = meta_snap.bitrate_kbps;
                    }
                    if sidecar.sample_rate_hz.is_none() {
                        sidecar.sample_rate_hz = meta_snap.sample_rate_hz;
                    }
                });
            })
            .await;
        }

        publish_track_meta(&state, &meta);
        drop(queue_turn);
    });
}
