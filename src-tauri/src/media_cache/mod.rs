//! Persistent disk cache for thumbnails and screen-sized wallpapers, and small image utilities.

mod slots;
mod thumbnail;
mod wallpaper;

use audio_engine::sync::LockExt;
use image::codecs::jpeg::{JpegDecoder, JpegEncoder};
use image::codecs::png::{PngDecoder, PngEncoder};
use image::codecs::webp::WebPDecoder;
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::{DynamicImage, GenericImageView, ImageDecoder, ImageEncoder, ImageFormat};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tokio::sync::Semaphore;
use tokio::task::JoinError;

pub use slots::*;
pub use thumbnail::*;
use thumbnail::{known_folder_cover, mark_used, thumbnail_disk_path, write_thumbnail_atomically};
pub use wallpaper::*;

/// Maximum size of a local cover file served to the UI.
const MAX_COVER_FILE_BYTES: u64 = 20 * 1024 * 1024;

/// A picture to show as a cover.
#[derive(Debug, Clone)]
pub enum CoverSource {
    Image(PathBuf),
    /// The art embedded in an audio file, or else the cover image in its folder.
    Audio(PathBuf),
}

impl CoverSource {
    fn locate(&self, edge: u32) -> Option<Located> {
        match self {
            Self::Image(path) => locate_image(path, edge),
            Self::Audio(path) => locate_audio(path, edge),
        }
    }

    fn thumbnail(&self, edge: u32) -> Option<PathBuf> {
        match self {
            Self::Image(path) => thumbnail_file(path, edge),
            Self::Audio(path) => thumbnail_for_audio(path, edge),
        }
    }
}

/// Finds the thumbnail of the first of `sources` that has one and hands its path to `read`, on the
/// same blocking thread. A thumbnail that exists already never waits for ones being made.
pub async fn with_thumbnail<T: Send + 'static>(
    sources: Vec<CoverSource>,
    edge: u32,
    read: impl FnOnce(&Path) -> T + Send + 'static,
) -> Option<T> {
    let quick = tokio::task::spawn_blocking(move || {
        let first = sources.iter().find_map(|source| source.locate(edge));
        match first.and_then(|located| located.cached_thumbnail()) {
            Some(path) => Ok(read(&path)),
            None => Err((sources, read)),
        }
    })
    .await
    .ok()?;
    let (sources, read) = match quick {
        Ok(value) => return Some(value),
        Err(missing) => missing,
    };
    run_thumbnail_job(move || {
        let path = sources.iter().find_map(|source| source.thumbnail(edge))?;
        Some(read(&path))
    })
    .await
    .ok()
    .flatten()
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
fn local_cover_file(path: &Path) -> Option<(PathBuf, fs::Metadata)> {
    let resolved =
        crate::commands::paths::ensure_readable(path, crate::commands::paths::IMAGE_EXTENSIONS)
            .ok()?;
    let meta = fs::metadata(&resolved).ok()?;
    (meta.len() <= MAX_COVER_FILE_BYTES).then_some((resolved, meta))
}

/// A validated source file and where its thumbnail is kept (nowhere without a cache folder).
struct Located {
    source: PathBuf,
    thumbnail: Option<PathBuf>,
}

impl Located {
    /// The thumbnail if it was made before, marked as used.
    fn cached_thumbnail(&self) -> Option<PathBuf> {
        let path = self.thumbnail.as_ref().filter(|path| path.exists())?;
        mark_used(path);
        Some(path.clone())
    }
}

fn locate_image(src: &Path, edge: u32) -> Option<Located> {
    let (source, meta) = local_cover_file(src)?;
    let thumbnail = thumbnail_disk_path(&source, &[edge], meta.len(), meta.modified().ok()?);
    Some(Located { source, thumbnail })
}

/// Validated local audio file behind a path.
fn local_audio_file(path: &Path) -> Option<(PathBuf, fs::Metadata)> {
    let resolved =
        crate::commands::paths::ensure_readable(path, crate::commands::paths::AUDIO_EXTENSIONS)
            .ok()?;
    let meta = fs::metadata(&resolved).ok()?;
    Some((resolved, meta))
}

fn locate_audio(audio_path: &Path, edge: u32) -> Option<Located> {
    let (source, meta) = local_audio_file(audio_path)?;
    if let Some(cover) = known_folder_cover(&source, &meta) {
        return locate_image(&cover, edge);
    }
    let thumbnail = thumbnail_disk_path(&source, &[edge], meta.len(), meta.modified().ok()?);
    Some(Located { source, thumbnail })
}

/// Encodes image bytes as `data:<mime>;base64,…` (MIME type from the extension).
/// Used only by portable theme/profile exports.
pub fn image_data_uri(extension: &str, bytes: &[u8]) -> String {
    let mime = crate::commands::paths::media_mime_for_ext(extension).unwrap_or("image/jpeg");
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{mime};base64,{b64}")
}
