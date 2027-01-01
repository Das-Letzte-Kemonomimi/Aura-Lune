//! Provider cache policy (`2 GB` default), audio format probing, waveform sidecar cache,
//! and asynchronous metadata / cover enrichment for queued and playing remote tracks.

mod commands;
mod enrichment;
mod policy;
mod probe;
mod remote_audio;
mod server_scope;
mod sidecar;

use super::{current_registry, reload_registry_from_db};
use crate::AppState;
use crate::commands::error::CommandError;
use crate::commands::queue::persist_queue_state;
use crate::fs_util::write_atomic;
use crate::single_flight::SingleFlightLocks;
use audio_engine::sync::{LockExt, RwLockExt};
use domain::analysis::TrackWaveformData;
use lofty::config::ParseOptions;
use lofty::file::{AudioFile, FileType, TaggedFileExt};
use lofty::probe::Probe;
use lofty::properties::FileProperties;
use providers::youtube::PROVIDER_ID;
use providers::youtube::cache::{
    CachedProviderSidecar, cached_dir_stats, clear_cached_audio_dir, dir_file_stats,
    find_cached_audio_file, prune_audio_cache_to_budget, prune_files_to_budget, sanitize_cache_id,
    sidecar_meta_path, touch_cache_file,
};
use providers::{
    CatalogItemKind, ProviderCacheStats, ProviderTrackMeta, ResolvedStream,
    build_provider_cover_url, format_provider_quality_label, parse_logical_uri,
};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{Emitter, State};
use tokio::io::AsyncWriteExt;

pub use commands::*;
pub use enrichment::*;
pub use policy::*;
pub use probe::*;
use remote_audio::download_remote_stream_to_cache;
pub use remote_audio::*;
pub use server_scope::*;
pub use sidecar::*;

pub const PROVIDER_TRACK_META_UPDATED_EVENT: &str = "auralune://provider-track-meta-updated";

pub fn youtube_streams_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("providers").join("youtube").join("streams")
}

pub fn remote_audio_cache_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("providers").join("cache")
}

/// Text that says something, without the blanks around it.
pub fn filled(text: Option<&str>) -> Option<&str> {
    text.map(str::trim).filter(|text| !text.is_empty())
}

/// Puts `value` into `slot` unless it holds something already.
pub(in crate::commands::integrations::search) fn fill<T>(slot: &mut Option<T>, value: Option<T>) {
    if slot.is_none() {
        *slot = value;
    }
}

pub fn effective_provider_cover_url(
    provider_id: &str,
    kind: CatalogItemKind,
    external_id: &str,
    raw_cover_url: Option<&str>,
) -> Option<String> {
    if provider_id == PROVIDER_ID && kind == CatalogItemKind::Track {
        return Some(build_provider_cover_url(provider_id, external_id));
    }
    filled(raw_cover_url).map(str::to_string)
}

/// The name of a cached file of a self-hosted provider, by which its files are found again.
pub fn server_file_name(provider_id: &str, key: &str) -> String {
    format!("{provider_id}_{key}")
}

fn remote_cache_key(provider_id: &str, external_id: &str) -> String {
    server_file_name(provider_id, &sanitize_cache_id(external_id))
}

fn sidecar_dir_and_key(data_dir: &Path, provider_id: &str, external_id: &str) -> (PathBuf, String) {
    if provider_id == PROVIDER_ID {
        let key = sanitize_cache_id(external_id);
        (youtube_streams_dir(data_dir), key)
    } else {
        let key = remote_cache_key(provider_id, external_id);
        (remote_audio_cache_dir(data_dir), key)
    }
}

pub fn find_any_cached_audio(
    data_dir: &Path,
    provider_id: &str,
    external_id: &str,
) -> Option<PathBuf> {
    let (dir, key) = sidecar_dir_and_key(data_dir, provider_id, external_id);
    find_cached_audio_file(&dir, &key)
}

/// What is known about a track that was never listed or played.
pub fn unknown_track_meta(provider_id: &str, logical_uri: &str) -> ProviderTrackMeta {
    ProviderTrackMeta {
        uri: logical_uri.to_string(),
        provider_id: provider_id.to_string(),
        quality_label: format_provider_quality_label(provider_id, None, None, None),
        ..Default::default()
    }
}

/// Computes `ProviderTrackMeta` synchronously from in-memory maps and local cache sidecars.
pub fn build_cached_track_meta(
    state: &AppState,
    logical_uri: &str,
    resolved: Option<&ResolvedStream>,
) -> Option<ProviderTrackMeta> {
    let (provider_id, kind, external_id) = parse_logical_uri(logical_uri)?;
    let data_dir = &state.providers.data_dir;
    let stream = resolved.cloned().unwrap_or_default();
    let sidecar = read_any_sidecar_meta(data_dir, &provider_id, &external_id).unwrap_or_default();
    let known = state
        .providers
        .track_meta
        .read_safe()
        .get(logical_uri)
        .cloned();
    let known = known.unwrap_or_default();

    let local_audio = stream
        .local_path
        .map(PathBuf::from)
        .filter(|path| path.is_file())
        .or_else(|| find_any_cached_audio(data_dir, &provider_id, &external_id));
    let has_codec = stream.codec.is_some() || sidecar.codec.is_some() || known.codec.is_some();
    let has_sample_rate = stream.sample_rate_hz.is_some()
        || sidecar.sample_rate_hz.is_some()
        || known.sample_rate_hz.is_some();
    let probed = local_audio
        .as_deref()
        .filter(|_| !has_codec || !has_sample_rate)
        .map_or_default(probe_local_audio_format);

    let codec = stream
        .codec
        .or(probed.codec)
        .or(sidecar.codec)
        .or(known.codec);
    let bitrate_kbps = stream
        .bitrate_kbps
        .or(probed.bitrate_kbps)
        .or(sidecar.bitrate_kbps)
        .or(known.bitrate_kbps);
    let sample_rate_hz = stream
        .sample_rate_hz
        .or(probed.sample_rate_hz)
        .or(sidecar.sample_rate_hz)
        .or(known.sample_rate_hz);
    let duration_ms = stream
        .duration_ms
        .or(probed.duration_ms)
        .or(sidecar.duration_ms)
        .or(known.duration_ms);
    let stored_cover = state.providers.covers.read_safe().get(logical_uri).cloned();
    let cover = stored_cover.or(known.cover_url).or(sidecar.cover_url);

    Some(ProviderTrackMeta {
        uri: logical_uri.to_string(),
        title: sidecar.title.or(known.title),
        artist: sidecar.artist.or(known.artist),
        album: sidecar.album.or(known.album),
        duration_ms,
        cover_url: effective_provider_cover_url(&provider_id, kind, &external_id, cover.as_deref()),
        quality_label: format_provider_quality_label(
            &provider_id,
            codec.as_deref(),
            bitrate_kbps,
            sample_rate_hz,
        ),
        provider_id,
        codec,
        bitrate_kbps,
        sample_rate_hz,
        is_cached: local_audio.is_some(),
    })
}

/// Stores the details of a stream that was just resolved and looks up what is missing. Blocking.
pub fn note_resolved_stream(state: &AppState, logical_uri: &str, stream: ResolvedStream) {
    if let Some(meta) = build_cached_track_meta(state, logical_uri, Some(&stream)) {
        store_provider_track_meta(state, meta);
    }
    spawn_async_track_enrichment(state.clone(), logical_uri.to_string(), Some(stream));
}

/// A finished file in the stream cache, marked as just used.
async fn use_cached_audio(dir: PathBuf, key: String) -> Option<PathBuf> {
    tokio::task::spawn_blocking(move || {
        let existing = find_cached_audio_file(&dir, &key)?;
        touch_cache_file(&existing);
        Some(existing)
    })
    .await
    .ok()
    .flatten()
}
