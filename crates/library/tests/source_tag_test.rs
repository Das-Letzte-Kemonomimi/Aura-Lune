//! What a download is recognised by has to survive the way yt-dlp tags and the way users edit.

use library::read_source_tag;
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::tag::{ItemKey, ItemValue, TagItem, TagType};
use std::path::PathBuf;

const ADDRESS: &str = "https://music.youtube.com/watch?v=vid1";

#[test]
fn the_address_is_found_and_tag_edits_leave_the_bitrate_alone() {
    let dir = std::env::temp_dir().join(format!("auralune_source_tag_{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    for ext in ["opus", "flac", "m4a", "mp3"] {
        // The short Opus tone is mostly page headers: a cover would move its bitrate as no
        // song's would.
        let name = if ext == "opus" {
            "test_sine_440hz.opus".to_string()
        } else {
            format!("tagged/tone.{ext}")
        };
        let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/fixtures")
            .join(name);
        let path = dir.join(format!("song.{ext}"));
        std::fs::copy(fixture, &path).unwrap();
        let mut file = lofty::read_from_path(&path).unwrap();
        let tag = file.primary_tag_mut().unwrap();
        tag.remove_key(ItemKey::Comment);
        tag.remove_key(ItemKey::Description);
        let text = |text: &str| ItemValue::Text(text.to_string());
        // As yt-dlp writes them: Vorbis comments hold both under one name, the video's text first.
        tag.push(TagItem::new(
            ItemKey::Description,
            text("Provided by Label"),
        ));
        let key = match tag.tag_type() {
            TagType::VorbisComments => ItemKey::Description,
            _ => ItemKey::Comment,
        };
        tag.push(TagItem::new(key, text(ADDRESS)));
        file.save_to_path(&path, WriteOptions::default()).unwrap();

        let before = read_source_tag(&path).unwrap();
        assert!(before.addresses.iter().any(|a| a == ADDRESS), "{ext}");
        // Everywhere but in ID3 the video's text is there too, ahead of the address.
        let with_text = before.addresses.iter().any(|a| a == "Provided by Label");
        assert_eq!(with_text, ext != "mp3", "{ext}: {:?}", before.addresses);

        let mut file = lofty::read_from_path(&path).unwrap();
        let tag = file.primary_tag_mut().unwrap();
        tag.insert_text(ItemKey::TrackTitle, "A new title".to_string());
        let cover = Picture::unchecked(vec![0xff; 20_000])
            .pic_type(PictureType::CoverFront)
            .mime_type(MimeType::Jpeg)
            .build();
        tag.push_picture(cover);
        file.save_to_path(&path, WriteOptions::default()).unwrap();

        let after = read_source_tag(&path).unwrap();
        assert!(after.addresses.iter().any(|a| a == ADDRESS), "{ext}");
        assert!(
            after.bitrate.abs_diff(before.bitrate) <= before.bitrate / 10,
            "{ext}: {} became {}",
            before.bitrate,
            after.bitrate
        );
        assert_eq!(after.duration, before.duration, "{ext}");
    }
    std::fs::remove_dir_all(&dir).unwrap();
}
