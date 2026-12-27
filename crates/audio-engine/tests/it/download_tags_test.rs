use audio_engine::{DownloadTags, read_track_metadata, write_download_tags};
use lofty::file::TaggedFileExt;
use lofty::picture::PictureType;
use lofty::tag::{Accessor, ItemKey};
use std::path::{Path, PathBuf};

const ADDRESS: &str = "https://www.youtube.com/watch?v=4D7u5KF7SP8";

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures")
}

#[test]
fn every_format_keeps_the_tags_and_one_front_cover() {
    let dir = std::env::temp_dir().join(format!("auralune-download-tags-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let cover = std::fs::read(fixtures().join("tagged/cover.png")).unwrap();
    for source in [
        "tagged/tone.opus",
        "tagged/tone.flac",
        "tagged/tone.m4a",
        "tagged/tone.mp3",
        "test_sine_440hz.wav",
        "test_sine_440hz.opus",
    ] {
        let from = fixtures().join(source);
        let song = dir.join(from.file_name().unwrap());
        std::fs::copy(&from, &song).unwrap();
        let tags = DownloadTags {
            title: Some("Zażółć".into()),
            artists: vec!["Daft Punk".into(), "Tyler, The Creator".into()],
            album: Some("Random Access Memories".into()),
            track_no: Some(8),
            track_total: Some(13),
            released: Some("2013-05-20".into()),
            address: Some(ADDRESS.into()),
            drop_upload_details: true,
            cover: Some(cover.clone()),
            ..DownloadTags::default()
        };
        // Twice: a second cover must not join the first.
        write_download_tags(&song, &tags).unwrap();
        write_download_tags(&song, &tags).unwrap();

        let file = lofty::read_from_path(&song).unwrap();
        let tag = file.primary_tag().unwrap();
        assert_eq!(tag.title().as_deref(), Some("Zażółć"), "{source}");
        let artists: Vec<&str> = tag.get_strings(ItemKey::TrackArtist).collect();
        assert_eq!(artists, ["Daft Punk", "Tyler, The Creator"], "{source}");
        assert_eq!(
            (tag.track(), tag.track_total()),
            (Some(8), Some(13)),
            "{source}"
        );
        assert_eq!(tag.get_string(ItemKey::Genre), None, "{source}");
        assert_eq!(tag.comment().as_deref(), Some(ADDRESS), "{source}");
        assert_eq!(tag.pictures().len(), 1, "{source}");
        // MP4 does not say what a picture shows.
        if !source.ends_with("m4a") {
            let kind = tag.pictures()[0].pic_type();
            assert_eq!(kind, PictureType::CoverFront, "{source}");
        }
        assert_eq!(tag.pictures()[0].data(), cover, "{source}");
        let shown = read_track_metadata(song.to_str().unwrap()).unwrap();
        assert_eq!(shown.year, Some(2013), "{source}");
        assert_eq!(
            shown.album.as_deref(),
            Some("Random Access Memories"),
            "{source}"
        );

        // Nothing known, nothing changed.
        write_download_tags(&song, &DownloadTags::default()).unwrap();
        let after = lofty::read_from_path(&song).unwrap();
        assert_eq!(
            after.primary_tag().unwrap().title().as_deref(),
            Some("Zażółć")
        );
        assert_eq!(after.primary_tag().unwrap().pictures().len(), 1, "{source}");
    }
    std::fs::remove_dir_all(&dir).unwrap();
}
