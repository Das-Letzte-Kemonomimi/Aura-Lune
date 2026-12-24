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
