//! Backing parts up and restoring them, here and in another library.

mod common;

use common::{make_dummy_track, setup_test_db};
use domain::smart_playlist::SmartRules;
use std::collections::BTreeSet;
use storage::{BackupContents, BackupPart, Database, PlayEventUpsert, RestoreMode, SettingClass};

async fn add(db: &Database, path: &str, title: &str, artist: &str) -> i64 {
    db.upsert_track(&make_dummy_track(path, title, artist))
        .await
        .unwrap()
}

fn play(key: &str, track_id: i64, started_at: i64) -> PlayEventUpsert {
    PlayEventUpsert {
        play_key: key.to_string(),
        track_id,
        started_at,
        listened_ms: 60_000,
        track_duration_ms: 180_000,
        counted: true,
        ..PlayEventUpsert::default()
    }
}

/// A library with something in every part.
async fn full_library() -> Database {
    let db = setup_test_db().await;
    let one = add(&db, "/music/one.flac", "One", "Ann").await;
    let two = add(&db, "/music/two.flac", "Two", "Ben").await;
    db.toggle_favorite(one).await.unwrap();
    db.set_track_rating(two, 4).await.unwrap();
    db.save_bookmark(one, 42_000).await.unwrap();
    db.add_track_bookmark(two, "Solo", 90_000).await.unwrap();
    db.merge_artists("Benn", "Ben").await.unwrap();
    db.upsert_play_event(&play("a", one, 1_000)).await.unwrap();
    db.upsert_play_event(&play("b", two, 2_000)).await.unwrap();
    let list = db
        .create_playlist_with_details("Mix", "Mine", true)
        .await
        .unwrap();
    for id in [two, one] {
        db.add_track_to_playlist(list, id).await.unwrap();
    }
    db.save_smart_playlist(None, "Smart", &SmartRules::default())
        .await
        .unwrap();
    db.save_dsp_preset("Slow", "rubberband", 0.0, 0.8, 1.0)
        .await
        .unwrap();
    db.set_app_setting("app_language", "pl").await.unwrap();
    db.set_app_setting("bass_boost", "3").await.unwrap();
    db.set_app_setting("listenbrainz_token", "secret")
        .await
        .unwrap();
    db.set_app_setting("active_theme_id", "sakura-blossom")
        .await
        .unwrap();
    db
}

async fn backup_of(db: &Database, parts: &[BackupPart]) -> BackupContents {
    let parts: BTreeSet<_> = parts.iter().copied().collect();
    db.read_backup(&parts).await.unwrap()
}

/// What the backup says, without the order songs happen to be numbered in.
fn songs(contents: &BackupContents, playlist: &str) -> Vec<String> {
    let part = contents.playlists.as_ref().unwrap();
    let list = part.playlists.iter().find(|p| p.name == playlist).unwrap();
    list.tracks
        .iter()
        .map(|&i| contents.tracks[i].title.clone())
        .collect()
}

#[tokio::test]
async fn every_part_survives_a_move_to_a_library_with_other_folders() {
    let backup = backup_of(&full_library().await, &BackupPart::ALL).await;
    assert_eq!(backup.parts(), BackupPart::ALL);

    let other = setup_test_db().await;
    // Other ids and other paths, one of them from Windows.
    add(&other, "/x/zero.flac", "Zero", "Zed").await;
    let two = add(&other, "D:\\Songs\\two.flac", "Two", "Ben").await;
    let one = add(&other, "/x/one.flac", "One", "Ann").await;
    let summary = other
        .restore_backup(&backup, RestoreMode::Add)
        .await
        .unwrap();
    assert_eq!((summary.songs_matched, summary.songs_waiting), (2, 0));
    assert_eq!(summary.skipped, 0);

    let first = other.get_track_by_id(one).await.unwrap().unwrap();
    assert_eq!(first.is_favorite, Some(true));
    assert_eq!(first.play_count, Some(1));
    assert_eq!(other.get_bookmark(one).await.unwrap(), Some(42_000));
    let second = other.get_track_by_id(two).await.unwrap().unwrap();
    assert_eq!(second.rating, Some(4));
    assert_eq!(
        other.get_track_bookmarks(two).await.unwrap()[0].name,
        "Solo"
    );
    assert_eq!(other.list_merged_artists().await.unwrap().len(), 1);
    assert_eq!(other.list_dsp_presets().await.unwrap()[0].name, "Slow");

    let again = backup_of(&other, &BackupPart::ALL).await;
    assert_eq!(songs(&again, "Mix"), ["Two", "One"]);
    assert_eq!(again.settings, backup.settings);
    assert_eq!(again.sound, backup.sound);
    assert_eq!(again.themes, backup.themes);
}

#[tokio::test]
async fn sign_ins_and_unknown_settings_stay_out() {
    let db = full_library().await;
    db.set_app_setting("brand_new_token", "secret")
        .await
        .unwrap();
    let backup = backup_of(&db, &BackupPart::ALL).await;
    let settings = backup.settings.clone().unwrap();
    assert_eq!(settings.keys().collect::<Vec<_>>(), ["app_language"]);
    assert_eq!(
        storage::setting_class("listenbrainz_token"),
        Some(SettingClass::Secret)
    );

    // Nor does a prepared file get such a setting in.
    let mut forged = backup;
    let forged_settings = forged.settings.as_mut().unwrap();
    forged_settings.insert("listenbrainz_token".into(), "theirs".into());
    let other = setup_test_db().await;
    let summary = other
        .restore_backup(&forged, RestoreMode::Add)
        .await
        .unwrap();
    assert_eq!(summary.skipped, 1);
    assert_eq!(
        other.get_app_setting("listenbrainz_token").await.unwrap(),
        None
    );
}

#[tokio::test]
async fn restoring_twice_changes_nothing() {
    let db = full_library().await;
    let backup = backup_of(&db, &BackupPart::ALL).await;
    db.restore_backup(&backup, RestoreMode::Add).await.unwrap();
    assert_eq!(backup_of(&db, &BackupPart::ALL).await, backup);
    db.restore_backup(&backup, RestoreMode::Replace)
        .await
        .unwrap();
    let replaced = backup_of(&db, &BackupPart::ALL).await;
    assert_eq!(replaced.plays, backup.plays);
    assert_eq!(replaced.favourites, backup.favourites);
    assert_eq!(songs(&replaced, "Mix"), ["Two", "One"]);
}

#[tokio::test]
async fn adding_keeps_what_is_here_and_replacing_does_not() {
    let backup = backup_of(
        &full_library().await,
        &[BackupPart::Playlists, BackupPart::Favourites],
    )
    .await;
    for (mode, expected) in [
        (RestoreMode::Add, vec!["Three", "One", "Two"]),
        (RestoreMode::Replace, vec!["Two", "One"]),
    ] {
        let db = setup_test_db().await;
        let one = add(&db, "/music/one.flac", "One", "Ann").await;
        let two = add(&db, "/music/two.flac", "Two", "Ben").await;
        let three = add(&db, "/music/three.flac", "Three", "Cat").await;
        db.toggle_favorite(three).await.unwrap();
        db.set_track_rating(two, 1).await.unwrap();
        db.upsert_play_event(&play("mine", three, 5_000))
            .await
            .unwrap();
        let list = db.create_playlist("Mix").await.unwrap();
        for id in [three, one] {
            db.add_track_to_playlist(list, id).await.unwrap();
        }

        db.restore_backup(&backup, mode).await.unwrap();

        let now = backup_of(&db, &BackupPart::ALL).await;
        assert_eq!(songs(&now, "Mix"), expected);
        let adding = mode == RestoreMode::Add;
        let kept = db.get_track_by_id(three).await.unwrap().unwrap();
        assert_eq!(kept.is_favorite, Some(adding));
        let rated = db.get_track_by_id(two).await.unwrap().unwrap();
        assert_eq!(rated.rating, Some(if adding { 1 } else { 4 }));
        // Plays were not in the backup, so neither mode touches them.
        assert_eq!(kept.play_count, Some(1));
    }
}

#[tokio::test]
async fn songs_that_are_not_here_yet_get_their_data_after_a_scan() {
    let backup = backup_of(
        &full_library().await,
        &[
            BackupPart::Playlists,
            BackupPart::Favourites,
            BackupPart::Plays,
        ],
    )
    .await;
    let db = setup_test_db().await;
    // Twice, as a listener who sees nothing happen would.
    for _ in 0..2 {
        let summary = db.restore_backup(&backup, RestoreMode::Add).await.unwrap();
        assert_eq!(summary.songs_waiting, 2);
    }
    assert_eq!(db.count_pending_restores().await.unwrap(), 2);
    assert_eq!(db.resolve_pending_restores().await.unwrap(), 0);

    // The second song of the playlist arrives first.
    add(&db, "/new/one.flac", "One", "Ann").await;
    assert_eq!(db.resolve_pending_restores().await.unwrap(), 1);
    add(&db, "/new/two.flac", "Two", "Ben").await;
    assert_eq!(db.resolve_pending_restores().await.unwrap(), 1);
    assert_eq!(db.count_pending_restores().await.unwrap(), 0);

    let now = backup_of(&db, &BackupPart::ALL).await;
    assert_eq!(songs(&now, "Mix"), ["Two", "One"]);
    let plays = now.plays.unwrap();
    assert_eq!(plays.tracks.len(), 2);
    assert!(plays.tracks.iter().all(|t| t.data.events.len() == 1));
}

#[tokio::test]
async fn old_plays_of_two_computers_do_not_hide_each_other() {
    let here = setup_test_db().await;
    let mine = add(&here, "/a.flac", "One", "Ann").await;
    here.upsert_play_event(&play("legacy-1", mine, 100))
        .await
        .unwrap();
    let there = setup_test_db().await;
    let theirs = add(&there, "/b.flac", "One", "Ann").await;
    there
        .upsert_play_event(&play("legacy-1", theirs, 900))
        .await
        .unwrap();
    let backup = backup_of(&there, &[BackupPart::Plays]).await;

    for _ in 0..2 {
        here.restore_backup(&backup, RestoreMode::Add)
            .await
            .unwrap();
    }
    let plays = backup_of(&here, &[BackupPart::Plays]).await.plays.unwrap();
    let times: Vec<i64> = plays.tracks[0]
        .data
        .events
        .iter()
        .map(|e| e.started_at)
        .collect();
    assert_eq!(times, [100, 900]);
}

#[tokio::test]
async fn a_backup_that_names_a_missing_song_is_refused_whole() {
    let mut backup = backup_of(&full_library().await, &BackupPart::ALL).await;
    backup.tracks.pop();
    let db = setup_test_db().await;
    assert!(
        db.restore_backup(&backup, RestoreMode::Replace)
            .await
            .is_err()
    );
    assert_eq!(db.get_app_setting("app_language").await.unwrap(), None);
}

#[tokio::test]
async fn play_counts_without_a_history_still_count_as_plays() {
    let db = full_library().await;
    db.clear_listening_history().await.unwrap();
    let backup = backup_of(&db, &[BackupPart::Plays]).await;
    assert!(
        backup
            .plays
            .as_ref()
            .unwrap()
            .tracks
            .iter()
            .all(|t| t.data.events.is_empty())
    );
    assert!(backup.count(BackupPart::Plays).unwrap() > 0);
}
