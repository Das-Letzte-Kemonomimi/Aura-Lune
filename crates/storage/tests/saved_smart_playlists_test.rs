mod common;

use common::{make_dummy_track, setup_test_db};
use domain::smart_playlist::{
    DateTest, KeyTest, MatchMode, NumberTest, SmartRule, SmartRules, SmartSort, SmartSortField,
    SmartTrack, TextTest,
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

/// Loading only what SQL lets through must not change what the rules pick.
#[tokio::test]
async fn preselecting_in_sql_picks_the_same_tracks_as_the_rules_alone() {
    const NOW: i64 = 1_800_000_000;
    const DAY: i64 = 86_400;
    let db = setup_test_db().await;
    for i in 0..240_i64 {
        let mut track = make_dummy_track(
            &format!("/music/{i}.flac"),
            &format!("Song {}", i % 17),
            &format!("Artist {}", i % 7),
        );
        track.format = ["FLAC", "MP3"][(i % 2) as usize].to_string();
        track.bit_depth = [None, Some(16), Some(24)][(i % 3) as usize];
        track.genre = [None, Some("Rock; Jazz".to_string())][(i % 2) as usize].clone();
        track.initial_key = [None, Some("8A".to_string())][(i / 2 % 2) as usize].clone();
        let id = db.upsert_track(&track).await.unwrap();
        let at = |step: i64| match i % step {
            0 => None,
            1 => Some(0),
            // Also right on the edge of the 30 days.
            n => Some(NOW - 30 * DAY + (n - 3) * 7 * DAY),
        };
        sqlx::query(
            "UPDATE tracks SET play_count = ?1, last_played_at = ?2, rating = ?3, is_favorite = ?4,
                               bpm = ?5, added_at = COALESCE(?6, 0) WHERE id = ?7;",
        )
        .bind((i % 5 != 0).then_some(i % 9))
        .bind(at(8))
        .bind((i % 4 != 0).then_some(i % 6))
        .bind((i % 3 != 0).then_some(i % 2))
        .bind(
            [
                None,
                Some(0.0),
                Some(127.5),
                Some(127.49),
                Some(128.4),
                Some(140.0),
            ][(i % 6) as usize],
        )
        .bind(at(9))
        .bind(id)
        .execute(db.pool())
        .await
        .unwrap();
    }
    let rows = db.list_smart_tracks().await.unwrap();
    let tracks: Vec<SmartTrack<'_>> = rows.iter().map(SmartTrack::from).collect();

    let number = [
        NumberTest::Is(128.0),
        NumberTest::Is(0.0),
        NumberTest::AtLeast(3.5),
        NumberTest::AtMost(4.0),
        NumberTest::AtLeast(-1e20),
        NumberTest::Between(140.0, 2.0),
    ];
    let date = [
        DateTest::WithinDays(30),
        DateTest::NotWithinDays(30),
        DateTest::WithinDays(0),
        DateTest::NotWithinDays(u32::MAX),
    ];
    let mut rules: Vec<SmartRule> = Vec::new();
    for test in number {
        rules.extend([
            SmartRule::PlayCount(test),
            SmartRule::Rating(test),
            SmartRule::Bpm(test),
            SmartRule::BitDepth(test),
        ]);
    }
    for test in date {
        rules.extend([SmartRule::LastPlayed(test), SmartRule::DateAdded(test)]);
    }
    rules.extend([
        SmartRule::Favorite { value: true },
        SmartRule::Favorite { value: false },
        SmartRule::Genre(TextTest::Is("Jazz".to_string())),
        SmartRule::Format(TextTest::IsNot("mp3".to_string())),
        SmartRule::Genre(TextTest::NotContains("rock".to_string())),
        SmartRule::Key(KeyTest::Is("Am".to_string())),
        SmartRule::Key(KeyTest::IsNot("Am".to_string())),
    ]);

    let mut picked_some = 0;
    for match_mode in [MatchMode::All, MatchMode::Any] {
        for (i, first) in rules.iter().enumerate() {
            for second in &rules[i..] {
                // Each pair runs once, in the opposite order for `Any`: the preselection binds its
                // values by position, so a rule has to work both before and after the others.
                let (first, second) = match match_mode {
                    MatchMode::All => (first, second),
                    MatchMode::Any => (second, first),
                };
                let playlist = SmartRules {
                    match_mode,
                    rules: vec![first.clone(), second.clone()],
                    sort: Some(SmartSort {
                        field: SmartSortField::PlayCount,
                        descending: true,
                    }),
                    limit: Some(150),
                };
                let ids = db.smart_playlist_track_ids(&playlist, NOW).await.unwrap();
                assert_eq!(ids, playlist.select(&tracks, NOW), "{playlist:?}");
                picked_some += usize::from(!ids.is_empty());
            }
        }
    }
    assert!(picked_some > 500, "only {picked_some} rule sets matched");

    let shuffled = SmartRules {
        rules: vec![SmartRule::Format(TextTest::Is("flac".to_string()))],
        sort: Some(SmartSort {
            field: SmartSortField::Random,
            descending: false,
        }),
        limit: Some(50),
        ..SmartRules::default()
    };
    let ids = db.smart_playlist_track_ids(&shuffled, NOW).await.unwrap();
    assert_eq!(ids, shuffled.select(&tracks, NOW));
}
