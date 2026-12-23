//! Provider cache policy (`2 GB` default), audio format probing, waveform sidecar cache,
//! and asynchronous metadata / cover enrichment for queued and playing remote tracks.

use super::{current_registry, reload_registry_from_db};
use crate::commands::error::CommandError;
use crate::commands::queue::persist_queue_state;
use crate::AppState;
use domain::analysis::TrackWaveformData;
use lofty::config::ParseOptions;
use lofty::file::{AudioFile, FileType, TaggedFileExt};
use lofty::probe::Probe;
use lofty::properties::FileProperties;
use providers::youtube::cache::{
    cached_dir_stats, clear_cached_audio_dir, dir_file_stats, find_cached_audio_file,
    prune_audio_cache_to_budget, prune_files_to_budget, sanitize_cache_id, sidecar_meta_path,
    touch_cache_file, CachedProviderSidecar,
};
use providers::{
    build_provider_cover_url, format_provider_quality_label, parse_logical_uri, CatalogItemKind,
    ProviderCacheStats, ProviderTrackMeta, ResolvedStream,
};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, Weak};
use tauri::{Emitter, Manager, State};
use tokio::io::AsyncWriteExt;

pub const PROVIDER_CACHE_ENABLED_KEY: &str = "provider_cache_enabled";
pub const PROVIDER_CACHE_MAX_MB_KEY: &str = "provider_cache_max_mb";
pub const DEFAULT_PROVIDER_CACHE_MAX_MB: u64 = 2048; // 2 GiB
pub const PROVIDER_TRACK_META_UPDATED_EVENT: &str = "auralune://provider-track-meta-updated";

const MAX_REMOTE_AUDIO_CACHE_BYTES: usize = 128 * 1024 * 1024;

pub fn youtube_streams_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("providers").join("youtube").join("streams")
}

pub fn remote_audio_cache_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("providers").join("cache")
}

pub fn parse_cache_policy(settings: &HashMap<String, String>) -> (bool, u64) {
    let enabled = settings
        .get(PROVIDER_CACHE_ENABLED_KEY)
        .map(|v| v != "false")
        .unwrap_or(true);
    let max_mb = settings
        .get(PROVIDER_CACHE_MAX_MB_KEY)
        .and_then(|v| v.trim().parse::<u64>().ok())
        .map(|v| v.clamp(64, 65_536))
        .unwrap_or(DEFAULT_PROVIDER_CACHE_MAX_MB);
    (enabled, max_mb)
}

pub fn max_bytes_for_mb(max_mb: u64) -> u64 {
    max_mb.saturating_mul(1024 * 1024)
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

fn codec_from_file_type(ft: FileType, path: &Path) -> Option<String> {
    let label = match ft {
        FileType::Flac => "FLAC",
        FileType::Mpeg => "MP3",
        FileType::Opus => "OPUS",
        FileType::Vorbis => "OGG",
        FileType::Mp4 => "AAC",
        FileType::Wav => "WAV",
        FileType::Aiff => "AIFF",
        FileType::Aac => "AAC",
        _ => {
            return path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_uppercase())
                .map(|ext| {
                    if ext == "WEBM" {
                        "OPUS".to_string()
                    } else {
                        ext
                    }
                });
        }
    };
    Some(label.to_string())
}

#[derive(Debug, Default)]
pub struct ProbedAudioFormat {
    pub codec: Option<String>,
    pub bitrate_kbps: Option<u32>,
    pub sample_rate_hz: Option<u32>,
    pub duration_ms: Option<u64>,
}

pub fn probe_local_audio_format(path: &Path) -> ProbedAudioFormat {
    let Ok(probe) = Probe::open(path) else {
        return ProbedAudioFormat::default();
    };
    let Ok(tagged) = probe
        .options(ParseOptions::new().read_cover_art(false))
        .read()
    else {
        return ProbedAudioFormat::default();
    };
    let ft = tagged.file_type();
    let props: &FileProperties = tagged.properties();
    let duration_ms = {
        let ms = props.duration().as_millis() as u64;
        (ms > 0).then_some(ms)
    };
    let bitrate_kbps = props.audio_bitrate().filter(|&b| b > 0);
    let sample_rate_hz = props.sample_rate().filter(|&s| s > 0);
    let codec = codec_from_file_type(ft, path);
    ProbedAudioFormat {
        codec,
        bitrate_kbps,
        sample_rate_hz,
        duration_ms,
    }
}

fn remote_cache_key(provider_id: &str, external_id: &str) -> String {
    format!("{provider_id}_{}", sanitize_cache_id(external_id))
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

static SIDECAR_TMP_SEQ: AtomicU64 = AtomicU64::new(1);

fn acquire_sidecar_lock(path: &Path) -> Arc<std::sync::Mutex<()>> {
    static LOCKS: OnceLock<std::sync::Mutex<HashMap<PathBuf, Weak<std::sync::Mutex<()>>>>> =
        OnceLock::new();
    let map = LOCKS.get_or_init(|| std::sync::Mutex::new(HashMap::new()));
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    guard.retain(|_, weak| weak.strong_count() > 0);
    if let Some(existing) = guard.get(path).and_then(Weak::upgrade) {
        return existing;
    }
    let fresh = Arc::new(std::sync::Mutex::new(()));
    guard.insert(path.to_path_buf(), Arc::downgrade(&fresh));
    fresh
}

fn write_json_atomically<T: serde::Serialize>(path: &Path, value: &T) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let Ok(json) = serde_json::to_string_pretty(value) else {
        return;
    };
    let seq = SIDECAR_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("sidecar.json");
    let tmp = path.with_file_name(format!("{name}.tmp.{}.{seq}", std::process::id()));
    if std::fs::write(&tmp, json).is_err() || std::fs::rename(&tmp, path).is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
}

pub fn read_any_sidecar_meta(
    data_dir: &Path,
    provider_id: &str,
    external_id: &str,
) -> Option<CachedProviderSidecar> {
    let (dir, key) = sidecar_dir_and_key(data_dir, provider_id, external_id);
    let path = sidecar_meta_path(&dir, &key);
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<CachedProviderSidecar>(&raw).ok()
}

pub fn write_any_sidecar_meta(
    data_dir: &Path,
    provider_id: &str,
    external_id: &str,
    meta: &CachedProviderSidecar,
) {
    let (dir, key) = sidecar_dir_and_key(data_dir, provider_id, external_id);
    let path = sidecar_meta_path(&dir, &key);
    let lock = acquire_sidecar_lock(&path);
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    write_json_atomically(&path, meta);
}

/// Atomically reads, mutates, and persists the metadata sidecar under a per-file mutex.
pub fn update_any_sidecar_meta<F>(data_dir: &Path, provider_id: &str, external_id: &str, update: F)
where
    F: FnOnce(&mut CachedProviderSidecar),
{
    let (dir, key) = sidecar_dir_and_key(data_dir, provider_id, external_id);
    let path = sidecar_meta_path(&dir, &key);
    let lock = acquire_sidecar_lock(&path);
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let mut sidecar = std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<CachedProviderSidecar>(&raw).ok())
        .unwrap_or_default();
    update(&mut sidecar);
    write_json_atomically(&path, &sidecar);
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
        .read()
        .ok()
        .and_then(|m| m.get(logical_uri).cloned());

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

    let stored_cover = state
        .providers
        .covers
        .read()
        .ok()
        .and_then(|c| c.get(logical_uri).cloned());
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

pub fn store_provider_track_meta(state: &AppState, meta: ProviderTrackMeta) {
    if let Some(ref cov) = meta.cover_url {
        if let Ok(mut covers) = state.providers.covers.write() {
            if covers.len() >= 1024 && !covers.contains_key(&meta.uri) {
                let drop_keys: Vec<String> =
                    covers.keys().take(covers.len() / 2).cloned().collect();
                for k in drop_keys {
                    covers.remove(&k);
                }
            }
            covers.insert(meta.uri.clone(), cov.clone());
        }
    }
    if let Ok(mut map) = state.providers.track_meta.write() {
        if map.len() >= 1024 && !map.contains_key(&meta.uri) {
            let drop_keys: Vec<String> = map.keys().take(map.len() / 2).cloned().collect();
            for k in drop_keys {
                map.remove(&k);
            }
        }
        map.insert(meta.uri.clone(), meta);
    }
}

fn emit_meta_updated(state: &AppState, meta: &ProviderTrackMeta) {
    if let Some(app) = state.providers.events.get() {
        let _ = app.emit(PROVIDER_TRACK_META_UPDATED_EVENT, meta);
    }
}

/// Asynchronously fetches rich track info, caches cover/audio if enabled, probes audio format,
/// updates live `PlaybackQueue` item fields, and notifies the frontend.
pub fn spawn_async_track_enrichment(
    state: AppState,
    logical_uri: String,
    resolved: Option<ResolvedStream>,
) {
    let rt = state.rt.clone();
    rt.spawn(async move {
        let Some((provider_id, kind, external_id)) = parse_logical_uri(&logical_uri) else {
            return;
        };
        let registry = current_registry(&state).await;
        let Ok(provider) = registry.get(&provider_id) else {
            return;
        };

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
        if needs_info {
            if let Ok(item) = provider.get_track_info(kind, &external_id).await {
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
        }

        // For self-hosted HTTP providers (Navidrome / Jellyfin), optionally cache audio locally in background
        // so repeat plays, offline replay, format probing, and smooth waveforms work seamlessly.
        let (cache_enabled, max_mb) = live_cache_policy(&state);
        if provider_id != "youtube" {
            if let Some(ref stream) = resolved {
                if !meta.is_cached
                    && cache_enabled
                    && (stream.url.starts_with("http://") || stream.url.starts_with("https://"))
                {
                    if let Some(cached_path) = download_remote_stream_to_cache(
                        &state.providers.data_dir,
                        &provider_id,
                        &external_id,
                        stream,
                        max_bytes_for_mb(max_mb),
                    )
                    .await
                    {
                        let p_clone = cached_path.clone();
                        if let Ok(probed) =
                            tokio::task::spawn_blocking(move || probe_local_audio_format(&p_clone))
                                .await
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
                }
            }
        }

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

        store_provider_track_meta(&state, meta.clone());
        let updated_queue = state.engine.update_item_metadata_by_uri(
            &logical_uri,
            meta.title.as_deref(),
            meta.artist.as_deref(),
            meta.album.as_deref(),
            meta.duration_ms,
        );
        if updated_queue {
            persist_queue_state(&state);
        }
        emit_meta_updated(&state, &meta);
    });
}

pub fn live_cache_policy(state: &AppState) -> (bool, u64) {
    (
        state.providers.cache_enabled.load(Ordering::Relaxed),
        state.providers.cache_max_mb.load(Ordering::Relaxed),
    )
}

fn extension_from_mime_or_url(mime: Option<&str>, url: &str) -> &'static str {
    let m = mime.unwrap_or("").to_ascii_lowercase();
    if m.contains("flac") || url.contains(".flac") {
        "flac"
    } else if m.contains("opus") {
        "opus"
    } else if m.contains("ogg") || url.contains(".ogg") {
        "ogg"
    } else if m.contains("mp4") || m.contains("aac") || url.contains(".m4a") {
        "m4a"
    } else if m.contains("wav") || url.contains(".wav") {
        "wav"
    } else {
        "mp3"
    }
}

fn shared_remote_http_client() -> Option<&'static reqwest::Client> {
    static CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .no_proxy()
                .timeout(std::time::Duration::from_secs(60))
                .build()
                .ok()
        })
        .as_ref()
}

async fn acquire_remote_download_lock(key: &str) -> Arc<tokio::sync::Mutex<()>> {
    static LOCKS: OnceLock<tokio::sync::Mutex<HashMap<String, Weak<tokio::sync::Mutex<()>>>>> =
        OnceLock::new();
    let map = LOCKS.get_or_init(|| tokio::sync::Mutex::new(HashMap::new()));
    let mut guard = map.lock().await;
    guard.retain(|_, weak| weak.strong_count() > 0);
    if let Some(existing) = guard.get(key).and_then(Weak::upgrade) {
        return existing;
    }
    let fresh = Arc::new(tokio::sync::Mutex::new(()));
    guard.insert(key.to_string(), Arc::downgrade(&fresh));
    fresh
}

struct PartFileCleanup(Option<PathBuf>);

impl Drop for PartFileCleanup {
    fn drop(&mut self) {
        if let Some(ref p) = self.0 {
            let _ = std::fs::remove_file(p);
        }
    }
}

async fn download_remote_stream_to_cache(
    data_dir: &Path,
    provider_id: &str,
    external_id: &str,
    stream: &ResolvedStream,
    max_bytes: u64,
) -> Option<PathBuf> {
    if max_bytes == 0 {
        return None;
    }
    let dir = remote_audio_cache_dir(data_dir);
    tokio::fs::create_dir_all(&dir).await.ok()?;
    {
        let sweep_dir = dir.clone();
        let _ = tokio::task::spawn_blocking(move || {
            providers::youtube::cache::sweep_stale_part_files_once(&sweep_dir);
        })
        .await;
    }
    let key = remote_cache_key(provider_id, external_id);
    let key_lock = acquire_remote_download_lock(&key).await;
    let _singleflight = key_lock.lock().await;

    if let Some(existing) = use_cached_audio(dir.clone(), key.clone()).await {
        return Some(existing);
    }

    let client = shared_remote_http_client()?;
    let mut req = client.get(&stream.url);
    for (k, v) in &stream.headers {
        req = req.header(k.as_str(), v.as_str());
    }
    let mut resp = req.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    if resp
        .content_length()
        .is_some_and(|len| len > MAX_REMOTE_AUDIO_CACHE_BYTES as u64)
    {
        return None;
    }
    let mime = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
        .or_else(|| stream.mime_type.clone());
    let ext = extension_from_mime_or_url(mime.as_deref(), &stream.url);
    let target = dir.join(format!("{key}.{ext}"));

    static PART_SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = PART_SEQ.fetch_add(1, Ordering::Relaxed);
    let part_path = dir.join(providers::youtube::cache::part_file_name(
        &key,
        std::process::id(),
        seq,
    ));
    let mut part_cleanup = PartFileCleanup(Some(part_path.clone()));

    let mut file = tokio::fs::File::create(&part_path).await.ok()?;
    let mut written = 0_usize;
    while let Some(chunk) = resp.chunk().await.ok()? {
        let next_total = written.checked_add(chunk.len())?;
        if next_total > MAX_REMOTE_AUDIO_CACHE_BYTES {
            return None;
        }
        file.write_all(&chunk).await.ok()?;
        written = next_total;
    }
    if written == 0 {
        return None;
    }
    file.flush().await.ok()?;
    drop(file);

    tokio::fs::rename(&part_path, &target).await.ok()?;
    part_cleanup.0 = None;

    let prune_dir = dir.clone();
    let keep = target.clone();
    let _ = tokio::task::spawn_blocking(move || {
        prune_audio_cache_to_budget(&prune_dir, &[keep.as_path()], max_bytes);
    })
    .await;
    Some(target)
}

/// Resolves a local cached audio file path for `auralune-provider://...`, downloading it into the
/// stream cache first if needed. Used wherever GStreamer has to decode the whole track: the
/// waveform and the key/BPM, chord and note analysis.
pub async fn resolve_provider_audio_path(
    state: &AppState,
    logical_uri: &str,
) -> Result<PathBuf, CommandError> {
    let (provider_id, kind, external_id) = parse_logical_uri(logical_uri)
        .ok_or_else(|| CommandError::validation(format!("Invalid provider URI: {logical_uri}")))?;
    let (dir, key) = sidecar_dir_and_key(&state.providers.data_dir, &provider_id, &external_id);
    if let Some(existing) = use_cached_audio(dir, key).await {
        return Ok(existing);
    }
    let registry = current_registry(state).await;
    let provider = registry.get(&provider_id)?;
    let stream = provider.resolve_stream(kind, &external_id).await?;
    if let Some(local) = stream.local_path.as_deref() {
        let path = PathBuf::from(local);
        if path.is_file() {
            return Ok(path);
        }
    }
    if let Ok(url) = reqwest::Url::parse(&stream.url) {
        if url.scheme() == "file" {
            if let Ok(path) = url.to_file_path() {
                if path.is_file() {
                    return Ok(path);
                }
            }
        }
    }
    let (enabled, max_mb) = live_cache_policy(state);
    if enabled && (stream.url.starts_with("http://") || stream.url.starts_with("https://")) {
        if let Some(path) = download_remote_stream_to_cache(
            &state.providers.data_dir,
            &provider_id,
            &external_id,
            &stream,
            max_bytes_for_mb(max_mb),
        )
        .await
        {
            return Ok(path);
        }
    }
    Err(CommandError::not_found(
        "This track could not be saved to the stream cache, so it cannot be analysed. \
         Check that the stream cache is turned on in Settings → Providers.",
    ))
}

fn waveform_sidecar_path(audio_path: &Path) -> Option<PathBuf> {
    let parent = audio_path.parent()?;
    let stem = audio_path.file_stem()?.to_str()?;
    Some(parent.join(format!("{stem}.wave.json")))
}

pub fn read_provider_waveform_sidecar(
    audio_path: &Path,
    count: usize,
) -> Option<TrackWaveformData> {
    let path = waveform_sidecar_path(audio_path)?;
    let raw = std::fs::read_to_string(path).ok()?;
    let data = serde_json::from_str::<TrackWaveformData>(&raw).ok()?;
    (data.sample_count == count && data.peaks.len() == count).then_some(data)
}

pub fn write_provider_waveform_sidecar(audio_path: &Path, data: &TrackWaveformData) {
    if let Some(path) = waveform_sidecar_path(audio_path) {
        if let Ok(json) = serde_json::to_string(data) {
            let lock = acquire_sidecar_lock(&path);
            let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
            let seq = SIDECAR_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
            let name = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("wave.json");
            let tmp = path.with_file_name(format!("{name}.tmp.{}.{seq}", std::process::id()));
            if std::fs::write(&tmp, json).is_err() || std::fs::rename(&tmp, &path).is_err() {
                let _ = std::fs::remove_file(&tmp);
            }
        }
    }
}

/// Sub-budget reserved for `provider-covers/` artwork within `max_bytes` (20%, 32..256 MiB).
pub fn cover_cache_budget_bytes(max_bytes: u64) -> u64 {
    if max_bytes == 0 {
        return 0;
    }
    (max_bytes / 5)
        .clamp(32 * 1024 * 1024, 256 * 1024 * 1024)
        .min(max_bytes / 2)
}

pub fn compute_cache_stats_sync(
    data_dir: &Path,
    cache_enabled: bool,
    max_mb: u64,
) -> ProviderCacheStats {
    let (yt_tracks, yt_bytes) = cached_dir_stats(&youtube_streams_dir(data_dir));
    let (other_tracks, other_bytes) = cached_dir_stats(&remote_audio_cache_dir(data_dir));
    let (cached_covers, cover_bytes) =
        dir_file_stats(&crate::media_protocol::provider_covers_dir(data_dir));
    ProviderCacheStats {
        cache_enabled,
        max_mb,
        used_bytes: yt_bytes
            .saturating_add(other_bytes)
            .saturating_add(cover_bytes),
        cached_tracks: yt_tracks.saturating_add(other_tracks),
        cached_covers,
        cover_bytes,
    }
}

pub fn prune_all_provider_caches_sync(data_dir: &Path, max_bytes: u64) {
    let yt_dir = youtube_streams_dir(data_dir);
    let other_dir = remote_audio_cache_dir(data_dir);
    let covers_dir = crate::media_protocol::provider_covers_dir(data_dir);

    let cover_budget = cover_cache_budget_bytes(max_bytes);
    prune_files_to_budget(&covers_dir, None, cover_budget);
    let (_, cover_bytes) = dir_file_stats(&covers_dir);

    let audio_budget = max_bytes.saturating_sub(cover_bytes);
    let (_, yt_bytes) = cached_dir_stats(&yt_dir);
    let (_, other_bytes) = cached_dir_stats(&other_dir);
    if yt_bytes.saturating_add(other_bytes) <= audio_budget {
        return;
    }
    // Split excess trimming proportionally / prune both to fit remaining audio cap
    let yt_budget = audio_budget.saturating_sub(other_bytes.min(audio_budget / 2));
    prune_audio_cache_to_budget(&yt_dir, &[], yt_budget);
    let (_, yt_after) = cached_dir_stats(&yt_dir);
    let remaining_budget = audio_budget.saturating_sub(yt_after);
    prune_audio_cache_to_budget(&other_dir, &[], remaining_budget);
}

pub fn clear_all_provider_caches_sync(data_dir: &Path) -> u64 {
    let a = clear_cached_audio_dir(&youtube_streams_dir(data_dir));
    let b = clear_cached_audio_dir(&remote_audio_cache_dir(data_dir));
    let c = clear_cached_audio_dir(&crate::media_protocol::provider_covers_dir(data_dir));
    a.saturating_add(b).saturating_add(c)
}

#[tauri::command]
pub async fn search_get_cache_stats(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ProviderCacheStats, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    let (enabled, max_mb) = live_cache_policy(&state);
    let stats =
        tokio::task::spawn_blocking(move || compute_cache_stats_sync(&data_dir, enabled, max_mb))
            .await
            .map_err(|e| CommandError::internal(format!("Cache stats task failed: {e}")))?;
    Ok(stats)
}

#[tauri::command]
pub async fn search_update_cache_settings(
    cache_enabled: bool,
    max_cache_mb: u64,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ProviderCacheStats, CommandError> {
    let clamped_mb = max_cache_mb.clamp(64, 65_536);
    state
        .providers
        .cache_enabled
        .store(cache_enabled, Ordering::Relaxed);
    state
        .providers
        .cache_max_mb
        .store(clamped_mb, Ordering::Relaxed);
    state
        .db
        .set_app_setting(
            PROVIDER_CACHE_ENABLED_KEY,
            if cache_enabled { "true" } else { "false" },
        )
        .await?;
    state
        .db
        .set_app_setting(PROVIDER_CACHE_MAX_MB_KEY, &clamped_mb.to_string())
        .await?;

    let data_dir = app.path().app_data_dir()?;
    let prune_dir = data_dir.clone();
    let max_bytes = if cache_enabled {
        max_bytes_for_mb(clamped_mb)
    } else {
        0
    };
    let stats = tokio::task::spawn_blocking(move || {
        prune_all_provider_caches_sync(&prune_dir, max_bytes);
        compute_cache_stats_sync(&prune_dir, cache_enabled, clamped_mb)
    })
    .await
    .map_err(|e| CommandError::internal(format!("Cache prune task failed: {e}")))?;

    reload_registry_from_db(&state, &data_dir).await?;
    Ok(stats)
}

#[tauri::command]
pub async fn search_get_queue_provider_meta(
    uris: Vec<String>,
    state: State<'_, AppState>,
) -> Result<HashMap<String, ProviderTrackMeta>, CommandError> {
    let mut out = HashMap::new();
    let mut missing = Vec::new();
    {
        let mem = state.providers.track_meta.read().ok();
        for raw in uris {
            let uri = raw.trim();
            if !uri.starts_with("auralune-provider://") {
                continue;
            }
            if let Some(cached) = mem.as_ref().and_then(|m| m.get(uri)) {
                out.insert(uri.to_string(), cached.clone());
                if cached.album.is_none() || cached.duration_ms.unwrap_or(0) == 0 {
                    spawn_async_track_enrichment(state.inner().clone(), uri.to_string(), None);
                }
            } else {
                missing.push(uri.to_string());
            }
        }
    }
    if missing.is_empty() {
        return Ok(out);
    }

    let st = state.inner().clone();
    let disk_entries = tokio::task::spawn_blocking(move || {
        let mut resolved = Vec::with_capacity(missing.len());
        for uri in missing {
            if let Some(meta) = build_cached_track_meta(&st, &uri, None) {
                store_provider_track_meta(&st, meta.clone());
                resolved.push((uri, meta));
            }
        }
        resolved
    })
    .await
    .map_err(|e| CommandError::internal(format!("Queue meta lookup failed: {e}")))?;

    for (uri, meta) in disk_entries {
        let needs_bg = meta.album.is_none() || meta.duration_ms.unwrap_or(0) == 0;
        out.insert(uri.clone(), meta);
        if needs_bg {
            spawn_async_track_enrichment(state.inner().clone(), uri, None);
        }
    }
    Ok(out)
}
