//! Folder cover art discovery, ancestor-walk caching and embedded cover extraction.

use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::RwLock;

static EMBED_COVER_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

const COVER_STEMS: &[&str] = &["cover", "folder", "front", "album", "artwork"];
const COVER_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp"];

#[derive(Default)]
pub(crate) struct ScanContext {
    dir_direct_covers: RwLock<HashMap<PathBuf, Option<PathBuf>>>,
    /// Nested map `title -> album_artist -> has_cover` for allocation-free O(1) lookups.
    album_has_cover: RwLock<HashMap<String, HashMap<String, bool>>>,
    dir_album_hint: RwLock<HashMap<PathBuf, Option<(String, String)>>>,
}

impl ScanContext {
    pub(crate) fn from_cover_map(album_has_cover: HashMap<(String, String), bool>) -> Self {
        let mut nested: HashMap<String, HashMap<String, bool>> = HashMap::new();
        for ((title, album_artist), has_cover) in album_has_cover {
            nested
                .entry(title)
                .or_default()
                .insert(album_artist, has_cover);
        }
        Self {
            dir_direct_covers: RwLock::new(HashMap::new()),
            album_has_cover: RwLock::new(nested),
            dir_album_hint: RwLock::new(HashMap::new()),
        }
    }

    pub(crate) fn has_album_cover(&self, title: &str, album_artist: &str) -> bool {
        self.album_has_cover
            .read()
            .ok()
            .and_then(|map| map.get(title)?.get(album_artist).copied())
            .unwrap_or(false)
    }

    pub(crate) fn mark_album_cover(&self, title: String, album_artist: String) {
        if let Ok(mut map) = self.album_has_cover.write() {
            map.entry(title).or_default().insert(album_artist, true);
        }
    }

    pub(crate) fn should_skip_embedded_cover(&self, parent: Option<&Path>) -> bool {
        let Some(dir) = parent else {
            return false;
        };
        let hint = self
            .dir_album_hint
            .read()
            .ok()
            .and_then(|map| map.get(dir).cloned().flatten());
        let Some((title, album_artist)) = hint else {
            return false;
        };
        self.has_album_cover(&title, &album_artist)
    }

    pub(crate) fn mark_dir_mixed(&self, parent: Option<&Path>) {
        if let Some(dir) = parent {
            if let Ok(mut map) = self.dir_album_hint.write() {
                map.insert(dir.to_path_buf(), None);
            }
        }
    }

    pub(crate) fn record_dir_album(&self, parent: Option<&Path>, title: &str, album_artist: &str) {
        let Some(dir) = parent else {
            return;
        };
        if let Ok(mut map) = self.dir_album_hint.write() {
            match map.get(dir) {
                None => {
                    map.insert(
                        dir.to_path_buf(),
                        Some((title.to_string(), album_artist.to_string())),
                    );
                }
                Some(Some((prev_t, prev_a))) if prev_t != title || prev_a != album_artist => {
                    map.insert(dir.to_path_buf(), None);
                }
                _ => {}
            }
        }
    }
}

fn home_dir_canonical() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(|h| {
            let p = PathBuf::from(h);
            domain::paths::strip_verbatim_prefix(p.canonicalize().unwrap_or(p))
        })
}

fn entry_is_regular_file(entry: &fs::DirEntry, path: &Path) -> bool {
    match entry.file_type() {
        Ok(ft) if ft.is_symlink() => path.is_file(),
        Ok(ft) => ft.is_file(),
        Err(_) => path.is_file(),
    }
}

fn find_cover_in_dir(dir: &Path) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    let mut best: Option<(usize, usize, String, PathBuf)> = None;

    for entry in entries.flatten() {
        let path = entry.path();
        if !entry_is_regular_file(&entry, &path) {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(ext) = path.extension().and_then(|s| s.to_str()) else {
            continue;
        };
        let stem_lower = stem.to_ascii_lowercase();
        let ext_lower = ext.to_ascii_lowercase();
        let Some(stem_idx) = COVER_STEMS.iter().position(|s| *s == stem_lower) else {
            continue;
        };
        let Some(ext_idx) = COVER_EXTENSIONS.iter().position(|e| *e == ext_lower) else {
            continue;
        };
        let name_lower = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();

        let key = (stem_idx, ext_idx, name_lower);
        let replace = match &best {
            None => true,
            Some((bi, be, bn, _)) => key < (*bi, *be, bn.clone()),
        };
        if replace {
            best = Some((key.0, key.1, key.2, path));
        }
    }

    best.map(|(_, _, _, path)| path)
}

fn direct_cover_cached(ctx: &ScanContext, dir: &Path) -> Option<PathBuf> {
    if let Ok(guard) = ctx.dir_direct_covers.read() {
        if let Some(hit) = guard.get(dir) {
            return hit.clone();
        }
    }
    let found = find_cover_in_dir(dir);
    if let Ok(mut guard) = ctx.dir_direct_covers.write() {
        guard.insert(dir.to_path_buf(), found.clone());
    }
    found
}

/// Shared ancestor walk used by both cached directory scans and single-file lookups.
fn find_folder_cover_with(
    track_dir: &Path,
    canon_root: Option<&Path>,
    mut check_dir: impl FnMut(&Path) -> Option<PathBuf>,
) -> Option<PathBuf> {
    if let Some(hit) = check_dir(track_dir) {
        return Some(hit);
    }

    if let Some(root) = canon_root {
        let mut current = if track_dir.starts_with(root) {
            track_dir.to_path_buf()
        } else {
            track_dir
                .canonicalize()
                .unwrap_or_else(|_| track_dir.to_path_buf())
        };

        while current != root && current.starts_with(root) {
            let Some(parent) = current.parent() else {
                break;
            };
            if !parent.starts_with(root) {
                break;
            }
            if let Some(hit) = check_dir(parent) {
                return Some(hit);
            }
            current = parent.to_path_buf();
        }
        return None;
    }

    let parent = track_dir.parent()?;
    parent.parent()?;
    let canon_parent = domain::paths::strip_verbatim_prefix(
        parent
            .canonicalize()
            .unwrap_or_else(|_| parent.to_path_buf()),
    );
    if home_dir_canonical().as_ref() == Some(&canon_parent) {
        return None;
    }
    check_dir(parent)
}

pub(crate) fn find_folder_cover_cached(
    ctx: &ScanContext,
    track_dir: &Path,
    canon_root: Option<&Path>,
) -> Option<PathBuf> {
    find_folder_cover_with(track_dir, canon_root, |dir| direct_cover_cached(ctx, dir))
}

/// Finds a local cover image for a track directory (case-insensitive stems/extensions).
///
/// Always checks `track_dir` first. When `stop_at` is `Some(root)` (directory scan),
/// walks upward through ancestor directories up to and including `root`.
/// When `stop_at` is `None` (single-file lookup), falls back one parent level up
/// (e.g. an album or collection root above `Disc 1/`), excluding `/` and `$HOME`.
pub fn find_folder_cover(track_dir: &Path, stop_at: Option<&Path>) -> Option<PathBuf> {
    let canon_root = stop_at.map(|r| {
        domain::paths::strip_verbatim_prefix(r.canonicalize().unwrap_or_else(|_| r.to_path_buf()))
    });
    find_folder_cover_with(track_dir, canon_root.as_deref(), find_cover_in_dir)
}

/// Looks for embedded artwork in tags, or a cover image in the track's directory/ancestor root.
pub(crate) fn resolve_cover_art_cached(
    cache_dir: &Path,
    file_path: &Path,
    tag: Option<&lofty::tag::Tag>,
    scan_root: Option<&Path>,
    ctx: &ScanContext,
) -> Option<String> {
    if let Some(tag) = tag {
        if let Some(pic) = tag.pictures().first() {
            let data = pic.data();
            let mut hasher = Sha256::new();
            hasher.update(data);
            let hash_str = hex::encode(hasher.finalize());
            let covers_dir = cache_dir.join("covers");
            let target_path = covers_dir.join(format!("{hash_str}.jpg"));

            if !target_path.exists() {
                let seq = EMBED_COVER_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
                let tmp_path = covers_dir.join(format!(
                    ".tmp_{}_{}_{}.jpg",
                    std::process::id(),
                    seq,
                    hash_str
                ));
                if fs::write(&tmp_path, data).is_ok() {
                    if fs::rename(&tmp_path, &target_path).is_err() {
                        let _ = fs::remove_file(&tmp_path);
                    }
                } else {
                    let _ = fs::remove_file(&tmp_path);
                }
            }
            return Some(target_path.display().to_string());
        }
    }

    file_path
        .parent()
        .and_then(|parent| find_folder_cover_cached(ctx, parent, scan_root))
        .map(|cand| cand.display().to_string())
}
