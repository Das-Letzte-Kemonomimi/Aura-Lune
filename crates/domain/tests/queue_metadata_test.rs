//! Details that arrive after a song was queued (a stream's real title, its length): they fill in
//! what the queue did not know, and never replace what the user's library said.

use domain::queue::{PlaybackQueue, QueueItem};

const STREAM: &str = "https://music.example/watch?v=abc";

fn item(id: &str, uri: &str) -> QueueItem {
    QueueItem {
        id: id.to_string(),
        track_id: None,
        uri: uri.to_string(),
        title: String::new(),
        artist: String::new(),
        album: None,
        duration_ms: 0,
    }
}

fn queue(items: Vec<QueueItem>) -> PlaybackQueue {
    let mut q = PlaybackQueue::new();
    q.set_items(items, Some(0));
    q
}

#[test]
fn missing_details_are_filled_in_and_the_ui_is_told() {
    let mut q = queue(vec![item("a", STREAM), item("b", "file:///m/b.flac")]);
    let revision = q.items_revision;

    let changed = q.update_item_metadata_by_uri(
        STREAM,
        Some("  Drizzle  "),
        Some(" Aiko "),
        Some(" Rain "),
        Some(215_000),
    );

    assert!(changed);
    assert_ne!(q.items_revision, revision);
    let a = &q.items[0];
    assert_eq!(
        (
            a.title.as_str(),
            a.artist.as_str(),
            a.album.as_deref(),
            a.duration_ms
        ),
        ("Drizzle", "Aiko", Some("Rain"), 215_000)
    );
    // The other song is untouched.
    assert_eq!(q.items[1], item("b", "file:///m/b.flac"));
}

#[test]
fn a_better_title_replaces_the_old_one_but_known_artist_album_and_length_stay() {
    let mut known = item("a", STREAM);
    known.title = "abc (video id)".into();
    known.artist = "Aiko".into();
    known.album = Some("Rain".into());
    known.duration_ms = 200_000;
    let mut q = queue(vec![known]);

    let changed = q.update_item_metadata_by_uri(
        STREAM,
        Some("Drizzle"),
        Some("Someone Else"),
        Some("Another Album"),
        Some(999_000),
    );

    assert!(changed);
    let a = &q.items[0];
    assert_eq!(a.title, "Drizzle");
    assert_eq!(a.artist, "Aiko");
    assert_eq!(a.album.as_deref(), Some("Rain"));
    assert_eq!(a.duration_ms, 200_000);
}

#[test]
fn the_name_of_the_service_is_not_an_artist() {
    for placeholder in [
        "YouTube Music",
        "Navidrome",
        "Jellyfin",
        "Unknown Artist",
        "   ",
    ] {
        let mut waiting = item("a", STREAM);
        waiting.artist = placeholder.into();
        let mut q = queue(vec![waiting]);

        assert!(
            q.update_item_metadata_by_uri(STREAM, None, Some("Aiko"), None, None),
            "{placeholder:?}"
        );
        assert_eq!(q.items[0].artist, "Aiko", "{placeholder:?}");
    }
}

#[test]
fn a_blank_album_is_filled_in() {
    let mut blank = item("a", STREAM);
    blank.album = Some("  ".into());
    let mut q = queue(vec![blank]);

    assert!(q.update_item_metadata_by_uri(STREAM, None, None, Some("Rain"), None));

    assert_eq!(q.items[0].album.as_deref(), Some("Rain"));
}

#[test]
fn empty_details_and_a_zero_length_change_nothing() {
    let mut known = item("a", STREAM);
    known.title = "Drizzle".into();
    let mut q = queue(vec![known.clone()]);
    let revision = q.items_revision;

    let changed = q.update_item_metadata_by_uri(STREAM, Some("  "), Some(""), Some(" "), Some(0));

    assert!(!changed);
    assert_eq!(q.items_revision, revision);
    assert_eq!(q.items[0], known);
    assert!(!q.update_item_metadata_by_uri(STREAM, None, None, None, None));
}

#[test]
fn the_same_details_again_are_no_change() {
    let mut q = queue(vec![item("a", STREAM)]);
    assert!(q.update_item_metadata_by_uri(
        STREAM,
        Some("Drizzle"),
        Some("Aiko"),
        Some("Rain"),
        Some(1000)
    ));
    let revision = q.items_revision;

    let changed = q.update_item_metadata_by_uri(
        STREAM,
        Some("Drizzle"),
        Some("Aiko"),
        Some("Rain"),
        Some(1000),
    );

    assert!(!changed);
    assert_eq!(q.items_revision, revision);
}

#[test]
fn an_address_that_is_not_in_the_queue_changes_nothing() {
    let mut q = queue(vec![item("a", STREAM)]);
    let before = q.clone();

    assert!(!q.update_item_metadata_by_uri(
        "https://music.example/watch?v=other",
        Some("Drizzle"),
        Some("Aiko"),
        None,
        Some(1000)
    ));

    assert_eq!(q, before);
}

#[test]
fn every_entry_of_the_same_stream_is_filled_in() {
    let mut q = queue(vec![
        item("a", STREAM),
        item("b", "file:///m/b.flac"),
        item("c", STREAM),
    ]);

    assert!(q.update_item_metadata_by_uri(STREAM, Some("Drizzle"), None, None, Some(1000)));

    assert_eq!(q.items[0].title, "Drizzle");
    assert_eq!(q.items[2].title, "Drizzle");
    assert_eq!(q.items[2].duration_ms, 1000);
    assert_eq!(q.items[1].title, "");
}

#[test]
fn a_playing_song_that_left_the_queue_is_filled_in_too() {
    let mut q = queue(vec![item("a", STREAM), item("b", "file:///m/b.flac")]);
    // Removed while it plays: it lives on outside the list.
    q.remove_item("a");
    assert!(q.items.iter().all(|i| i.uri != STREAM));

    let changed = q.update_item_metadata_by_uri(STREAM, Some("Drizzle"), Some("Aiko"), None, None);

    assert!(changed);
    let playing = q.current_item().expect("still playing");
    assert_eq!(
        (
            playing.id.as_str(),
            playing.title.as_str(),
            playing.artist.as_str()
        ),
        ("a", "Drizzle", "Aiko")
    );
}
