use auralune_desktop::commands::themes::{
    inline_background_ref_for_export, normalize_background_ref_for_storage, store_background_file,
};
use auralune_desktop::media_cache::{init_thumbnail_cache_dir, wallpaper_variant};
use auralune_desktop::media_protocol::{media_origin, serve_background};
use base64::Engine;
use image::ImageEncoder;
use std::path::PathBuf;

#[test]
fn stores_streams_and_inlines_wallpapers_for_portable_export() {
    let dir = std::env::temp_dir().join(format!("auralune_bg_test_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    // Create a source PNG on disk and store it content-addressed.
    let src_png = dir.join("source.png");
    image::RgbImage::from_pixel(4, 4, image::Rgb([12, 34, 56]))
        .save(&src_png)
        .unwrap();
    let original_bytes = std::fs::read(&src_png).unwrap();

    let url1 = store_background_file(&dir, &src_png).expect("store background file");
    assert!(url1.starts_with(&format!("{}/bg/", media_origin())));
    assert!(url1.ends_with(".png"));

    // Storing identical content via data URI deduplicates to the exact same URL.
    let data_uri = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&original_bytes)
    );
    let url2 = normalize_background_ref_for_storage(&dir, Some(data_uri.clone()))
        .expect("normalize")
        .expect("some url");
    assert_eq!(url1, url2);

    // Export inlines the file back into the identical portable data URI.
    let exported = inline_background_ref_for_export(&dir, Some(&url1)).expect("exported uri");
    assert_eq!(exported, data_uri);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn rejects_unsupported_background_mime_or_svg() {
    let dir = std::env::temp_dir().join(format!("auralune_bg_reject_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let bad = normalize_background_ref_for_storage(
        &dir,
        Some("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=".to_string()),
    );
    assert!(bad.is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

/// A fresh folder for one test, plus the shared resized-wallpaper cache set up once.
fn wallpaper_dir(name: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!("auralune_wallpaper_{}", std::process::id()));
    init_thumbnail_cache_dir(root.join("cache"));
    let dir = root.join(name);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn large_wallpaper_is_resized_to_cover_the_screen() {
    let dir = wallpaper_dir("large");
    let source = dir.join("large.png");
    image::RgbImage::from_pixel(400, 300, image::Rgb([200, 40, 90]))
        .save(&source)
        .unwrap();
    let original = std::fs::read(&source).unwrap();

    let resized = wallpaper_variant(&source, (100, 100)).expect("a resized copy");

    // The shorter side matches the screen, so the longer one still covers it.
    assert_eq!(image::image_dimensions(&resized).unwrap(), (134, 100));
    assert_eq!(resized.extension().unwrap(), "jpg");
    assert_eq!(std::fs::read(&source).unwrap(), original);
    assert_eq!(wallpaper_variant(&source, (100, 100)), Some(resized));
}

#[test]
fn resized_wallpaper_keeps_transparency() {
    let dir = wallpaper_dir("transparent");
    let source = dir.join("transparent.png");
    image::RgbaImage::from_pixel(400, 400, image::Rgba([10, 20, 30, 128]))
        .save(&source)
        .unwrap();

    let resized = wallpaper_variant(&source, (100, 100)).expect("a resized copy");

    assert_eq!(resized.extension().unwrap(), "png");
    let pixels = image::open(&resized).unwrap().into_rgba8();
    assert_eq!(pixels.dimensions(), (100, 100));
    assert_eq!(pixels.get_pixel(50, 50)[3], 128);
}

#[test]
fn resized_wallpaper_applies_the_camera_rotation() {
    let dir = wallpaper_dir("rotated");
    let source = dir.join("rotated.jpg");
    // A minimal EXIF block asking for a quarter turn (orientation 6).
    let exif = [
        b'I', b'I', 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
    ];
    let mut bytes = Vec::new();
    let mut encoder = image::codecs::jpeg::JpegEncoder::new(&mut bytes);
    encoder.set_exif_metadata(exif.to_vec()).unwrap();
    image::RgbImage::new(400, 200)
        .write_with_encoder(encoder)
        .unwrap();
    std::fs::write(&source, bytes).unwrap();

    let resized = wallpaper_variant(&source, (50, 100)).expect("a resized copy");

    // Stored 400x200, shown upright as 200x400.
    assert_eq!(image::image_dimensions(&resized).unwrap(), (50, 100));
}

#[test]
fn wallpapers_that_should_not_be_resized_are_served_as_they_are() {
    let dir = wallpaper_dir("untouched");
    let nearly_screen_sized = dir.join("small.png");
    image::RgbImage::new(110, 110)
        .save(&nearly_screen_sized)
        .unwrap();
    // GIFs may be animated, and resizing would keep only the first frame.
    let gif = dir.join("animated.gif");
    image::RgbaImage::new(400, 400).save(&gif).unwrap();
    let video = dir.join("clip.mp4");
    std::fs::write(&video, b"not an image").unwrap();
    let broken = dir.join("broken.jpg");
    std::fs::write(&broken, b"not an image").unwrap();

    for source in [nearly_screen_sized, gif, video, broken] {
        assert_eq!(wallpaper_variant(&source, (100, 100)), None, "{source:?}");
    }
}

#[test]
fn background_requests_get_the_resized_copy_unless_they_ask_for_a_range() {
    let dir = wallpaper_dir("served");
    let source = dir.join("served.png");
    image::RgbImage::new(400, 400).save(&source).unwrap();

    let whole = serve_background(&dir, "served.png", None, None, false, (100, 100));
    assert_eq!(whole.status(), 200);
    assert_eq!(whole.headers()["content-type"], "image/jpeg");
    let shown = image::load_from_memory(whole.body()).unwrap();
    assert_eq!((shown.width(), shown.height()), (100, 100));

    let ranged = serve_background(
        &dir,
        "served.png",
        Some("bytes=0-3"),
        None,
        false,
        (100, 100),
    );
    assert_eq!(ranged.status(), 206);
    assert_eq!(ranged.body(), &std::fs::read(&source).unwrap()[..4]);
}
