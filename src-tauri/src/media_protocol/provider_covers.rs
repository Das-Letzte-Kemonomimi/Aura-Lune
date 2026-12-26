//! Covers of the streaming and self-hosted sources, kept in a cache folder.

use super::{app_data_dir, provider_covers_dir};
use crate::commands::integrations::search::cache_meta::{
    cover_cache_budget_bytes, max_bytes_for_mb,
};
use crate::fs_util::write_atomic;
use crate::media_cache::{PruneGate, fnv64};
use crate::single_flight::SingleFlightLocks;
use crate::state::ProviderRuntime;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

/// One download at a time per cover.
static COVER_LOCKS: LazyLock<SingleFlightLocks<String>> = LazyLock::new(SingleFlightLocks::default);

/// Limits how often the provider covers are measured against their budget.
static PROVIDER_COVER_PRUNE: PruneGate = PruneGate::new(20, Duration::from_secs(30));

fn find_cached_provider_cover(dir: &Path, hash: &str) -> Option<PathBuf> {
    for ext in ["jpg", "png", "webp", "gif"] {
        let candidate = dir.join(format!("{hash}.{ext}"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// A stored provider cover, marked as just used.
async fn use_cached_provider_cover(dir: &Path, hash: &str) -> Option<PathBuf> {
    let (dir, hash) = (dir.to_path_buf(), hash.to_string());
    tokio::task::spawn_blocking(move || {
        let cached = find_cached_provider_cover(&dir, &hash)?;
        providers::youtube::cache::touch_cache_file_if_stale(&cached, Duration::from_secs(300));
        Some(cached)
    })
    .await
    .ok()
    .flatten()
}

/// Asks the provider for a cover: its bytes and MIME type.
async fn fetch_cover(
    providers: &ProviderRuntime,
    provider_id: &str,
    cover_id: &str,
) -> Option<(Vec<u8>, String)> {
    let registry = providers.ready_registry().await;
    let provider = registry.get(provider_id).ok()?;
    let (bytes, mime) = provider.fetch_cover_bytes(cover_id).await.ok()?;
    if bytes.is_empty() || (bytes.len() as u64) > metadata::MAX_COVER_BYTES {
        return None;
    }
    let mime = mime.split(';').next().unwrap_or("image/jpeg").trim();
    Some((bytes, mime.to_string()))
}

fn cover_extension(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => "jpg",
    }
}

/// Writes a cover to the cache folder. When `gate` says so, the least recently used covers then
/// make room until the folder fits into `budget` bytes; the new one stays.
fn store_cover(
    dir: &Path,
    hash: &str,
    mime: &str,
    bytes: &[u8],
    budget: u64,
    gate: &PruneGate,
) -> Option<PathBuf> {
    let target = dir.join(format!("{hash}.{}", cover_extension(mime)));
    write_atomic(&target, bytes).ok()?;
    if gate.note_write(Instant::now()) {
        providers::youtube::cache::prune_files_to_budget(dir, Some(&target), budget);
    }
    Some(target)
}

pub(super) async fn resolve_provider_cover_path(
    providers: &ProviderRuntime,
    provider_id: &str,
    cover_id: &str,
) -> Option<PathBuf> {
    let data_dir = app_data_dir().unwrap_or(&providers.data_dir);
    let dir = provider_covers_dir(data_dir);
    let hash = format!("{:016x}", fnv64(&format!("{provider_id}:{cover_id}")));

    if let Some(cached) = use_cached_provider_cover(&dir, &hash).await {
        return Some(cached);
    }

    let lock = COVER_LOCKS.get(hash.as_str());
    let _singleflight = lock.lock().await;
    if let Some(cached) = use_cached_provider_cover(&dir, &hash).await {
        return Some(cached);
    }

    let (bytes, mime) = fetch_cover(providers, provider_id, cover_id).await?;
    let max_bytes = max_bytes_for_mb(providers.cache_max_mb.load(Ordering::Relaxed));
    let cover_budget = cover_cache_budget_bytes(max_bytes);
    tokio::task::spawn_blocking(move || {
        store_cover(
            &dir,
            &hash,
            &mime,
            &bytes,
            cover_budget,
            &PROVIDER_COVER_PRUNE,
        )
    })
    .await
    .ok()
    .flatten()
}

/// Fetches a cover without keeping it, for when the cache is turned off.
pub(super) async fn fetch_uncached_provider_cover(
    providers: &ProviderRuntime,
    provider_id: &str,
    cover_id: &str,
) -> Option<(Vec<u8>, String)> {
    let lock = COVER_LOCKS.get(format!("nocache:{provider_id}:{cover_id}").as_str());
    let _singleflight = lock.lock().await;
    fetch_cover(providers, provider_id, cover_id).await
}

#[cfg(test)]
#[path = "provider_covers_test.rs"]
mod tests;
