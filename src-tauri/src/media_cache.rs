//! Persistent thumbnail disk cache and small image encoding utilities.

use std::fs;
use std::path::{Path, PathBuf};

use tokio::sync::Semaphore;
use tokio::task::JoinError;

/// Maximum size of a local cover file served to the UI.
const MAX_COVER_FILE_BYTES: u64 = 20 * 1024 * 1024;

/// How many thumbnail jobs may run at once.
pub const MAX_PARALLEL_THUMBNAILS: usize = 4;

static THUMBNAIL_SLOTS: Semaphore = Semaphore::const_new(MAX_PARALLEL_THUMBNAILS);

static THUMBNAIL_DISK_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Runs thumbnail work on the blocking pool, at most [`MAX_PARALLEL_THUMBNAILS`] at a time.
///
/// A cover grid asks for dozens of thumbnails at once, and each miss decodes a full-size image.
/// Unbounded, that spreads over as many threads, and the allocator keeps memory for each of them.
/// The wait happens here, before a thread is taken, so queued requests cost none.
pub async fn run_thumbnail_job<T: Send + 'static>(
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, JoinError> {
    // The semaphore is never closed, so acquiring cannot fail.
    let slot = THUMBNAIL_SLOTS.acquire().await.ok();
    tokio::task::spawn_blocking(move || {
        // Held by the thread, so a cancelled request does not free the slot early.
        let _slot = slot;
        job()
    })
    .await
}

/// Configures the persistent on-disk directory used to cache resized JPEG thumbnails.
pub fn init_thumbnail_cache_dir(dir: PathBuf) {
    let _ = THUMBNAIL_DISK_DIR.set(dir);
}

/// Deterministic 64-bit FNV-1a hash used for I/O-free media cache-busting query versions.
pub fn fnv64(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in input.as_bytes() {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x100_0000_01b3);
    }
    hash
}

/// Validated, size-limited local image file behind a path; `None` for bad paths or oversized files.
fn local_cover_file(path: &Path) -> Option<PathBuf> {
    let resolved =
        crate::commands::paths::ensure_readable(path, crate::commands::paths::IMAGE_EXTENSIONS)
            .ok()?;
    if fs::metadata(&resolved).ok()?.len() > MAX_COVER_FILE_BYTES {
        return None;
    }
    Some(resolved)
}

fn thumbnail_disk_path(
    path: &Path,
    edge: u32,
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
    for &b in path
        .to_string_lossy()
        .as_bytes()
        .iter()
        .chain(edge.to_le_bytes().iter())
        .chain(size.to_le_bytes().iter())
        .chain(mtime_secs.to_le_bytes().iter())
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
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 85)
        .encode_image(&thumb)
        .ok()?;
    Some(jpeg)
}

static THUMB_TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

fn write_thumbnail_atomically(disk_path: &Path, jpeg: &[u8]) {
    if let Some(parent) = disk_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let seq = THUMB_TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let stem = disk_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("thumb");
    let tmp = disk_path.with_file_name(format!("{stem}.tmp.{}.{seq}", std::process::id()));
    if fs::write(&tmp, jpeg).is_err() || fs::rename(&tmp, disk_path).is_err() {
        let _ = fs::remove_file(&tmp);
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
    let path = local_cover_file(src)?;
    let meta = fs::metadata(&path).ok()?;
    let mtime = meta.modified().ok()?;
    let disk_path = thumbnail_disk_path(&path, edge, meta.len(), mtime);

    if let Some(dp) = disk_path.as_ref().filter(|p| p.exists()) {
        return Some(dp.clone());
    }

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

/// Resolves embedded tag art (using `read_cover_art(true)`) or folder cover for an audio track,
/// returning a downscaled cached JPEG thumbnail path fit within `edge` pixels.
pub fn thumbnail_for_audio(audio_path: &Path, edge: u32) -> Option<PathBuf> {
    use lofty::file::TaggedFileExt;

    let resolved = crate::commands::paths::ensure_readable(
        audio_path,
        crate::commands::paths::AUDIO_EXTENSIONS,
    )
    .ok()?;
    let meta = fs::metadata(&resolved).ok()?;
    let mtime = meta.modified().ok()?;
    let disk_path = thumbnail_disk_path(&resolved, edge, meta.len(), mtime);

    if let Some(dp) = disk_path.as_ref().filter(|p| p.exists()) {
        return Some(dp.clone());
    }

    let parse_opts = lofty::config::ParseOptions::new()
        .read_cover_art(true)
        .read_properties(false);
    if let Ok(probe) = lofty::probe::Probe::open(&resolved) {
        if let Ok(tagged_file) = probe.options(parse_opts).read() {
            if let Some(pic) = tagged_file
                .primary_tag()
                .or_else(|| tagged_file.first_tag())
                .and_then(|tag| tag.pictures().first())
            {
                if let Some(jpeg) = thumbnail_jpeg_bytes(pic.data(), edge) {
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
            }
        }
    }

    resolved
        .parent()
        .and_then(|parent| library::find_folder_cover(parent, None))
        .and_then(|cand| thumbnail_file(&cand, edge))
}

/// Encodes image bytes as `data:<mime>;base64,…` (MIME type from the extension).
/// Used only by portable theme/profile exports.
pub fn image_data_uri(extension: &str, bytes: &[u8]) -> String {
    let mime = crate::commands::paths::media_mime_for_ext(extension).unwrap_or("image/jpeg");
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{mime};base64,{b64}")
}
