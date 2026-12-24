//! Emptying parts of the data, preparing a library rebuild and checking copies of the database.

mod common;

use common::{add, full_library, setup_test_db};
use std::collections::BTreeSet;
use std::path::PathBuf;
use storage::{BackupPart, Database};

/// Tables that "reset everything" leaves alone: stem projects and downloaded models.
const KEPT: &[&str] = &[
    "stem_projects",
    "stem_project_channels",
    "stem_project_mixes",
    "ai_models",
];

async fn count(db: &Database, table: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT COUNT(*) FROM \"{table}\";"
    )))
    .fetch_one(db.pool())
    .await
    .unwrap()
}

async fn count_part(db: &Database, part: BackupPart) -> usize {
    db.read_backup(&BTreeSet::from([part]))
        .await
        .unwrap()
        .count(part)
        .unwrap()
}

fn temp_file(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("auralune-reset-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(name);
    let _ = std::fs::remove_file(&path);
    path
}

#[tokio::test]
async fn a_reset_empties_its_part_and_no_other() {
    let untouched = full_library().await;
    let fresh = setup_test_db().await;
    for part in BackupPart::ALL {
        let db = full_library().await;
        db.reset_part(part).await.unwrap();
        for other in BackupPart::ALL {
            let expected = if other == part { &fresh } else { &untouched };
            assert_eq!(
                count_part(&db, other).await,
                count_part(expected, other).await,
                "{other:?} after resetting {part:?}"
            );
        }
        assert_eq!(db.count_tracks().await.unwrap(), 2, "{part:?}");
        assert_eq!(
            db.get_app_setting("listenbrainz_token").await.unwrap(),
            Some("secret".to_string()),
            "{part:?}"
        );
    }
}

#[tokio::test]
async fn resetting_the_sound_also_goes_back_to_the_default_output() {
    let db = full_library().await;
    db.set_app_setting("audio_output_device", "usb-dac")
        .await
        .unwrap();
    db.reset_part(BackupPart::Sound).await.unwrap();
    assert_eq!(
        db.get_app_setting("audio_output_device").await.unwrap(),
        None
    );
}

#[tokio::test]
async fn resetting_the_themes_brings_the_original_ones_back() {
    let db = full_library().await;
    let mut themes = db.list_themes().await.unwrap();
    let mut mine = themes.remove(0);
    let changed_id = mine.id.clone();
    mine.name = "Changed".to_string();
    db.save_theme(&mine).await.unwrap();
    mine.id = "mine".to_string();
    db.save_theme(&mine).await.unwrap();

    db.reset_part(BackupPart::Themes).await.unwrap();
    assert!(db.get_theme("mine").await.unwrap().is_none());
    let restored = db.get_theme(&changed_id).await.unwrap().unwrap();
    assert_ne!(restored.name, "Changed");
    assert_eq!(
        db.get_app_setting("active_theme_id").await.unwrap(),
        Some(domain::DEFAULT_THEME_ID.to_string())
    );
}

/// Goes through every table, so one that a later version adds cannot be forgotten.
#[tokio::test]
async fn resetting_everything_leaves_only_what_a_new_database_has() {
    let db = full_library().await;
    let last_id = add(&db, "/music/three.flac", "Three", "Cat").await;
    sqlx::query(
        "INSERT INTO stem_projects (track_id, track_hash, title, artist, album, status,
                                    model_name, created_at, updated_at)
         VALUES (?1, 'h', 'Three', 'Cat', '', 'ready', 'm', '', '');",
    )
    .bind(last_id)
    .execute(db.pool())
    .await
    .unwrap();

    db.reset_everything().await.unwrap();

    let fresh = setup_test_db().await;
    let tables: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'tracks_fts%';",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    assert!(tables.len() > 25);
    for table in tables.iter().filter(|t| !KEPT.contains(&t.as_str())) {
        assert_eq!(
            count(&db, table).await,
            count(&fresh, table).await,
            "{table}"
        );
    }
    assert_eq!(count(&db, "stem_projects").await, 1);
    assert_eq!(
        db.list_app_settings().await.unwrap(),
        fresh.list_app_settings().await.unwrap()
    );
    // The stem project must not end up on another song.
    assert!(add(&db, "/music/new.flac", "New", "Dan").await > last_id);
}

#[tokio::test]
async fn preparing_a_rebuild_keeps_what_the_listener_did() {
    let db = full_library().await;
    let id = add(&db, "/music/one.flac", "One", "Ann").await;
    let chords = "INSERT INTO track_chords (track_id, file_hash, analyzer_version, beat_grid_json,
                      chords_json, user_overrides_json, created_at) VALUES (?1, 'h', 'v', '', '', ?2, 0);";
    for corrected in [Some("[1]"), None] {
        sqlx::query(chords)
            .bind(id)
            .bind(corrected)
            .execute(db.pool())
            .await
            .unwrap();
    }
    let album: i64 = sqlx::query_scalar(
        "INSERT INTO albums (title, album_artist, cover_path) VALUES ('A', 'Ann', '/c/old.jpg')
         RETURNING id;",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();

    let covers = db.clear_derived_data().await.unwrap();
    assert_eq!(covers, [(album, "/c/old.jpg".to_string())]);
    assert_eq!(count(&db, "track_chords").await, 1);
    let cover = async || db.get_album_by_id(album).await.unwrap().unwrap().cover_path;
    assert_eq!(cover().await, None);
    let reference = full_library().await;
    for part in BackupPart::ALL {
        assert_eq!(
            count_part(&db, part).await,
            count_part(&reference, part).await,
            "{part:?}"
        );
    }

    db.fill_album_covers(&covers).await.unwrap();
    assert_eq!(cover().await.as_deref(), Some("/c/old.jpg"));
    db.fill_album_covers(&[(album, "/c/other.jpg".to_string())])
        .await
        .unwrap();
    assert_eq!(cover().await.as_deref(), Some("/c/old.jpg"));
}

#[tokio::test]
async fn only_a_usable_copy_passes_the_check() {
    // SQLite writes the copy of an in-memory database to memory as well.
    let db = Database::open(&temp_file("library.db")).await.unwrap();
    add(&db, "/music/one.flac", "One", "Ann").await;
    let copy = temp_file("copy.db");
    db.library_backup_into(&copy).await.unwrap();
    Database::check_file(&copy).await.unwrap();

    let newer = temp_file("newer.db");
    std::fs::copy(&copy, &newer).unwrap();
    let opened = Database::open(&newer).await.unwrap();
    sqlx::query("PRAGMA user_version = 9999;")
        .execute(opened.pool())
        .await
        .unwrap();
    opened.close().await;
    assert!(Database::check_file(&newer).await.is_err());

    let text = temp_file("text.db");
    std::fs::write(&text, "not a database at all").unwrap();
    assert!(Database::check_file(&text).await.is_err());
    assert!(
        Database::check_file(&temp_file("missing.db"))
            .await
            .is_err()
    );
    db.close().await;
    let _ = std::fs::remove_dir_all(copy.parent().unwrap());
}
