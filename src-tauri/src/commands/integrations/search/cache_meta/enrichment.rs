//! Fills in track details in the background and remembers them.

use super::*;
use crate::commands::paths::is_web_url;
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
    let Some(track) = parse_logical_uri(&logical_uri) else {
        return;
    };
    // `resolved` leads to this server, also if another one is connected when its turn comes.
    let asked_server = ServerScope::current(&state.providers, &track.0);
    state.clone().rt.spawn(async move {
        let _queue_turn = if resolved.is_some() {
            None
        } else {
            let Ok(queued) = QUEUED_URIS.get(&logical_uri).try_lock_owned() else {
                return;
            };
            Some((queued, QUEUE_LOOKUPS.acquire().await))
        };
        let _running = RUNNING_URIS.get(&logical_uri).lock_owned().await;
        enrich_track(&state, &logical_uri, track, resolved, asked_server).await;
    });
}

/// Returns `None` when the app has moved on to another server.
async fn enrich_track(
    state: &AppState,
    logical_uri: &str,
    (provider_id, kind, external_id): (String, CatalogItemKind, String),
    resolved: Option<ResolvedStream>,
    asked_server: Option<ServerScope>,
) -> Option<()> {
    let provider = current_registry(state).await.get(&provider_id).ok()?;
    let server = ServerScope::of(provider.as_ref());
    if asked_server.is_some_and(|asked| asked != server) {
        return None;
    }

    let (uri, stream) = (logical_uri.to_string(), resolved.clone());
    let mut meta = state
        .run_blocking(move |state| build_cached_track_meta(state, &uri, stream.as_ref()))
        .await
        .ok()
        .flatten()
        .unwrap_or_else(|| unknown_track_meta(&provider_id, logical_uri));

    let needs_info = needs_enrichment(&meta) || meta.cover_url.is_none();
    if needs_info && let Ok(item) = provider.get_track_info(kind, &external_id).await {
        fill(
            &mut meta.title,
            filled(Some(&item.title)).map(str::to_string),
        );
        fill(&mut meta.artist, item.subtitle);
        fill(&mut meta.album, item.album);
        meta.duration_ms = known_length(meta.duration_ms).or(item.duration_ms);
        meta.cover_url = effective_provider_cover_url(
            &provider_id,
            kind,
            &external_id,
            item.cover_url.as_deref(),
        )
        .or(meta.cover_url);
    }

    // For self-hosted HTTP providers (Navidrome / Jellyfin), optionally cache audio locally in background
    // so repeat plays, offline replay, format probing, and smooth waveforms work seamlessly.
    let (cache_enabled, max_mb) = live_cache_policy(state);
    let to_download = resolved.filter(|stream| {
        provider_id != PROVIDER_ID && !meta.is_cached && cache_enabled && is_web_url(&stream.url)
    });
    if let Some(stream) = to_download {
        if needs_info {
            // The download may take minutes; the details do not wait for it.
            let _held = server.hold(&state.providers).await?;
            publish_track_meta(state, &meta);
        }
        let max_bytes = max_bytes_for_mb(max_mb);
        let saved = download_remote_stream_to_cache(
            &state.providers,
            &server,
            &external_id,
            &stream,
            max_bytes,
        );
        if let Some(path) = saved.await
            && let Ok(probed) =
                tokio::task::spawn_blocking(move || probe_local_audio_format(&path)).await
        {
            fill(&mut meta.codec, probed.codec);
            fill(&mut meta.bitrate_kbps, probed.bitrate_kbps);
            fill(&mut meta.sample_rate_hz, probed.sample_rate_hz);
            meta.duration_ms = known_length(meta.duration_ms).or(probed.duration_ms);
            meta.quality_label = format_provider_quality_label(
                &provider_id,
                meta.codec.as_deref(),
                meta.bitrate_kbps,
                meta.sample_rate_hz,
            );
            meta.is_cached = true;
        }
    }

    let _held = server.hold(&state.providers).await?;
    // Persist sidecar metadata for all providers when caching is enabled
    if cache_enabled {
        let saved = meta.clone();
        let _ = state
            .run_blocking(move |state| {
                let data_dir = &state.providers.data_dir;
                update_any_sidecar_meta(data_dir, &provider_id, &external_id, |sidecar| {
                    fill(&mut sidecar.title, saved.title);
                    fill(&mut sidecar.artist, saved.artist);
                    fill(&mut sidecar.album, saved.album);
                    fill(&mut sidecar.duration_ms, saved.duration_ms);
                    fill(&mut sidecar.cover_url, saved.cover_url);
                    fill(&mut sidecar.codec, saved.codec);
                    fill(&mut sidecar.bitrate_kbps, saved.bitrate_kbps);
                    fill(&mut sidecar.sample_rate_hz, saved.sample_rate_hz);
                });
            })
            .await;
    }
    publish_track_meta(state, &meta);
    Some(())
}

/// A length that is known: some servers say 0 when they do not know it.
fn known_length(duration_ms: Option<u64>) -> Option<u64> {
    duration_ms.filter(|&ms| ms > 0)
}

pub(super) fn needs_enrichment(meta: &ProviderTrackMeta) -> bool {
    meta.album.is_none() || known_length(meta.duration_ms).is_none()
}
