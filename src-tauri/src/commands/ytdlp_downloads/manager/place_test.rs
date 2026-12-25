use super::*;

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
