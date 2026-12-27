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
use tauri::{Emitter, Manager, State};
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

pub fn effective_provider_cover_url(
    provider_id: &str,
    kind: CatalogItemKind,
    external_id: &str,
    raw_cover_url: Option<&str>,
) -> Option<String> {
    if provider_id == "youtube" && kind == CatalogItemKind::Track {
        return Some(build_provider_cover_url("youtube", external_id));
    }
    raw_cover_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// The name of a cached file of a self-hosted provider, by which its files are found again.
pub fn server_file_name(provider_id: &str, key: &str) -> String {
    format!("{provider_id}_{key}")
}

fn remote_cache_key(provider_id: &str, external_id: &str) -> String {
    server_file_name(provider_id, &sanitize_cache_id(external_id))
}

fn sidecar_dir_and_key(data_dir: &Path, provider_id: &str, external_id: &str) -> (PathBuf, String) {
    if provider_id == "youtube" {
        (
            youtube_streams_dir(data_dir),
            sanitize_cache_id(external_id),
        )
    } else {
        (
            remote_audio_cache_dir(data_dir),
            remote_cache_key(provider_id, external_id),
        )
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

/// Computes `ProviderTrackMeta` synchronously from in-memory maps and local cache sidecars.
pub fn build_cached_track_meta(
    state: &AppState,
    logical_uri: &str,
    resolved: Option<&ResolvedStream>,
) -> Option<ProviderTrackMeta> {
    let (provider_id, kind, external_id) = parse_logical_uri(logical_uri)?;
    let sidecar = read_any_sidecar_meta(&state.providers.data_dir, &provider_id, &external_id);

    let existing = state
        .providers
        .track_meta
        .read_safe()
        .get(logical_uri)
        .cloned();

    let local_audio = resolved
        .and_then(|s| s.local_path.as_deref())
        .map(PathBuf::from)
        .filter(|p| p.is_file())
        .or_else(|| find_any_cached_audio(&state.providers.data_dir, &provider_id, &external_id));

    let has_audio_format = (resolved.and_then(|s| s.codec.as_ref()).is_some()
        || sidecar.as_ref().and_then(|s| s.codec.as_ref()).is_some()
        || existing.as_ref().and_then(|e| e.codec.as_ref()).is_some())
        && (resolved.and_then(|s| s.sample_rate_hz).is_some()
            || sidecar.as_ref().and_then(|s| s.sample_rate_hz).is_some()
            || existing.as_ref().and_then(|e| e.sample_rate_hz).is_some());

    let probed = if has_audio_format {
        ProbedAudioFormat::default()
    } else {
        local_audio
            .as_deref()
            .map(probe_local_audio_format)
            .unwrap_or_default()
    };

    let codec = resolved
        .and_then(|s| s.codec.clone())
        .or(probed.codec)
        .or_else(|| sidecar.as_ref().and_then(|s| s.codec.clone()))
        .or_else(|| existing.as_ref().and_then(|e| e.codec.clone()));
    let bitrate_kbps = resolved
        .and_then(|s| s.bitrate_kbps)
        .or(probed.bitrate_kbps)
        .or_else(|| sidecar.as_ref().and_then(|s| s.bitrate_kbps))
        .or_else(|| existing.as_ref().and_then(|e| e.bitrate_kbps));
    let sample_rate_hz = resolved
        .and_then(|s| s.sample_rate_hz)
        .or(probed.sample_rate_hz)
        .or_else(|| sidecar.as_ref().and_then(|s| s.sample_rate_hz))
        .or_else(|| existing.as_ref().and_then(|e| e.sample_rate_hz));
    let duration_ms = resolved
        .and_then(|s| s.duration_ms)
        .or(probed.duration_ms)
        .or_else(|| sidecar.as_ref().and_then(|s| s.duration_ms))
        .or_else(|| existing.as_ref().and_then(|e| e.duration_ms));

    let stored_cover = state.providers.covers.read_safe().get(logical_uri).cloned();
    let cover_url = effective_provider_cover_url(
        &provider_id,
        kind,
        &external_id,
        stored_cover
            .as_deref()
            .or_else(|| existing.as_ref().and_then(|e| e.cover_url.as_deref()))
            .or_else(|| sidecar.as_ref().and_then(|s| s.cover_url.as_deref())),
    );

    let title = sidecar
        .as_ref()
        .and_then(|s| s.title.clone())
        .or_else(|| existing.as_ref().and_then(|e| e.title.clone()));
    let artist = sidecar
        .as_ref()
        .and_then(|s| s.artist.clone())
        .or_else(|| existing.as_ref().and_then(|e| e.artist.clone()));
    let album = sidecar
        .as_ref()
        .and_then(|s| s.album.clone())
        .or_else(|| existing.as_ref().and_then(|e| e.album.clone()));

    let quality_label =
        format_provider_quality_label(&provider_id, codec.as_deref(), bitrate_kbps, sample_rate_hz);

    Some(ProviderTrackMeta {
        uri: logical_uri.to_string(),
        provider_id,
        title,
        artist,
        album,
        duration_ms,
        cover_url,
        codec,
        bitrate_kbps,
        sample_rate_hz,
        quality_label,
        is_cached: local_audio.is_some(),
    })
}

/// [`build_cached_track_meta`] for async code: it reads the sidecar and may open the audio file.
pub async fn load_cached_track_meta(
    state: &AppState,
    logical_uri: &str,
    resolved: Option<ResolvedStream>,
) -> Option<ProviderTrackMeta> {
    let state = state.clone();
    let logical_uri = logical_uri.to_string();
    tokio::task::spawn_blocking(move || {
        build_cached_track_meta(&state, &logical_uri, resolved.as_ref())
    })
    .await
    .ok()
    .flatten()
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
