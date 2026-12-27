//! On-disk LRU stream audio + metadata sidecar cache for YouTube Music.

use crate::shared::original_cover_url;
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
    let hash = domain::fnv::hash(raw);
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

/// A file that is being written: it has `.tmp.` or an old `.tmp` ending in its name.
fn is_temp_name(name: &str) -> bool {
    name.ends_with(".tmp") || name.contains(".tmp.")
}

pub fn is_audio_cache_filename(name: &str) -> bool {
    !name.contains(PART_MARKER)
        && !name.ends_with(".ytdl")
        && !is_temp_name(name)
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

/// The details stored next to a YouTube track. Older versions could save the app's own address as
/// its cover, which is dropped here.
pub fn read_sidecar_meta(cache_dir: &Path, video_id: &str) -> Option<CachedProviderSidecar> {
    let path = sidecar_meta_path(cache_dir, &sanitize_cache_id(video_id));
    let raw = std::fs::read_to_string(path).ok()?;
    let mut sidecar = serde_json::from_str::<CachedProviderSidecar>(&raw).ok()?;
    sidecar.cover_url = sidecar.cover_url.as_deref().and_then(original_cover_url);
    Some(sidecar)
}

pub fn write_sidecar_meta(cache_dir: &Path, video_id: &str, meta: &CachedProviderSidecar) {
    let path = sidecar_meta_path(cache_dir, &sanitize_cache_id(video_id));
    if let Ok(json) = serde_json::to_string_pretty(meta) {
        let _ = metadata::fs_util::write_atomic(&path, json);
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
        if let Some(name) = entry.file_name().to_str()
            && name.starts_with(&prefix)
        {
            let _ = std::fs::remove_file(entry.path());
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

struct CachedFile {
    path: PathBuf,
    modified: SystemTime,
    len: u64,
}

/// The files in `dir` whose name is `wanted`. Empty when the folder cannot be read.
fn files_in(dir: &Path, wanted: impl Fn(&str) -> bool) -> Vec<CachedFile> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.file_name().to_str().is_some_and(&wanted))
        .filter_map(|entry| {
            let path = entry.path();
            let meta = std::fs::metadata(&path).ok().filter(|m| m.is_file())?;
            Some(CachedFile {
                modified: meta.modified().unwrap_or(std::time::UNIX_EPOCH),
                len: meta.len(),
                path,
            })
        })
        .collect()
}

/// Removes the oldest files until all of them together fit in `max_bytes` and returns the bytes
/// freed. The files in `keep` stay, but count towards the size.
fn evict_oldest(
    mut files: Vec<CachedFile>,
    keep: &[&Path],
    max_bytes: u64,
    on_removed: impl Fn(&Path),
) -> u64 {
    let mut total_bytes = files
        .iter()
        .fold(0_u64, |sum, file| sum.saturating_add(file.len));
    if total_bytes <= max_bytes {
        return 0;
    }
    files.sort_by_key(|file| file.modified);
    let mut freed = 0_u64;
    for file in &files {
        if total_bytes <= max_bytes {
            break;
        }
        if keep.contains(&file.path.as_path()) || std::fs::remove_file(&file.path).is_err() {
            continue;
        }
        on_removed(&file.path);
        total_bytes = total_bytes.saturating_sub(file.len);
        freed = freed.saturating_add(file.len);
    }
    freed
}

/// Evicts oldest-used audio cache files (and their `.meta.json` / `.wave.json` companions)
/// until total audio cache size fits within `max_bytes`, returning bytes freed. The files in `keep`
/// (the one just resolved, the one playing now) are never evicted, but count towards the size.
pub fn prune_audio_cache_to_budget(cache_dir: &Path, keep: &[&Path], max_bytes: u64) -> u64 {
    let audio = files_in(cache_dir, is_audio_cache_filename);
    let freed = evict_oldest(audio, keep, max_bytes, remove_companion_sidecars);
    if max_bytes == 0 {
        remove_orphaned_sidecars(cache_dir, keep);
    }
    freed
}

/// Removes the sidecar files that belong to none of the `keep` files.
fn remove_orphaned_sidecars(cache_dir: &Path, keep: &[&Path]) {
    let keep_prefixes: Vec<String> = keep
        .iter()
        .filter_map(|path| path.file_stem()?.to_str())
        .map(|stem| format!("{stem}."))
        .collect();
    let orphans = files_in(cache_dir, |name| {
        (name.ends_with(".meta.json") || name.ends_with(".wave.json"))
            && !keep_prefixes.iter().any(|prefix| name.starts_with(prefix))
    });
    for file in orphans {
        let _ = std::fs::remove_file(file.path);
    }
}

/// Counts cached audio files and total bytes used inside `cache_dir`.
pub fn cached_dir_stats(cache_dir: &Path) -> (usize, u64) {
    let files = files_in(cache_dir, |name| !name.contains(PART_MARKER));
    let total_bytes = files.iter().map(|file| file.len).sum();
    let audio_tracks = files
        .iter()
        .filter(|file| file.len >= MIN_VALID_AUDIO_BYTES)
        .filter_map(|file| file.path.file_name()?.to_str())
        .filter(|name| is_audio_cache_filename(name))
        .count();
    (audio_tracks, total_bytes)
}

/// Counts non-temp files and total bytes inside `dir` (used for `provider-covers/`).
pub fn dir_file_stats(dir: &Path) -> (usize, u64) {
    let files = files_in(dir, is_finished_file);
    (files.len(), files.iter().map(|file| file.len).sum())
}

fn is_finished_file(name: &str) -> bool {
    !is_temp_name(name) && !name.ends_with(".part")
}

/// Evicts oldest-used files inside `dir` until total bytes fit within `max_bytes`, returning bytes freed.
pub fn prune_files_to_budget(dir: &Path, keep_path: Option<&Path>, max_bytes: u64) -> u64 {
    evict_oldest(
        files_in(dir, is_finished_file),
        keep_path.as_slice(),
        max_bytes,
        |_| {},
    )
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
