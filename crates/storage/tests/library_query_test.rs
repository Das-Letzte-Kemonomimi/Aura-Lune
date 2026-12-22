mod common;

use common::{make_dummy_track, setup_test_db};
use storage::LibraryTrackQuery;

#[tokio::test]
async fn test_query_library_tracks_pagination_search_and_offsets() {
    let db = setup_test_db().await;
    let album_a = db
        .upsert_album("Alpha Album", "Aimer", Some(2020), None, None)
        .await
        .unwrap();
    let album_b = db
        .upsert_album("Beta Album", "ZUTOMAYO", Some(2023), None, None)
        .await
        .unwrap();

    for (path, title, artist, album_id, format, plays, fav) in [
        (
            "/m/1.flac",
            "Brave Shine",
            "Aimer",
            album_a,
            "FLAC",
            5,
            true,
        ),
        (
            "/m/2.flac",
            "Zankyou Sanka",
            "Aimer",
            album_a,
            "FLAC",
            10,
            false,
        ),
        ("/m/3.mp3", "Study Me", "ZUTOMAYO", album_b, "MP3", 2, true),
        (
            "/m/4.opus",
            "Kan Saete",
            "ZUTOMAYO",
            album_b,
            "OPUS",
            0,
            false,
        ),
    ] {
        let mut t = make_dummy_track(path, title, artist);
        t.album_id = Some(album_id);
        t.format = format.to_string();
        t.duration_ms = 180_000;
        let id = db.upsert_track(&t).await.unwrap();
        if fav {
            db.toggle_favorite(id).await.unwrap();
        }
        sqlx::query("UPDATE tracks SET play_count = ?1 WHERE id = ?2;")
            .bind(plays)
            .bind(id)
            .execute(db.pool())
            .await
            .unwrap();
    }

    let summary = db.library_summary().await.unwrap();
    assert_eq!(summary.total_tracks, 4);
    assert_eq!(summary.total_albums, 2);
    assert_eq!(summary.total_duration_ms, 720_000);

    // Pagination + letter offsets by title
    let page1 = db
        .query_library_tracks(&LibraryTrackQuery {
            sort_field: "title".to_string(),
            sort_order: "asc".to_string(),
            page: 1,
            page_size: 2,
            include_letter_offsets: true,
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(page1.total, 4);
    assert_eq!(page1.tracks.len(), 2);
    assert_eq!(page1.tracks[0].title, "Brave Shine");
    assert_eq!(page1.tracks[1].title, "Kan Saete");
    assert_eq!(
        page1.letter_offsets,
        vec![
            ("B".to_string(), 0),
            ("K".to_string(), 1),
            ("S".to_string(), 2),
            ("Z".to_string(), 3),
        ]
    );

    // Field search token
    let token_res = db
        .query_library_tracks(&LibraryTrackQuery {
            search: Some("artist:aimer format:flac".to_string()),
            page: 1,
            page_size: 50,
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(token_res.total, 2);

    // Smart filter: favorites
    let fav_res = db
        .query_library_tracks(&LibraryTrackQuery {
            smart_filter: Some("favorites".to_string()),
            page: 1,
            page_size: 50,
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(fav_res.total, 2);

    // Albums with stats
    let albums = db.list_albums_with_stats().await.unwrap();
    assert_eq!(albums.len(), 2);
    assert_eq!(albums[0].album.title, "Alpha Album");
    assert_eq!(albums[0].track_count, 2);
    assert_eq!(albums[0].duration_ms, 360_000);
    assert_eq!(albums[0].play_count, 15);
    assert_eq!(albums[0].heard_count, 2);

    // Single album track list
    let alb_tracks = db.list_tracks_by_album(album_a).await.unwrap();
    assert_eq!(alb_tracks.len(), 2);

    // Diff-only reconcile_albums returns 0 when already reconciled
    let _ = db.reconcile_albums().await.unwrap();
    let second_pass = db.reconcile_albums().await.unwrap();
    assert_eq!(second_pass, 0);

    // Incremental reconcile_artists_for_tracks preserves untouched tracks
    let mut untouched = make_dummy_track("/m/5.flac", "Extra", "LiSA");
    untouched.album_id = Some(album_a);
    let extra_id = db.upsert_track(&untouched).await.unwrap();
    db.reconcile_artists().await.unwrap();

    let mut new_track = make_dummy_track("/m/6.flac", "New Song", "Kenshi Yonezu");
    new_track.album_id = Some(album_b);
    let new_id = db.upsert_track(&new_track).await.unwrap();
    db.reconcile_artists_for_tracks(&[new_id]).await.unwrap();

    let index = db.artist_index().await.unwrap();
    assert!(index
        .iter()
        .any(|a| a.name == "LiSA" && a.primary_track_ids.contains(&extra_id)));
    assert!(index
        .iter()
        .any(|a| a.name == "Kenshi Yonezu" && a.primary_track_ids.contains(&new_id)));
}
