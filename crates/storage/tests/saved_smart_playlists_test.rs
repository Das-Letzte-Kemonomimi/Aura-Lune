mod common;

use common::{make_dummy_track, setup_test_db};
use domain::smart_playlist::{
    NumberTest, SmartRule, SmartRules, SmartSort, SmartSortField, TextTest,
};
use storage::StorageError;

fn four_stars_and_up() -> SmartRules {
    SmartRules {
        rules: vec![SmartRule::Rating(NumberTest::AtLeast(4.0))],
        sort: Some(SmartSort {
            field: SmartSortField::Rating,
            descending: true,
        }),
        ..SmartRules::default()
    }
}

#[tokio::test]
async fn a_saved_smart_playlist_reads_back_and_can_be_changed_and_deleted() {
    let db = setup_test_db().await;
    let id = db
        .save_smart_playlist(None, "  Favorites  ", &four_stars_and_up())
        .await
        .unwrap();

    let saved = db.list_smart_playlists().await.unwrap();
    assert_eq!(saved.len(), 1);
    assert_eq!(saved[0].name, "Favorites");
    assert_eq!(saved[0].rules, four_stars_and_up());

    let changed = SmartRules {
        limit: Some(10),
        ..four_stars_and_up()
    };
    assert_eq!(
        db.save_smart_playlist(Some(id), "Top ten", &changed)
            .await
            .unwrap(),
        id
    );
    let saved = db.list_smart_playlists().await.unwrap();
    assert_eq!(saved.len(), 1);
    assert_eq!(
        (saved[0].name.as_str(), &saved[0].rules),
        ("Top ten", &changed)
    );

    db.delete_smart_playlist(id).await.unwrap();
    assert!(db.list_smart_playlists().await.unwrap().is_empty());
}

#[tokio::test]
async fn bad_saves_are_validation_errors() {
    let db = setup_test_db().await;
    let rules = four_stars_and_up();
    db.save_smart_playlist(None, "Mix", &rules).await.unwrap();

    let invalid = SmartRules {
        rules: vec![SmartRule::Genre(TextTest::Is(String::new()))],
        ..SmartRules::default()
    };
    for result in [
        db.save_smart_playlist(None, "   ", &rules).await,
        db.save_smart_playlist(None, "mix", &rules).await,
        db.save_smart_playlist(Some(999), "Gone", &rules).await,
        db.save_smart_playlist(None, "Empty value", &invalid).await,
    ] {
        assert!(matches!(result, Err(StorageError::Domain(_))), "{result:?}");
    }
    assert_eq!(db.list_smart_playlists().await.unwrap().len(), 1);
}

#[tokio::test]
async fn rules_written_by_a_newer_version_do_not_break_the_list() {
    let db = setup_test_db().await;
    db.save_smart_playlist(None, "Readable", &four_stars_and_up())
        .await
        .unwrap();
    sqlx::query("INSERT INTO smart_playlists (name, rules_json) VALUES ('Future', ?1);")
        .bind(r#"{"rules":[{"field":"mood","op":"is","value":"calm"}]}"#)
        .execute(db.pool())
        .await
        .unwrap();

    let names: Vec<String> = db
        .list_smart_playlists()
        .await
        .unwrap()
        .into_iter()
        .map(|playlist| playlist.name)
        .collect();
    assert_eq!(names, vec!["Readable"]);
}

#[tokio::test]
async fn matching_tracks_come_back_in_playlist_order() {
    let db = setup_test_db().await;
    let mut ids = Vec::new();
    for (title, rating) in [("Three", 3), ("Four", 4), ("Five", 5)] {
        let track = make_dummy_track(&format!("/music/{title}.flac"), title, "Artist");
        let id = db.upsert_track(&track).await.unwrap();
        db.set_track_rating(id, rating).await.unwrap();
        ids.push(id);
    }

    let matched = db
        .smart_playlist_track_ids(&four_stars_and_up(), 1_800_000_000)
        .await
        .unwrap();
    assert_eq!(matched, vec![ids[2], ids[1]]);
}
