mod common;

use common::{make_dummy_track, setup_test_db};
use storage::LibraryFormatCount;

#[tokio::test]
async fn composition_counts_formats_largest_first() {
    let db = setup_test_db().await;
    for (path, format) in [
        ("/m/1.flac", "flac"),
        ("/m/2.flac", "FLAC"),
        ("/m/3.mp3", "MP3"),
        ("/m/4", ""),
    ] {
        let mut track = make_dummy_track(path, path, "Artist");
        track.format = format.to_string();
        db.upsert_track(&track).await.unwrap();
    }

    let composition = db.library_composition().await.unwrap();

    let count = |format: &str, count| LibraryFormatCount {
        format: format.to_string(),
        count,
    };
    assert_eq!(composition.total_tracks, 4);
    assert_eq!(
        composition.formats,
        [count("FLAC", 2), count("MP3", 1), count("OTHER", 1)]
    );
}

#[tokio::test]
async fn a_file_name_finds_its_track_but_not_a_longer_name() {
    let db = setup_test_db().await;
    for path in [
        "/m/Other/my album.flac",
        "/m/OST/CD1/Album.flac",
        "C:\\Music\\Live\\set_1.flac",
    ] {
        db.upsert_track(&make_dummy_track(path, path, "Artist"))
            .await
            .unwrap();
    }

    let find = async |name: &str| {
        db.find_track_by_file_name(name)
            .await
            .unwrap()
            .map(|track| track.path)
    };
    let album = Some("/m/OST/CD1/Album.flac".to_string());
    assert_eq!(find("album.flac").await, album);
    assert_eq!(find("./CD1/Album.flac").await, album);
    assert_eq!(find("CD1\\Album.flac").await, album);
    assert_eq!(find("/m/OST/CD1/Album.flac").await, album);
    assert_eq!(
        find("Live/set_1.flac").await.as_deref(),
        Some("C:\\Music\\Live\\set_1.flac")
    );
    assert_eq!(find("missing.flac").await, None);
    assert_eq!(find(" ").await, None);
}

#[tokio::test]
async fn mix_candidates_need_a_tempo_or_a_key() {
    let db = setup_test_db().await;
    let mut ids = Vec::new();
    for title in ["Both", "Neither", "Tempo only", "Key only"] {
        let track = make_dummy_track(&format!("/m/{title}.flac"), title, "Artist");
        ids.push(db.upsert_track(&track).await.unwrap());
    }
    db.update_track_key_bpm(ids[0], 128.0, "Am").await.unwrap();
    db.update_track_key_bpm(ids[2], 90.0, "").await.unwrap();
    db.update_track_key_bpm(ids[3], 0.0, "C Maj").await.unwrap();

    let candidates = db.list_mix_candidates().await.unwrap();

    let titles: Vec<&str> = candidates.iter().map(|c| c.title.as_str()).collect();
    assert_eq!(titles, ["Both", "Key only", "Tempo only"]);
    assert_eq!(candidates[0].bpm, Some(128.0));
    assert_eq!(candidates[0].initial_key.as_deref(), Some("Am"));
}

#[tokio::test]
async fn youtube_songs_without_an_album_are_counted() {
    let db = setup_test_db().await;
    let placeholder = db
        .upsert_album("Unknown Album", "Unknown Artist", None, None, None)
        .await
        .unwrap();
    let real = db
        .upsert_album("Real Album", "Artist", None, None, None)
        .await
        .unwrap();
    let video = "https://www.youtube.com/watch?v=m-bvW4pKT68";
    let songs = [
        ("wanted", Some(placeholder), Some(video)),
        ("no album row", None, Some(video)),
        ("real album", Some(real), Some(video)),
        (
            "other site",
            Some(placeholder),
            Some("https://soundcloud.com/a/b"),
        ),
        ("local", Some(placeholder), None),
    ];
    for (title, album_id, address) in songs {
        let path = format!("/music/{title}.flac");
        let mut track = make_dummy_track(&path, title, "Artist");
        track.album_id = album_id;
        db.upsert_track(&track).await.unwrap();
        if address.is_some() {
            db.mark_tracks_source(&[path], "ytdlp", address)
                .await
                .unwrap();
        }
    }

    let found = db.youtube_songs_without_album().await.unwrap();

    let titles: Vec<&str> = found.iter().map(|song| song.title.as_str()).collect();
    assert_eq!(titles, ["no album row", "wanted"]);
    let summary = db.library_summary().await.unwrap();
    assert_eq!(summary.youtube_songs_without_album, 2);
}
