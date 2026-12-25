use super::*;
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::tag::{ItemKey, Tag, TagType};

const WATCH: &str = "https://music.youtube.com/watch?v=abc";
const ALBUM: &str = "https://music.youtube.com/playlist?list=OLAK5uy_x";

#[test]
fn a_video_id_is_read_from_the_address_and_never_from_part_of_it() {
    assert_eq!(youtube_video_id(WATCH).as_deref(), Some("abc"));
    assert_eq!(
        youtube_video_id("https://youtu.be/abc?t=3").as_deref(),
        Some("abc")
    );
    for other in [
        // Once stored for every song of the list, so it names no particular song.
        "https://music.youtube.com/watch?v=abc&list=PL1",
        "https://music.youtube.com/watch?vv=abc",
        "https://example.com/watch?v=abc",
        ALBUM,
    ] {
        assert_eq!(youtube_video_id(other), None, "{other}");
    }
}

#[test]
fn only_the_same_item_counts_as_our_own() {
    let song = Origin {
        youtube_id: Some("abc"),
        page_url: Some(WATCH),
    };
    assert!(song.matches("https://www.youtube.com/watch?v=abc"));
    assert!(!song.matches("https://www.youtube.com/watch?v=abcd"));
    assert!(!song.matches(ALBUM));
    assert!(!song.matches("https://music.youtube.com/watch?v=abc&list=PL1"));

    let elsewhere = Origin {
        youtube_id: None,
        page_url: Some("https://example.com/a"),
    };
    assert!(elsewhere.matches("https://example.com/a"));
    assert!(!elsewhere.matches("https://example.com/a/b"));
}

/// A second of silence in mono 16-bit WAV, `rate` samples long, tagged with `address`.
fn wav(path: &Path, rate: u32, address: &str) {
    let data = rate * 2;
    let mut bytes = Vec::from(*b"RIFF");
    bytes.extend((36 + data).to_le_bytes());
    bytes.extend(b"WAVEfmt ");
    bytes.extend(16u32.to_le_bytes());
    bytes.extend([1, 0, 1, 0]);
    bytes.extend(rate.to_le_bytes());
    bytes.extend(data.to_le_bytes());
    bytes.extend([2, 0, 16, 0]);
    bytes.extend(b"data");
    bytes.extend(data.to_le_bytes());
    bytes.resize(bytes.len() + data as usize, 0);
    std::fs::write(path, bytes).unwrap();

    let mut file = lofty::read_from_path(path).unwrap();
    let mut tag = Tag::new(TagType::Id3v2);
    tag.insert_text(ItemKey::Comment, address.to_string());
    file.insert_tag(tag);
    file.save_to_path(path, WriteOptions::default()).unwrap();
}

#[tokio::test]
async fn another_quality_of_an_item_is_not_the_same_file() {
    let dir = temp_dir("quality");
    let origin = Origin {
        youtube_id: Some("abc"),
        page_url: Some(WATCH),
    };
    let (old, new) = (dir.join("old.wav"), dir.join("new.wav"));
    wav(&old, 8000, WATCH);
    for (rate, same) in [(8000, true), (8400, true), (16000, false)] {
        wav(&new, rate, WATCH);
        assert_eq!(is_same_item(&old, &new, &origin).await, same, "{rate}");
    }
    std::fs::remove_dir_all(&dir).unwrap();
}

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("auralune-place-{tag}-{}", random_id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn a_move_never_takes_a_name_somebody_has() {
    let dir = temp_dir("taken");
    let (staged, target) = (dir.join("new.opus"), dir.join("Song.opus"));
    std::fs::write(&staged, "new").unwrap();
    std::fs::write(&target, "old").unwrap();

    let refused = move_to_unused(&staged, &target).unwrap_err();

    assert_eq!(refused.kind(), io::ErrorKind::AlreadyExists);
    assert_eq!(std::fs::read_to_string(&target).unwrap(), "old");
    assert_eq!(
        move_to_free_name(&staged, &target).unwrap(),
        dir.join("Song (2).opus")
    );
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_folder_on_another_drive_is_reached_by_copying() {
    let dir = temp_dir("copy");
    let (staged, target) = (dir.join("new.opus"), dir.join("Song.opus"));
    std::fs::write(&staged, "new").unwrap();
    std::fs::write(&target, "").unwrap();

    copy_over(&staged, &target).unwrap();

    assert_eq!(std::fs::read_to_string(&target).unwrap(), "new");
    assert!(!staged.exists());
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
    std::fs::remove_dir_all(&dir).unwrap();
}
