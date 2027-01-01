//! Folder cover art discovery, ancestor-walk caching and embedded cover extraction.

use crate::walk::canonical;
use domain::paths::is_inside;
use lofty::picture::{Picture, PictureType};
use lofty::tag::Tag;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::sync::atomic::{AtomicU64, Ordering};
use tracing::warn;

static EMBED_COVER_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

const COVER_STEMS: &[&str] = &["cover", "folder", "front", "album", "artwork"];
const COVER_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp"];

#[derive(Default)]
pub(crate) struct ScanContext {
    dir_direct_covers: RwLock<HashMap<PathBuf, Option<PathBuf>>>,
    /// Nested map `title -> album_artist -> has_cover` for allocation-free O(1) lookups.
    album_has_cover: RwLock<HashMap<String, HashMap<String, bool>>>,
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
}

/// `$HOME`, canonical.
fn home_dir() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    Some(canonical(Path::new(&home)))
}

/// The image in `dir` that is named like a cover: the best name first, then the best format.
fn find_cover_in_dir(dir: &Path) -> Option<PathBuf> {
    let rank = |list: &[&str], part: Option<&std::ffi::OsStr>| {
        let part = part?.to_str()?.to_ascii_lowercase();
        list.iter().position(|known| *known == part)
    };
    fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter_map(|path| {
            let stem = rank(COVER_STEMS, path.file_stem())?;
            let extension = rank(COVER_EXTENSIONS, path.extension())?;
            path.is_file().then_some(((stem, extension), path))
        })
        .min()
        .map(|(_, path)| path)
}

fn direct_cover_cached(ctx: &ScanContext, dir: &Path) -> Option<PathBuf> {
    if let Ok(guard) = ctx.dir_direct_covers.read()
        && let Some(hit) = guard.get(dir)
    {
        return hit.clone();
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
    check_dir: impl Fn(&Path) -> Option<PathBuf>,
) -> Option<PathBuf> {
    if let Some(hit) = check_dir(track_dir) {
        return Some(hit);
    }
    if let Some(root) = canon_root {
        let track_dir = if is_inside(track_dir, root) {
            track_dir.to_path_buf()
        } else {
            canonical(track_dir)
        };
        return track_dir
            .ancestors()
            .skip(1)
            .take_while(|dir| is_inside(dir, root))
            .find_map(check_dir);
    }

    let parent = track_dir.parent()?;
    parent.parent()?;
    if home_dir() == Some(canonical(parent)) {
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
    let canon_root = stop_at.map(canonical);
    find_folder_cover_with(track_dir, canon_root.as_deref(), find_cover_in_dir)
}

/// The picture that stands for the song: the front cover, or else the first one in the tags.
pub fn cover_picture(tag: &Tag) -> Option<&Picture> {
    tag.get_picture_type(PictureType::CoverFront)
        .or_else(|| tag.pictures().first())
}

/// The cover in the tags, and the SHA-256 of its bytes in hex.
pub(crate) struct EmbeddedCover<'a> {
    data: &'a [u8],
    sha256: String,
}

impl<'a> EmbeddedCover<'a> {
    pub(crate) fn of(tag: Option<&'a Tag>) -> Option<Self> {
        let data = cover_picture(tag?)?.data();
        Some(Self {
            data,
            sha256: hex::encode(Sha256::digest(data)),
        })
    }

    /// The value of `tracks.cover_hash`: enough of the hash to tell pictures apart.
    pub(crate) fn short_hash(&self) -> String {
        self.sha256[..16].to_string()
    }
}

/// Writes the picture into the folder of covers, unless it is there. `None` when that fails.
fn save_cover(cache_dir: &Path, cover: &EmbeddedCover<'_>) -> Option<PathBuf> {
    let covers_dir = cache_dir.join("covers");
    let target = covers_dir.join(format!("{}.jpg", cover.sha256));
    if target.exists() {
        return Some(target);
    }
    // Several workers may save the same picture at once.
    let tmp_path = covers_dir.join(format!(
        ".tmp_{}_{}_{}.jpg",
        std::process::id(),
        EMBED_COVER_TMP_SEQ.fetch_add(1, Ordering::Relaxed),
        cover.sha256
    ));
    let saved = fs::write(&tmp_path, cover.data).and_then(|()| fs::rename(&tmp_path, &target));
    if let Err(e) = saved {
        warn!("Could not save a cover to {}: {e}", target.display());
        let _ = fs::remove_file(&tmp_path);
    }
    target.exists().then_some(target)
}

/// Saves the embedded artwork, or looks for a cover image in the track's directory/ancestor root.
pub(crate) fn resolve_cover_art_cached(
    cache_dir: &Path,
    file_path: &Path,
    embedded: Option<&EmbeddedCover<'_>>,
    scan_root: Option<&Path>,
    ctx: &ScanContext,
) -> Option<String> {
    let cover = match embedded {
        Some(embedded) => save_cover(cache_dir, embedded),
        None => find_folder_cover_cached(ctx, file_path.parent()?, scan_root),
    };
    Some(cover?.display().to_string())
}
