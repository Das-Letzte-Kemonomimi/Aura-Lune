//! Cache size limits, statistics and clean-up.

use super::*;

pub const PROVIDER_CACHE_ENABLED_KEY: &str = "provider_cache_enabled";

pub const PROVIDER_CACHE_MAX_MB_KEY: &str = "provider_cache_max_mb";

pub const DEFAULT_PROVIDER_CACHE_MAX_MB: u64 = 2048; // 2 GiB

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

pub fn live_cache_policy(state: &AppState) -> (bool, u64) {
    (
        state.providers.cache_enabled.load(Ordering::Relaxed),
        state.providers.cache_max_mb.load(Ordering::Relaxed),
    )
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
