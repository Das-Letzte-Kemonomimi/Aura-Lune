use super::*;

fn song(title: &str) -> MediaTrackInfo {
    MediaTrackInfo {
        title: title.to_string(),
        ..Default::default()
    }
}

#[test]
fn a_song_keeps_its_id_until_another_one_is_shown() {
    let mut shown = ShownTrack::default();
    let first = shown.show(song("First")).trackid();
    let with_cover = MediaTrackInfo {
        art_url: Some("file:///cover.jpg".to_string()),
        ..song("First")
    };

    assert!(first.is_some());
    assert_eq!(shown.show(with_cover).trackid(), first);
    assert_ne!(shown.show(song("Second")).trackid(), first);
}
