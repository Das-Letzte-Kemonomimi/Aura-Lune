//! Starting with a library of an older version, and with one that is too damaged to open.

use crate::maintenance_test::{DataDir, copy_now, language};
use auralune_desktop::commands::maintenance::jobs::{PendingJob, take_job, take_result};
use auralune_desktop::commands::maintenance::safety_copies::{
    CopyReason, list_copies, make_copy_before_downgrade,
};
use auralune_desktop::setup::damaged_library::{StartError, open_or_go_back};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection};
use storage::schema::{OLDEST_COMPATIBLE_SCHEMA, SCHEMA_VERSION};

/// Makes the next start update the closed library, which reads all songs for a new index.
async fn make_older(dir: &DataDir) {
    let mut conn = SqliteConnectOptions::new()
        .filename(dir.db_file(""))
        .connect()
        .await
        .unwrap();
    sqlx::raw_sql("DROP INDEX idx_tracks_bpm; PRAGMA user_version = 26;")
        .execute(&mut conn)
        .await
        .unwrap();
    conn.close().await.unwrap();
}

/// A closed library in Polish that an update cannot read, with a good copy in German and a newer,
/// damaged one. Returns the name of the good one.
async fn damaged_before_an_update(dir: &DataDir) -> String {
    let db = dir.start().await;
    db.set_app_setting("app_language", "de").await.unwrap();
    let good = copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    db.set_app_setting("app_language", "pl").await.unwrap();
    db.close().await;
    make_older(dir).await;
    dir.damage("tracks").await;
    std::fs::copy(dir.db_file(""), dir.0.join("backups/safety-99999999999.db")).unwrap();
    good
}

#[tokio::test]
async fn an_update_keeps_a_copy_of_the_library_first() {
    let dir = DataDir::new();
    let db = dir.start().await;
    // A new library has nothing to keep.
    assert!(list_copies(&dir.0).is_empty());
    db.set_app_setting("app_language", "pl").await.unwrap();
    db.close().await;

    for _ in 0..4 {
        make_older(&dir).await;
        dir.start().await.close().await;
    }
    // Starts that update nothing add none, and old ones make room.
    dir.start().await.close().await;
    let copies = list_copies(&dir.0);
    assert_eq!(copies.len(), 2);
    assert!(copies.iter().all(|c| c.reason == CopyReason::AppUpdate));
}

#[tokio::test]
async fn copies_from_before_going_back_a_version_do_not_push_out_others() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.set_app_setting("app_language", "de").await.unwrap();
    let other = copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    db.set_app_setting("app_language", "pl").await.unwrap();
    for _ in 0..4 {
        make_copy_before_downgrade(&db, &dir.0).await.unwrap();
    }

    let copies = list_copies(&dir.0);
    assert_eq!(copies.len(), 3);
    assert!(copies.iter().any(|c| c.file_name == other));
    let mut downgrades = copies
        .iter()
        .filter(|c| c.reason == CopyReason::AppDowngrade);
    let copy = dir
        .0
        .join("backups")
        .join(&downgrades.next().unwrap().file_name);
    storage::Database::check_file(&copy).await.unwrap();
    assert_eq!(downgrades.count(), 1);
}

async fn schema_version(dir: &DataDir) -> i32 {
    let mut conn = SqliteConnectOptions::new()
        .filename(dir.db_file(""))
        .connect()
        .await
        .unwrap();
    let version = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(&mut conn)
        .await
        .unwrap();
    conn.close().await.unwrap();
    version
}

#[tokio::test]
async fn a_library_goes_back_a_version_and_is_updated_again() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.set_app_setting("app_language", "pl").await.unwrap();
    db.mark_for_older_release().await.unwrap();
    db.close().await;
    // The oldest release refuses to go back to copies with a higher number.
    assert_eq!(schema_version(&dir).await, OLDEST_COMPATIBLE_SCHEMA);

    let db = dir.start().await;
    assert_eq!(language(&db).await.as_deref(), Some("pl"));
    db.close().await;
    assert_eq!(schema_version(&dir).await, SCHEMA_VERSION);
}

#[tokio::test]
async fn a_damaged_library_is_replaced_only_after_a_yes() {
    let dir = DataDir::new();
    let good = damaged_before_an_update(&dir).await;
    let before = std::fs::read(dir.db_file("")).unwrap();

    let declined = open_or_go_back(&dir.0, |_| false).await;
    assert!(matches!(declined, Err(StartError::Declined)));
    assert_eq!(std::fs::read(dir.db_file("")).unwrap().len(), before.len());
    assert!(take_job(&dir.0).is_none());
    assert_eq!(list_copies(&dir.0).len(), 2);

    let mut asked = None;
    let db = open_or_go_back(&dir.0, |copy| {
        asked = Some(copy.file_name.clone());
        true
    })
    .await
    .unwrap();
    // The newest copy is damaged, so it is not offered.
    assert_eq!(asked.as_ref(), Some(&good));
    assert_eq!(language(&db).await.as_deref(), Some("de"));
    db.close().await;

    // The page tells what happened, and the damaged library is still there.
    let result = take_result(&dir.0).unwrap();
    assert!(matches!(result.job, PendingJob::RestoreCopy { file_name } if file_name == good));
    assert_eq!(result.error, None);
    let kept = list_copies(&dir.0)
        .into_iter()
        .find(|c| c.reason == CopyReason::RestoreCopy)
        .unwrap();
    assert_eq!(kept.damaged, Some(true));
}

#[tokio::test]
async fn a_file_that_is_no_database_any_more_can_be_replaced_as_well() {
    let dir = DataDir::new();
    let db = dir.start().await;
    db.set_app_setting("app_language", "de").await.unwrap();
    copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    db.close().await;
    std::fs::write(dir.db_file(""), "no database".repeat(100)).unwrap();

    let db = open_or_go_back(&dir.0, |_| true).await.unwrap();
    assert_eq!(language(&db).await.as_deref(), Some("de"));
}

#[tokio::test]
async fn without_a_good_copy_the_library_stays_and_the_error_says_why() {
    let dir = DataDir::new();
    let good = damaged_before_an_update(&dir).await;
    std::fs::remove_file(dir.0.join("backups").join(good)).unwrap();
    let size = std::fs::metadata(dir.db_file("")).unwrap().len();

    let failed = open_or_go_back(&dir.0, |_| panic!("there is nothing to offer")).await;
    let message = failed.err().unwrap().to_string();
    assert!(message.contains("no good safety copy"), "{message}");
    assert_eq!(std::fs::metadata(dir.db_file("")).unwrap().len(), size);
}

#[tokio::test]
async fn a_library_that_is_not_damaged_is_never_offered_a_copy() {
    let dir = DataDir::new();
    let db = dir.start().await;
    copy_now(&db, &dir.0, CopyReason::ResetPlays).await;
    db.close().await;
    // Something else than damage keeps SQLite from opening it.
    std::fs::rename(dir.db_file(""), dir.db_file(".elsewhere")).unwrap();
    std::fs::create_dir(dir.db_file("")).unwrap();

    let failed = open_or_go_back(&dir.0, |_| panic!("nothing is damaged")).await;
    assert!(matches!(failed, Err(StartError::Failed(_))));
}
