//! Small covers for lists and grids.

use super::*;

/// Disk space for thumbnails and resized wallpapers; the ones unused the longest go first.
const THUMBNAIL_CACHE_BUDGET_BYTES: u64 = 384 * 1024 * 1024;

/// A used thumbnail is marked again only when the last mark is older than this.
const THUMBNAIL_TOUCH_INTERVAL: Duration = Duration::from_secs(24 * 60 * 60);

/// Part of the name of a song's thumbnail. Raise it when another picture of the tags is taken, so
/// that thumbnails of the old one are made again; the unused files go with the disk budget.
pub(super) const SONG_COVER_RULE: u32 = 1;

static THUMBNAIL_PRUNE: PruneGate = PruneGate::new(200, Duration::from_secs(600));

static THUMBNAIL_DISK_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Configures the persistent on-disk directory used to cache resized JPEG thumbnails.
pub fn init_thumbnail_cache_dir(dir: PathBuf) {
    let _ = THUMBNAIL_DISK_DIR.set(dir);
}

/// Bytes that the thumbnails and resized wallpapers take.
pub fn thumbnail_cache_size() -> u64 {
    THUMBNAIL_DISK_DIR
        .get()
        .map_or(0, |dir| providers::youtube::cache::dir_file_stats(dir).1)
}

/// Deletes the thumbnails and resized wallpapers, which are made again when they are shown.
/// Returns the bytes freed.
pub fn clear_thumbnail_cache_files() -> u64 {
    THUMBNAIL_DISK_DIR.get().map_or(0, |dir| {
        providers::youtube::cache::clear_cached_audio_dir(dir)
    })
}

pub(super) fn mark_used(path: &Path) {
    providers::youtube::cache::touch_cache_file_if_stale(path, THUMBNAIL_TOUCH_INTERVAL);
}

pub(super) fn thumbnail_disk_path(
    path: &Path,
    bounds: &[u32],
    size: u64,
    mtime: std::time::SystemTime,
) -> Option<PathBuf> {
    let dir = THUMBNAIL_DISK_DIR.get()?;
    let mtime_secs = mtime
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Deterministic 128-bit FNV-1a fingerprint so thumbnails survive restarts.
    let mut h1: u64 = 0xcbf2_9ce4_8422_2325;
    let mut h2: u64 = 0xaf63_bd4c_8601_b7df;
    for b in path
        .to_string_lossy()
        .as_bytes()
        .iter()
        .copied()
        .chain(bounds.iter().flat_map(|bound| bound.to_le_bytes()))
        .chain(size.to_le_bytes())
        .chain(mtime_secs.to_le_bytes())
    {
        h1 ^= u64::from(b);
        h1 = h1.wrapping_mul(0x100_0000_01b3);
        h2 = h2.wrapping_mul(0x100_0000_01b3) ^ u64::from(b);
    }
    Some(dir.join(format!("{h1:016x}{h2:016x}.jpg")))
}

/// Downscales image bytes into a JPEG payload fit within `edge x edge`.
fn thumbnail_jpeg_bytes(bytes: &[u8], edge: u32) -> Option<Vec<u8>> {
    let image = image::load_from_memory(bytes).ok()?;
    let thumb = image.thumbnail(edge, edge).to_rgb8();
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg, 85)
        .encode_image(&thumb)
        .ok()?;
    Some(jpeg)
}

pub(super) fn write_thumbnail_atomically(disk_path: &Path, jpeg: &[u8]) {
    if crate::fs_util::write_atomic(disk_path, jpeg).is_err() {
        return;
    }
    let dir = THUMBNAIL_DISK_DIR
        .get()
        .filter(|dir| disk_path.starts_with(dir));
    if let Some(dir) = dir.filter(|_| THUMBNAIL_PRUNE.note_write(Instant::now())) {
        providers::youtube::cache::prune_files_to_budget(
            dir,
            Some(disk_path),
            THUMBNAIL_CACHE_BUDGET_BYTES,
        );
    }
}

/// Verified `0700` per-user directory fallback when `THUMBNAIL_DISK_DIR` is unset (e.g. unit tests).
fn fallback_thumbnail_temp_path(kind: &str, edge: u32, key: &str) -> Option<PathBuf> {
    let dir = audio_engine::private_dir::fallback_base_dir().join("thumbs");
    audio_engine::private_dir::ensure_private_dir(&dir).ok()?;
    Some(dir.join(format!("auralune_{kind}_thumb_{edge}_{}.jpg", fnv64(key))))
}

/// Returns the on-disk cached JPEG thumbnail for `src` downscaled to `edge` pixels,
/// generating it on miss. Falls back to the validated original file if image decoding fails.
pub fn thumbnail_file(src: &Path, edge: u32) -> Option<PathBuf> {
    let located = locate_image(src, edge)?;
    if let Some(cached) = located.cached_thumbnail() {
        return Some(cached);
    }
    let Located {
        source: path,
        thumbnail: disk_path,
    } = located;

    let bytes = fs::read(&path).ok()?;
    if let Some(jpeg) = thumbnail_jpeg_bytes(&bytes, edge) {
        if let Some(dp) = disk_path {
            write_thumbnail_atomically(&dp, &jpeg);
            if dp.exists() {
                return Some(dp);
            }
        }
        // Fallback when THUMBNAIL_DISK_DIR is not configured (e.g., isolated unit tests).
        if let Some(temp_dp) = fallback_thumbnail_temp_path("cover", edge, &path.to_string_lossy())
        {
            write_thumbnail_atomically(&temp_dp, &jpeg);
            return temp_dp.exists().then_some(temp_dp);
        }
    }

    Some(path)
}

/// Songs remembered as having no art of their own; all are forgotten when there are more.
const MAX_KNOWN_FOLDER_COVERS: usize = 8192;

/// A song without art of its own, and the image in its folder that stands in for it.
struct FolderCover {
    song_modified: SystemTime,
    /// Changes when a file is added to the folder, which may be a better cover.
    folder_modified: SystemTime,
    cover: PathBuf,
}

/// Without this, the tags of such a song are read again for every request: its thumbnail is stored
/// under the image's name, not the song's.
static FOLDER_COVERS: LazyLock<Mutex<HashMap<PathBuf, FolderCover>>> =
    LazyLock::new(Mutex::default);

fn folder_modified(song: &Path) -> Option<SystemTime> {
    fs::metadata(song.parent()?).ok()?.modified().ok()
}

/// The folder cover found for `song` before, while neither the song nor its folder has changed.
pub(super) fn known_folder_cover(song: &Path, meta: &fs::Metadata) -> Option<PathBuf> {
    let modified = meta.modified().ok()?;
    let (folder_then, cover) = FOLDER_COVERS
        .lock_safe()
        .get(song)
        .filter(|known| known.song_modified == modified)
        .map(|known| (known.folder_modified, known.cover.clone()))?;
    (folder_modified(song)? == folder_then && cover.is_file()).then_some(cover)
}

fn remember_folder_cover(song: PathBuf, meta: &fs::Metadata, cover: &Path) {
    let (Ok(song_modified), Some(folder_modified)) = (meta.modified(), folder_modified(&song))
    else {
        return;
    };
    let mut known = FOLDER_COVERS.lock_safe();
    if known.len() >= MAX_KNOWN_FOLDER_COVERS {
        known.clear();
    }
    known.insert(
        song,
        FolderCover {
            song_modified,
            folder_modified,
            cover: cover.to_path_buf(),
        },
    );
}

/// Resolves embedded tag art (using `read_cover_art(true)`) or folder cover for an audio track,
/// returning a downscaled cached JPEG thumbnail path fit within `edge` pixels.
pub fn thumbnail_for_audio(audio_path: &Path, edge: u32) -> Option<PathBuf> {
    use lofty::file::TaggedFileExt;

    let (resolved, meta) = local_audio_file(audio_path)?;
    if let Some(cover) = known_folder_cover(&resolved, &meta) {
        return thumbnail_file(&cover, edge);
    }
    let located = locate_audio(audio_path, edge)?;
    if let Some(cached) = located.cached_thumbnail() {
        return Some(cached);
    }
    let disk_path = located.thumbnail;

    let parse_opts = lofty::config::ParseOptions::new()
        .read_cover_art(true)
        .read_properties(false);
    if let Ok(probe) = lofty::probe::Probe::open(&resolved)
        && let Ok(tagged_file) = probe.options(parse_opts).read()
        && let Some(pic) = tagged_file
            .primary_tag()
            .or_else(|| tagged_file.first_tag())
            .and_then(library::cover_picture)
        && let Some(jpeg) = thumbnail_jpeg_bytes(pic.data(), edge)
    {
        if let Some(dp) = disk_path {
            write_thumbnail_atomically(&dp, &jpeg);
            if dp.exists() {
                return Some(dp);
            }
        }
        if let Some(temp_dp) =
            fallback_thumbnail_temp_path("audio", edge, &resolved.to_string_lossy())
        {
            write_thumbnail_atomically(&temp_dp, &jpeg);
            return temp_dp.exists().then_some(temp_dp);
        }
    }

    let cover = library::find_folder_cover(resolved.parent()?, None)?;
    let thumbnail = thumbnail_file(&cover, edge)?;
    remember_folder_cover(resolved, &meta, &cover);
    Some(thumbnail)
}

#[cfg(test)]
#[path = "thumbnail_test.rs"]
mod tests;
