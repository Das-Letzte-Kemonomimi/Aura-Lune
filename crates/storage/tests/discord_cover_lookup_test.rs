mod common;

use common::setup_test_db;

const DAY: i64 = 86_400;

#[tokio::test]
async fn a_found_cover_only_fills_an_empty_album() {
    let db = setup_test_db().await;
    let album = db
        .upsert_album("Single", "NieR", None, None, None)
        .await
        .unwrap();

    assert!(
        db.fill_album_remote_cover_url(album, "https://example.com/found.jpg")
            .await
            .unwrap()
    );
    assert!(
        !db.fill_album_remote_cover_url(album, "https://example.com/late.jpg")
            .await
            .unwrap()
    );

    let saved = db.get_album_by_id(album).await.unwrap().unwrap();
    assert_eq!(
        saved.remote_cover_url.as_deref(),
        Some("https://example.com/found.jpg")
    );
}

#[tokio::test]
async fn a_saved_lookup_is_returned_until_it_expires() {
    let db = setup_test_db().await;

    db.save_discord_cover_lookup("a---b", None, Some("https://example.com/c.jpg"), DAY)
        .await
        .unwrap();
    db.save_discord_cover_lookup("a---miss", None, None, DAY)
        .await
        .unwrap();
    db.save_discord_cover_lookup("a---old", None, None, -1)
        .await
        .unwrap();

    let found = db.discord_cover_lookup("a---b").await.unwrap();
    assert_eq!(found, Some(Some("https://example.com/c.jpg".to_string())));
    assert_eq!(
        db.discord_cover_lookup("a---miss").await.unwrap(),
        Some(None)
    );
    assert_eq!(db.discord_cover_lookup("a---old").await.unwrap(), None);
    assert_eq!(db.discord_cover_lookup("a---never").await.unwrap(), None);
}

#[tokio::test]
async fn a_new_lookup_replaces_the_saved_one() {
    let db = setup_test_db().await;
    db.save_discord_cover_lookup("a---b", None, None, DAY)
        .await
        .unwrap();

    db.save_discord_cover_lookup("a---b", None, Some("https://example.com/c.jpg"), DAY)
        .await
        .unwrap();

    let found = db.discord_cover_lookup("a---b").await.unwrap();
    assert_eq!(found, Some(Some("https://example.com/c.jpg".to_string())));
}

#[tokio::test]
async fn an_albums_lookups_are_deleted_under_every_key() {
    let db = setup_test_db().await;
    let album = db
        .upsert_album("Single", "NieR", None, None, None)
        .await
        .unwrap();
    let other = db
        .upsert_album("Other", "NieR", None, None, None)
        .await
        .unwrap();
    for (key, id) in [("nier---single", album), ("amazarashi---single", album)] {
        db.save_discord_cover_lookup(key, Some(id), None, DAY)
            .await
            .unwrap();
    }
    db.save_discord_cover_lookup("nier---other", Some(other), None, DAY)
        .await
        .unwrap();

    db.delete_discord_cover_lookups(album).await.unwrap();

    assert_eq!(
        db.discord_cover_lookup("nier---single").await.unwrap(),
        None
    );
    assert_eq!(
        db.discord_cover_lookup("amazarashi---single")
            .await
            .unwrap(),
        None
    );
    assert_eq!(
        db.discord_cover_lookup("nier---other").await.unwrap(),
        Some(None)
    );
}
