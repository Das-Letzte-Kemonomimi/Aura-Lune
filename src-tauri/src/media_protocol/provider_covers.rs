//! Covers of the streaming and self-hosted sources, kept in a cache folder.

use super::{app_data_dir, provider_covers_dir};
use crate::commands::integrations::search::cache_meta::{
    ServerScope, cover_cache_budget_bytes, max_bytes_for_mb, server_file_name,
};
use crate::fs_util::write_atomic;
use crate::media_cache::{PruneGate, fnv64};
use crate::single_flight::SingleFlightLocks;
use crate::state::ProviderRuntime;
use providers::shared::{IMAGE_HEAD_BYTES, image_mime};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

/// One download at a time per cover.
static COVER_LOCKS: LazyLock<SingleFlightLocks<String>> = LazyLock::new(SingleFlightLocks::default);

/// Limits how often the provider covers are measured against their budget.
static PROVIDER_COVER_PRUNE: PruneGate = PruneGate::new(20, Duration::from_secs(30));

const COVER_EXTENSIONS: [&str; 7] = ["jpg", "png", "webp", "gif", "avif", "bmp", "svg"];

/// The file name of a cover, without its extension. YouTube has one catalogue; the covers of a
/// server are named so that they can be removed with it.
fn cover_file_stem(provider_id: &str, cover_id: &str) -> String {
    let hash = format!("{:016x}", fnv64(&format!("{provider_id}:{cover_id}")));
    if provider_id == providers::youtube::PROVIDER_ID {
        return hash;
    }
    server_file_name(provider_id, &hash)
}

fn cover_files<'a>(dir: &'a Path, stem: &'a str) -> impl Iterator<Item = PathBuf> + 'a {
    COVER_EXTENSIONS
        .iter()
        .map(move |ext| dir.join(format!("{stem}.{ext}")))
}

/// Whether a file starts like an image. Older versions also stored the error messages of servers.
fn is_image_file(path: &Path) -> bool {
    let Ok(file) = File::open(path) else {
        return false;
    };
    let mut head = Vec::new();
    let read = file.take(IMAGE_HEAD_BYTES as u64).read_to_end(&mut head);
    read.is_ok() && image_mime(&head).is_some()
}

fn find_cached_provider_cover(dir: &Path, stem: &str) -> Option<PathBuf> {
    cover_files(dir, stem).find(|path| is_image_file(path))
}

/// A stored provider cover, marked as just used.
async fn use_cached_provider_cover(dir: &Path, stem: &str) -> Option<PathBuf> {
    let (dir, stem) = (dir.to_path_buf(), stem.to_string());
    tokio::task::spawn_blocking(move || {
        let cached = find_cached_provider_cover(&dir, &stem)?;
        providers::youtube::cache::touch_cache_file_if_stale(&cached, Duration::from_secs(300));
        Some(cached)
    })
    .await
    .ok()
    .flatten()
}

/// Asks the provider for a cover: its bytes and MIME type, and the server they came from.
async fn fetch_cover(
    providers: &ProviderRuntime,
    provider_id: &str,
    cover_id: &str,
) -> Option<(Vec<u8>, String, ServerScope)> {
    let registry = providers.ready_registry().await;
    let provider = registry.get(provider_id).ok()?;
    let server = ServerScope::of(provider.as_ref());
    let (bytes, mime) = provider.fetch_cover_bytes(cover_id).await.ok()?;
    if bytes.is_empty() || (bytes.len() as u64) > metadata::MAX_COVER_BYTES {
        return None;
    }
    let mime = mime.split(';').next().unwrap_or("image/jpeg").trim();
    Some((bytes, mime.to_string(), server))
}

fn cover_extension(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/avif" => "avif",
        "image/bmp" => "bmp",
        "image/svg+xml" => "svg",
        _ => "jpg",
    }
}

/// Writes a cover to the cache folder. When `gate` says so, the least recently used covers then
/// make room until the folder fits into `budget` bytes; the new one stays.
fn store_cover(
    dir: &Path,
    stem: &str,
    mime: &str,
    bytes: &[u8],
    budget: u64,
    gate: &PruneGate,
) -> Option<PathBuf> {
    let target = dir.join(format!("{stem}.{}", cover_extension(mime)));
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
    let stem = cover_file_stem(provider_id, cover_id);

    if let Some(cached) = use_cached_provider_cover(&dir, &stem).await {
        return Some(cached);
    }

    let lock = COVER_LOCKS.get(stem.as_str());
    let _singleflight = lock.lock().await;
    if let Some(cached) = use_cached_provider_cover(&dir, &stem).await {
        return Some(cached);
    }
    {
        // What is still there under this name is no image.
        let (dir, stem) = (dir.clone(), stem.clone());
        let _ = tokio::task::spawn_blocking(move || {
            for broken in cover_files(&dir, &stem) {
                let _ = std::fs::remove_file(broken);
            }
        })
        .await;
    }

    let (bytes, mime, server) = fetch_cover(providers, provider_id, cover_id).await?;
    let _held = server.hold(providers).await?;
    let max_bytes = max_bytes_for_mb(providers.cache_max_mb.load(Ordering::Relaxed));
    let cover_budget = cover_cache_budget_bytes(max_bytes);
    tokio::task::spawn_blocking(move || {
        store_cover(
            &dir,
            &stem,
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
    let (bytes, mime, _) = fetch_cover(providers, provider_id, cover_id).await?;
    Some((bytes, mime))
}

#[cfg(test)]
#[path = "provider_covers_test.rs"]
mod tests;
