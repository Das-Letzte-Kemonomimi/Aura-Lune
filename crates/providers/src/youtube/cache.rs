//! On-disk LRU stream audio + metadata sidecar cache for YouTube Music.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// Default local disk cache limit: 2 GiB (configurable by the user in Settings → Providers).
pub const DEFAULT_MAX_CACHED_AUDIO_BYTES: u64 = 2 * 1024 * 1024 * 1024;
pub const MIN_VALID_AUDIO_BYTES: u64 = 4096;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct CachedProviderSidecar {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub cover_url: Option<String>,
    #[serde(default)]
    pub codec: Option<String>,
    #[serde(default)]
    pub bitrate_kbps: Option<u32>,
    #[serde(default)]
    pub sample_rate_hz: Option<u32>,
    /// yt-dlp format of the cached file (`251`, `774`, …).
    #[serde(default)]
    pub format_id: Option<String>,
    /// Quality tier the file was downloaded at; absent on files from before tiers existed.
    #[serde(default)]
    pub quality: Option<super::quality::StreamQuality>,
    /// ReplayGain 2.0 track gain measured on the cached file (dB).
    #[serde(default)]
    pub track_gain_db: Option<f64>,
    /// Track peak measured on the cached file (1.0 = 0 dBFS).
    #[serde(default)]
    pub track_peak: Option<f64>,
}

pub type CachedYouTubeSidecar = CachedProviderSidecar;

pub fn sanitize_cache_id(raw: &str) -> String {
    let clean: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    // Preserve short ASCII-safe IDs (e.g. 11-char YouTube video IDs) verbatim,
    // while appending a collision-resistant hash suffix when truncated or sanitized.
    if clean == raw && !clean.is_empty() && clean.len() <= 64 {
        return clean;
    }
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in raw.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    let prefix: String = clean.chars().take(48).collect();
    if prefix.is_empty() {
        format!("track_{hash:016x}")
    } else {
        format!("{prefix}_{hash:016x}")
    }
}

/// Marker of a download in progress. A file with it anywhere in its name is never a cache hit.
const PART_MARKER: &str = ".part";

/// Files that are older than this and still partial belong to a download that died.
pub const STALE_PART_FILE_AGE: Duration = Duration::from_secs(10 * 60);

/// Name of the temporary file a download writes before it is renamed to `{key}.{ext}`.
pub fn part_file_name(key: &str, pid: u32, seq: u64) -> String {
    format!("{key}.{pid}.{seq}{PART_MARKER}")
}

pub fn is_audio_cache_filename(name: &str) -> bool {
    !name.contains(PART_MARKER)
        && !name.ends_with(".ytdl")
        && !name.ends_with(".tmp")
        && !name.ends_with(".meta.json")
        && !name.ends_with(".wave.json")
        && !(name.starts_with("browse_") && name.ends_with(".json"))
}

/// Removes partial downloads (`.part`, `.ytdl`) older than `max_age` and returns how many it removed.
pub fn remove_stale_part_files(cache_dir: &Path, max_age: Duration) -> usize {
    let Ok(entries) = std::fs::read_dir(cache_dir) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.contains(PART_MARKER) && !name.ends_with(".ytdl") {
            continue;
        }
        let is_stale = entry
            .metadata()
            .ok()
            .filter(|m| m.is_file())
            .and_then(|m| m.modified().ok())
            .and_then(|mtime| SystemTime::now().duration_since(mtime).ok())
            .is_some_and(|age| age >= max_age);
        if is_stale && std::fs::remove_file(&path).is_ok() {
            removed += 1;
        }
    }
    removed
}

/// Sweeps stale partial downloads the first time `cache_dir` is used in this process.
pub fn sweep_stale_part_files_once(cache_dir: &Path) {
    use std::collections::HashSet;
    use std::sync::{Mutex, OnceLock};
    static SWEPT: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
    let swept = SWEPT.get_or_init(Mutex::default);
    let first_use = swept
        .lock()
        .map(|mut dirs| dirs.insert(cache_dir.to_path_buf()))
        .unwrap_or(false);
    if first_use {
        remove_stale_part_files(cache_dir, STALE_PART_FILE_AGE);
    }
}

pub fn sidecar_meta_path(cache_dir: &Path, safe_id: &str) -> PathBuf {
    cache_dir.join(format!("{safe_id}.meta.json"))
}

pub fn read_sidecar_meta(cache_dir: &Path, video_id: &str) -> Option<CachedProviderSidecar> {
    let path = sidecar_meta_path(cache_dir, &sanitize_cache_id(video_id));
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<CachedProviderSidecar>(&raw).ok()
}

pub fn write_sidecar_meta(cache_dir: &Path, video_id: &str, meta: &CachedProviderSidecar) {
    let _ = std::fs::create_dir_all(cache_dir);
    let path = sidecar_meta_path(cache_dir, &sanitize_cache_id(video_id));
    if let Ok(json) = serde_json::to_string_pretty(meta) {
        let tmp = path.with_extension("json.tmp");
        if std::fs::write(&tmp, json).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }
}

/// Extensions yt-dlp and the servers save audio under, the most likely first.
const AUDIO_CACHE_EXTENSIONS: &[&str] = &["opus", "webm", "m4a", "mp4", "ogg", "mp3"];

fn is_valid_audio_file(metadata: &std::fs::Metadata) -> bool {
    metadata.is_file() && metadata.len() >= MIN_VALID_AUDIO_BYTES
}

/// The cached audio of a track. Blocking. Asks for the usual names first: the directory may hold
/// thousands of files.
pub fn find_cached_audio_file(cache_dir: &Path, safe_id: &str) -> Option<PathBuf> {
    let usual = AUDIO_CACHE_EXTENSIONS
        .iter()
        .map(|ext| cache_dir.join(format!("{safe_id}.{ext}")))
        .find(|path| std::fs::metadata(path).is_ok_and(|m| is_valid_audio_file(&m)));
    if usual.is_some() {
        return usual;
    }
    let entries = std::fs::read_dir(cache_dir).ok()?;
    let prefix = format!("{safe_id}.");
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.starts_with(&prefix) || !is_audio_cache_filename(name) {
            continue;
        }
        if std::fs::metadata(&path).is_ok_and(|m| is_valid_audio_file(&m)) {
            return Some(path);
        }
    }
    None
}

pub fn touch_cache_file(path: &Path) {
    let opened =
        std::fs::File::open(path).or_else(|_| std::fs::OpenOptions::new().write(true).open(path));
    if let Ok(file) = opened {
        let _ = file.set_modified(SystemTime::now());
    }
}

/// Updates `mtime` only when `path` is older than `min_age` to avoid frequent metadata writes on hot hits.
pub fn touch_cache_file_if_stale(path: &Path, min_age: Duration) {
    let is_stale = std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|mtime| SystemTime::now().duration_since(mtime).ok())
        .is_some_and(|age| age >= min_age);
    if is_stale {
        touch_cache_file(path);
    }
}

pub fn remove_cached_audio_files(cache_dir: &Path, safe_id: &str) {
    let Ok(entries) = std::fs::read_dir(cache_dir) else {
        return;
    };
    let prefix = format!("{safe_id}.");
    for entry in entries.flatten() {
        if let Some(name) = entry.file_name().to_str() {
            if name.starts_with(&prefix) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

fn remove_companion_sidecars(audio_path: &Path) {
    let Some(dir) = audio_path.parent() else {
        return;
    };
    let Some(stem) = audio_path.file_stem().and_then(|s| s.to_str()) else {
        return;
    };
    let _ = std::fs::remove_file(dir.join(format!("{stem}.meta.json")));
    let _ = std::fs::remove_file(dir.join(format!("{stem}.wave.json")));
}

/// Evicts oldest-used audio cache files (and their `.meta.json` / `.wave.json` companions)
/// until total audio cache size fits within `max_bytes`, returning bytes freed. The files in `keep`
/// (the one just resolved, the one playing now) are never evicted, but count towards the size.
pub fn prune_audio_cache_to_budget(cache_dir: &Path, keep: &[&Path], max_bytes: u64) -> u64 {
    let Ok(entries) = std::fs::read_dir(cache_dir) else {
        return 0;
    };
    let mut files: Vec<(PathBuf, SystemTime, u64)> = Vec::new();
    let mut keep_bytes = 0_u64;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !is_audio_cache_filename(name) {
            continue;
        }
        let meta = entry.metadata().ok();
        let len = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        if keep.contains(&path.as_path()) {
            keep_bytes = keep_bytes.saturating_add(len);
            continue;
        }
        let modified = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .unwrap_or(std::time::UNIX_EPOCH);
        files.push((path, modified, len));
    }

    let mut total_bytes: u64 = files
        .iter()
        .map(|(_, _, len)| *len)
        .sum::<u64>()
        .saturating_add(keep_bytes);

    let mut freed = 0_u64;
    if total_bytes > max_bytes {
        files.sort_by_key(|(_, modified, _)| *modified);
        for (path, _, len) in files {
            if total_bytes <= max_bytes {
                break;
            }
            if std::fs::remove_file(&path).is_ok() {
                remove_companion_sidecars(&path);
                total_bytes = total_bytes.saturating_sub(len);
                freed = freed.saturating_add(len);
            }
        }
    }
    if max_bytes == 0 {
        // Clean up any orphaned sidecar files whose audio file was already removed.
        let keep_stems: Vec<String> = keep
            .iter()
            .filter_map(|p| p.file_stem())
            .filter_map(|s| s.to_str())
            .map(str::to_string)
            .collect();
        if let Ok(entries) = std::fs::read_dir(cache_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                if (name.ends_with(".meta.json") || name.ends_with(".wave.json"))
                    && !keep_stems
                        .iter()
                        .any(|stem| name.starts_with(&format!("{stem}.")))
                {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
    }
    freed
}

/// Counts cached audio files and total bytes used inside `cache_dir`.
pub fn cached_dir_stats(cache_dir: &Path) -> (usize, u64) {
    let Ok(entries) = std::fs::read_dir(cache_dir) else {
        return (0, 0);
    };
    let mut audio_tracks = 0_usize;
    let mut total_bytes = 0_u64;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let name = path.file_name().and_then(|n| n.to_str());
        if name.is_some_and(|n| n.contains(PART_MARKER)) {
            continue;
        }
        total_bytes = total_bytes.saturating_add(meta.len());
        if name.is_some_and(is_audio_cache_filename) && meta.len() >= MIN_VALID_AUDIO_BYTES {
            audio_tracks += 1;
        }
    }
    (audio_tracks, total_bytes)
}

/// Counts non-temp files and total bytes inside `dir` (used for `provider-covers/`).
pub fn dir_file_stats(dir: &Path) -> (usize, u64) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return (0, 0);
    };
    let mut count = 0_usize;
    let mut total_bytes = 0_u64;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.ends_with(".tmp") || name.contains(".tmp.") || name.ends_with(".part") {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            count += 1;
            total_bytes = total_bytes.saturating_add(meta.len());
        }
    }
    (count, total_bytes)
}

/// Evicts oldest-used files inside `dir` until total bytes fit within `max_bytes`, returning bytes freed.
pub fn prune_files_to_budget(dir: &Path, keep_path: Option<&Path>, max_bytes: u64) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    let mut files: Vec<(PathBuf, SystemTime, u64)> = Vec::new();
    let mut keep_bytes = 0_u64;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.ends_with(".tmp") || name.contains(".tmp.") || name.ends_with(".part") {
            continue;
        }
        let meta = entry.metadata().ok();
        let len = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        if keep_path.is_some_and(|k| k == path.as_path()) {
            keep_bytes = keep_bytes.saturating_add(len);
            continue;
        }
        let modified = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .unwrap_or(std::time::UNIX_EPOCH);
        files.push((path, modified, len));
    }

    let mut total_bytes: u64 = files
        .iter()
        .map(|(_, _, len)| *len)
        .sum::<u64>()
        .saturating_add(keep_bytes);
    if total_bytes <= max_bytes {
        return 0;
    }

    files.sort_by_key(|(_, modified, _)| *modified);
    let mut freed = 0_u64;
    for (path, _, len) in files {
        if total_bytes <= max_bytes {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            total_bytes = total_bytes.saturating_sub(len);
            freed = freed.saturating_add(len);
        }
    }
    freed
}

/// Removes all downloaded stream cache files in `cache_dir` and returns total bytes freed.
pub fn clear_cached_audio_dir(cache_dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(cache_dir) else {
        return 0;
    };
    let mut freed = 0_u64;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            if std::fs::remove_file(path).is_ok() {
                freed = freed.saturating_add(size);
            }
        }
    }
    freed
}
