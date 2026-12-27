use super::*;

fn info(json: serde_json::Value) -> YtDlpItemInfo {
    serde_json::from_value(json).unwrap()
}

const ADDRESS: &str = "https://www.youtube.com/watch?v=4D7u5KF7SP8";

#[test]
fn an_album_song_gets_every_artist_its_number_and_its_release_date() {
    let song = info(serde_json::json!({
        "title": "Get Lucky (feat. Pharrell Williams and Nile Rodgers)",
        "track": "Get Lucky (feat. Pharrell Williams and Nile Rodgers)",
        "artists": ["Daft Punk", "Pharrell Williams", "Nile Rodgers"],
        "artist": "Daft Punk, Pharrell Williams, Nile Rodgers",
        "album": "Random Access Memories",
        "release_year": 2013, "release_date": "20130520",
        "playlist_index": 8, "playlist_count": 13,
        "playlist_id": "OLAK5uy_kNhM2yaBTOVwrcZJepB1C9P3-n5_Sfy5c",
        "playlist_title": "Album - Random Access Memories",
        "uploader": "Daft Punk",
    }));

    let tags = download_tags(&song, true, ADDRESS);

    assert_eq!(
        tags.title.as_deref(),
        Some("Get Lucky (feat. Pharrell Williams and Nile Rodgers)")
    );
    assert_eq!(
        tags.artists,
        ["Daft Punk", "Pharrell Williams", "Nile Rodgers"]
    );
    assert_eq!(tags.album.as_deref(), Some("Random Access Memories"));
    // Not known, and the library works it out from the whole album.
    assert_eq!(tags.album_artist, None);
    assert_eq!((tags.track_no, tags.track_total), (Some(8), Some(13)));
    assert_eq!(tags.released.as_deref(), Some("2013-05-20"));
    assert_eq!(tags.address.as_deref(), Some(ADDRESS));
    assert!(tags.drop_upload_details);
}

#[test]
fn a_place_in_a_playlist_is_no_track_number_and_a_label_no_artist() {
    let video = info(serde_json::json!({
        "title": "Starship - Nothing's Gonna Stop Us Now (Official Music Video) [HD]",
        "track": null, "artists": null, "artist": null, "album": null, "release_year": null,
        "playlist_index": 3, "playlist_count": 200,
        "playlist_id": "PLmXxqSJJq-yXrCPGIT2gn8b34JjOrl4Xf",
        "playlist_title": "80s Music Hits", "uploader": "RHINO", "channel": "RHINO",
    }));

    let tags = download_tags(&video, true, ADDRESS);

    assert_eq!(tags.title.as_deref(), Some("Nothing's Gonna Stop Us Now"));
    assert_eq!(tags.artists, ["Starship"]);
    assert_eq!((tags.track_no, tags.track_total), (None, None));
    assert_eq!((tags.album, tags.released), (None, None));
}

#[test]
fn a_video_on_an_album_joins_that_album() {
    let video = info(serde_json::json!({
        "title": "Intro - Part One", "uploader": "Some Band - Topic", "playlist_index": 1,
        "playlist_id": "OLAK5uy_x", "playlist_title": "Album - First",
    }));
    let tags = download_tags(&video, true, ADDRESS);
    assert_eq!(tags.artists, ["Some Band"]);
    assert_eq!(tags.title.as_deref(), Some("Intro - Part One"));
    assert_eq!(tags.album.as_deref(), Some("First"));
    assert_eq!(tags.track_no, Some(1));
}

#[test]
fn other_sites_keep_their_own_details() {
    let song = info(serde_json::json!({
        "title": "A - B", "uploader": "Someone", "track_number": 4,
        "playlist_index": 2, "playlist_id": "OLAK5uy_x",
    }));
    let tags = download_tags(&song, false, "https://example.com/a");
    assert_eq!(tags.title.as_deref(), Some("A - B"));
    assert!(tags.artists.is_empty());
    assert_eq!(tags.track_no, Some(4));
    assert!(!tags.drop_upload_details);
}

#[test]
fn a_value_of_the_wrong_kind_does_not_cost_the_others() {
    let song = info(serde_json::json!({
        "title": "Song", "artists": "one string", "release_year": "2001", "playlist_index": -1,
        "release_date": "2001", "artist": "Band", "thumbnails": [{"id": "no address"}],
    }));
    let tags = download_tags(&song, true, ADDRESS);
    assert_eq!(tags.title.as_deref(), Some("Song"));
    assert_eq!(tags.artists, ["Band"]);
    assert_eq!(tags.released, None);
}
