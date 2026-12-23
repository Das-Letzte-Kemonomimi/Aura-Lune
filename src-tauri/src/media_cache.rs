//! Persistent disk cache for thumbnails and screen-sized wallpapers, and small image utilities.

use std::fs::{self, File};
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use image::codecs::jpeg::{JpegDecoder, JpegEncoder};
use image::codecs::png::{PngDecoder, PngEncoder};
use image::codecs::webp::WebPDecoder;
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::{DynamicImage, GenericImageView, ImageDecoder, ImageEncoder, ImageFormat};
use tokio::sync::Semaphore;
use tokio::task::JoinError;

/// Maximum size of a local cover file served to the UI.
const MAX_COVER_FILE_BYTES: u64 = 20 * 1024 * 1024;

/// How many thumbnail jobs may run at once.
pub const MAX_PARALLEL_THUMBNAILS: usize = 4;

static THUMBNAIL_SLOTS: Semaphore = Semaphore::const_new(MAX_PARALLEL_THUMBNAILS);

/// Wallpapers are resized one at a time, apart from the covers: one takes far longer than a cover,
/// and a few of them would hold up a whole cover grid.
static WALLPAPER_SLOT: Semaphore = Semaphore::const_new(1);

/// Disk space for thumbnails and resized wallpapers; the ones unused the longest go first.
const THUMBNAIL_CACHE_BUDGET_BYTES: u64 = 384 * 1024 * 1024;

/// A used thumbnail is marked again only when the last mark is older than this.
const THUMBNAIL_TOUCH_INTERVAL: Duration = Duration::from_secs(24 * 60 * 60);

static THUMBNAIL_PRUNE: PruneGate = PruneGate::new(200, Duration::from_secs(600));

static THUMBNAIL_DISK_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Screen size assumed when the monitors cannot be measured.
const DEFAULT_SCREEN_SIZE: (u32, u32) = (2560, 1440);

/// Wallpapers with more pixels than this are shown as they are: decoding them costs too much.
const MAX_WALLPAPER_SOURCE_PIXELS: u64 = 64_000_000;

static SCREEN_SIZE: std::sync::OnceLock<(u32, u32)> = std::sync::OnceLock::new();

/// Limits how often a cache folder is measured and trimmed, since that lists every file in it.
pub struct PruneGate {
    max_writes: u32,
    interval: Duration,
    /// Files written since the last trim, and when that was.
    since_last: Mutex<(u32, Option<Instant>)>,
}

impl PruneGate {
    /// Due after `max_writes` new files or once `interval` has passed, whichever comes first.
    pub const fn new(max_writes: u32, interval: Duration) -> Self {
        Self {
            max_writes,
            interval,
            since_last: Mutex::new((0, None)),
        }
    }

    /// Counts a written file and says whether to trim the folder now.
    pub fn note_write(&self, now: Instant) -> bool {
        let mut since_last = self
            .since_last
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let (writes, last) = &mut *since_last;
        *writes += 1;
        let due = *writes >= self.max_writes
            || last.is_none_or(|last| now.duration_since(last) >= self.interval);
        if due {
            *since_last = (0, Some(now));
        }
        due
    }
}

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

/// Runs wallpaper work that may resize an image, one job at a time.
pub async fn run_wallpaper_job<T: Send + 'static>(
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, JoinError> {
    run_with_slot(&WALLPAPER_SLOT, job).await
}

/// Runs thumbnail work on the blocking pool, at most [`MAX_PARALLEL_THUMBNAILS`] at a time.
///
/// A cover grid asks for dozens of thumbnails at once, and each miss decodes a full-size image.
/// Unbounded, that spreads over as many threads, and the allocator keeps memory for each of them.
/// The wait happens here, before a thread is taken, so queued requests cost none.
pub async fn run_thumbnail_job<T: Send + 'static>(
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, JoinError> {
    run_with_slot(&THUMBNAIL_SLOTS, job).await
}

async fn run_with_slot<T: Send + 'static>(
    slots: &'static Semaphore,
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, JoinError> {
    // The semaphores are never closed, so acquiring cannot fail.
    let slot = slots.acquire().await.ok();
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

/// Records the size of the largest monitor in physical pixels; wallpapers are resized to cover it.
pub fn init_screen_size(width: u32, height: u32) {
    if width > 0 && height > 0 {
        let _ = SCREEN_SIZE.set((width, height));
    }
}

/// The recorded screen size, or a common default when there is none.
pub fn screen_size() -> (u32, u32) {
    SCREEN_SIZE.get().copied().unwrap_or(DEFAULT_SCREEN_SIZE)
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

fn locate_audio(audio_path: &Path, edge: u32) -> Option<Located> {
    let source = crate::commands::paths::ensure_readable(
        audio_path,
        crate::commands::paths::AUDIO_EXTENSIONS,
    )
    .ok()?;
    let meta = fs::metadata(&source).ok()?;
    let thumbnail = thumbnail_disk_path(&source, &[edge], meta.len(), meta.modified().ok()?);
    Some(Located { source, thumbnail })
}

fn mark_used(path: &Path) {
    providers::youtube::cache::touch_cache_file_if_stale(path, THUMBNAIL_TOUCH_INTERVAL);
}

fn thumbnail_disk_path(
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

/// Resolves embedded tag art (using `read_cover_art(true)`) or folder cover for an audio track,
/// returning a downscaled cached JPEG thumbnail path fit within `edge` pixels.
pub fn thumbnail_for_audio(audio_path: &Path, edge: u32) -> Option<PathBuf> {
    use lofty::file::TaggedFileExt;

    let located = locate_audio(audio_path, edge)?;
    if let Some(cached) = located.cached_thumbnail() {
        return Some(cached);
    }
    let Located {
        source: resolved,
        thumbnail: disk_path,
    } = located;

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

/// Returns a cached copy of a still wallpaper resized to just cover `screen`, creating it on first
/// use. The WebView keeps a wallpaper decoded, at four bytes for every pixel.
///
/// `None` means "show the original": it is not much larger than the screen, it is animated or a
/// video, it is too large to process, or it cannot be read.
pub fn wallpaper_variant(src: &Path, screen: (u32, u32)) -> Option<PathBuf> {
    let path =
        crate::commands::paths::ensure_readable(src, crate::commands::paths::BACKGROUND_EXTENSIONS)
            .ok()?;
    let meta = fs::metadata(&path).ok()?;
    let mtime = meta.modified().ok()?;
    let jpeg_path = thumbnail_disk_path(&path, &[screen.0, screen.1], meta.len(), mtime)?;
    let png_path = jpeg_path.with_extension("png");
    if let Some(cached) = [&jpeg_path, &png_path].into_iter().find(|p| p.exists()) {
        mark_used(cached);
        return Some(cached.clone());
    }

    let format = ImageFormat::from_path(&path).ok()?;
    let file = BufReader::new(File::open(&path).ok()?);
    let (bytes, extension) = match format {
        ImageFormat::Jpeg => resize_wallpaper(JpegDecoder::new(file).ok()?, screen)?,
        ImageFormat::Png => {
            let decoder = PngDecoder::new(file).ok()?;
            if decoder.is_apng().ok()? {
                return None;
            }
            resize_wallpaper(decoder, screen)?
        }
        ImageFormat::WebP => {
            let decoder = WebPDecoder::new(file).ok()?;
            if decoder.has_animation() {
                return None;
            }
            resize_wallpaper(decoder, screen)?
        }
        _ => return None,
    };

    let target = jpeg_path.with_extension(extension);
    write_thumbnail_atomically(&target, &bytes);
    target.exists().then_some(target)
}

/// The size that still covers `screen` the way CSS `background-size: cover` shows an image.
/// `None` when resizing would remove less than a quarter of the pixels.
fn covering_size(image: (u32, u32), screen: (u32, u32)) -> Option<(u32, u32)> {
    let (width, height) = (f64::from(image.0), f64::from(image.1));
    let scale = (f64::from(screen.0) / width).max(f64::from(screen.1) / height);
    if scale * scale > 0.75 {
        return None;
    }
    Some((
        (width * scale).ceil() as u32,
        (height * scale).ceil() as u32,
    ))
}

/// Decodes, resizes and re-encodes a still image; returns the new bytes and their file extension.
/// Transparent images stay PNG, everything else becomes a high-quality JPEG.
fn resize_wallpaper(
    mut decoder: impl ImageDecoder,
    screen: (u32, u32),
) -> Option<(Vec<u8>, &'static str)> {
    let (width, height) = decoder.dimensions();
    if u64::from(width) * u64::from(height) > MAX_WALLPAPER_SOURCE_PIXELS {
        return None;
    }
    // Re-encoding drops the EXIF data, so the rotation it asks for is applied to the pixels.
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let sideways = matches!(
        orientation,
        Orientation::Rotate90
            | Orientation::Rotate270
            | Orientation::Rotate90FlipH
            | Orientation::Rotate270FlipH
    );
    let shown = if sideways {
        (height, width)
    } else {
        (width, height)
    };
    let (new_width, new_height) = covering_size(shown, screen)?;
    // Resize before rotating, so only the small image has to be rotated.
    let (new_width, new_height) = if sideways {
        (new_height, new_width)
    } else {
        (new_width, new_height)
    };
    // Decoded pixels are always RGB, so a CMYK or grayscale profile would no longer describe them.
    let profile = decoder
        .icc_profile()
        .ok()
        .flatten()
        .filter(|p| p.get(16..20) == Some(b"RGB ".as_slice()));

    let mut image = DynamicImage::from_decoder(decoder).ok()?.resize_exact(
        new_width,
        new_height,
        FilterType::CatmullRom,
    );
    image.apply_orientation(orientation);

    let transparent = image.color().has_alpha() && image.pixels().any(|(_, _, p)| p[3] < u8::MAX);
    let mut bytes = Vec::new();
    if transparent {
        let mut encoder = PngEncoder::new(&mut bytes);
        if let Some(profile) = profile {
            encoder.set_icc_profile(profile).ok()?;
        }
        image.into_rgba8().write_with_encoder(encoder).ok()?;
        return Some((bytes, "png"));
    }
    let mut encoder = JpegEncoder::new_with_quality(&mut bytes, 92);
    if let Some(profile) = profile {
        encoder.set_icc_profile(profile).ok()?;
    }
    image.into_rgb8().write_with_encoder(encoder).ok()?;
    Some((bytes, "jpg"))
}

/// Encodes image bytes as `data:<mime>;base64,…` (MIME type from the extension).
/// Used only by portable theme/profile exports.
pub fn image_data_uri(extension: &str, bytes: &[u8]) -> String {
    let mime = crate::commands::paths::media_mime_for_ext(extension).unwrap_or("image/jpeg");
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{mime};base64,{b64}")
}
