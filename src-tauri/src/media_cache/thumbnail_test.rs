use super::*;

const EDGE: u32 = 48;

fn is_ready(audio: &Path) -> bool {
    CoverSource::Audio(audio.to_path_buf())
        .locate(EDGE)
        .and_then(|located| located.cached_thumbnail())
        .is_some()
}

#[test]
fn a_folder_cover_is_found_again_without_reading_the_song() {
    let root = std::env::temp_dir().join(format!("auralune_thumb_{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let album = root.join("Album");
    fs::create_dir_all(&album).unwrap();
    init_thumbnail_cache_dir(root.join("cache"));
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures");
    let song = album.join("song.wav");
    fs::copy(fixtures.join("test_sine_440hz.wav"), &song).unwrap();
    let cover = album.join("cover.png");
    image::RgbImage::from_pixel(64, 64, image::Rgb([12, 34, 56]))
        .save(&cover)
        .unwrap();

    assert!(!is_ready(&song));
    let thumbnail = thumbnail_for_audio(&song, EDGE).unwrap();
    assert!(is_ready(&song));
    assert_eq!(thumbnail_for_audio(&song, EDGE), Some(thumbnail));

    fs::remove_file(&cover).unwrap();
    assert!(!is_ready(&song));
    assert_eq!(thumbnail_for_audio(&song, EDGE), None);

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn a_song_shows_its_front_cover_not_the_first_picture() {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::picture::{MimeType, Picture, PictureType};

    let root = std::env::temp_dir().join(format!("auralune_front_thumb_{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    init_thumbnail_cache_dir(root.join("cache"));
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures");
    let song = root.join("song.opus");
    fs::copy(fixtures.join("test_sine_440hz.opus"), &song).unwrap();

    let mut file = lofty::probe::Probe::open(&song).unwrap().read().unwrap();
    let tag = file.primary_tag_mut().unwrap();
    for (kind, color) in [
        (PictureType::CoverBack, [250, 0, 0]),
        (PictureType::CoverFront, [0, 0, 250]),
    ] {
        let mut png = std::io::Cursor::new(Vec::new());
        image::RgbImage::from_pixel(64, 64, image::Rgb(color))
            .write_to(&mut png, ImageFormat::Png)
            .unwrap();
        tag.push_picture(
            Picture::unchecked(png.into_inner())
                .pic_type(kind)
                .mime_type(MimeType::Png)
                .build(),
        );
    }
    file.save_to_path(&song, WriteOptions::default()).unwrap();

    let thumbnail = thumbnail_for_audio(&song, EDGE).unwrap();
    let pixel = *image::open(thumbnail).unwrap().to_rgb8().get_pixel(10, 10);
    assert!(pixel[2] > 200 && pixel[0] < 50, "{pixel:?}");

    let _ = fs::remove_dir_all(&root);
}
