//! Wallpapers, scaled down to the screen.

use super::*;

/// Screen size assumed when the monitors cannot be measured.
const DEFAULT_SCREEN_SIZE: (u32, u32) = (2560, 1440);

/// Wallpapers with more pixels than this are shown as they are: decoding them costs too much.
const MAX_WALLPAPER_SOURCE_PIXELS: u64 = 64_000_000;

static SCREEN_SIZE: std::sync::OnceLock<(u32, u32)> = std::sync::OnceLock::new();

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
