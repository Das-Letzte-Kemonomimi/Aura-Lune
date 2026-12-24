//! Which song of a library a backup means.

use domain::library_dedupe::{DedupeFacts, pick_same_song};

fn song(album: &str, track_no: i64, duration_ms: i64) -> DedupeFacts {
    DedupeFacts {
        title_key: "one".into(),
        primary_artist_key: "ann".into(),
        album_key: album.into(),
        track_no: Some(track_no),
        duration_ms,
        file_stem: "01 one".into(),
        ..DedupeFacts::default()
    }
}

#[test]
fn a_single_song_with_the_same_tags_is_found_in_another_album() {
    let library = song("best of", 7, 181_000);
    assert_eq!(
        pick_same_song(&song("debut", 1, 180_000), &[(5, &library)]),
        Some(5)
    );
}

#[test]
fn another_length_is_another_recording() {
    let live = song("debut", 1, 240_000);
    assert_eq!(
        pick_same_song(&song("debut", 1, 180_000), &[(5, &live)]),
        None
    );
}

#[test]
fn the_album_decides_between_two_recordings() {
    let (debut, best) = (song("debut", 1, 180_000), song("best of", 7, 180_500));
    let library = [(5, &best), (6, &debut)];
    assert_eq!(
        pick_same_song(&song("debut", 1, 180_000), &library),
        Some(6)
    );
}

#[test]
fn two_songs_that_fit_equally_are_left_alone() {
    let (a, b) = (song("live", 3, 180_000), song("best of", 7, 180_500));
    let mut wanted = song("debut", 1, 180_000);
    wanted.file_stem = "other".into();
    assert_eq!(pick_same_song(&wanted, &[(5, &a), (6, &b)]), None);
}

#[test]
fn copies_of_one_recording_count_as_one() {
    let copy = song("debut", 1, 180_000);
    let wanted = song("debut", 1, 180_000);
    assert_eq!(pick_same_song(&wanted, &[(9, &copy), (6, &copy)]), Some(6));
}

#[test]
fn the_audio_decides_before_the_tags() {
    let with_md5 = |md5: &str, title: &str| DedupeFacts {
        audio_md5: Some(md5.into()),
        title_key: title.into(),
        ..song("debut", 1, 180_000)
    };
    let (retagged, remaster) = (with_md5("AA", "uno"), with_md5("bb", "one"));
    let wanted = with_md5("aa", "one");
    assert_eq!(
        pick_same_song(&wanted, &[(5, &remaster), (6, &retagged)]),
        Some(6)
    );
    assert_eq!(pick_same_song(&wanted, &[(5, &remaster)]), None);
}
