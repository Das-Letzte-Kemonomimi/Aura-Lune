mod common;

use common::{make_dummy_track, setup_test_db};
use storage::{Database, EmbeddingCounts};

const MODEL: &str = "test-model";

async fn add(db: &Database, name: &str) -> i64 {
    let track = make_dummy_track(&format!("/music/{name}.flac"), name, "Artist");
    db.upsert_track(&track).await.unwrap()
}

#[tokio::test]
async fn an_analysed_track_is_no_longer_pending() {
    let db = setup_test_db().await;
    let first = add(&db, "one").await;
    let second = add(&db, "two").await;

    let pending = db.pending_embeddings(MODEL, 0, 10).await.unwrap();
    assert_eq!(
        pending.iter().map(|p| p.id).collect::<Vec<_>>(),
        [first, second]
    );

    db.save_embedding(&pending[0], MODEL, Some(&[0.25, -1.0]))
        .await
        .unwrap();
    db.save_embedding(&pending[1], MODEL, None).await.unwrap();

    assert!(
        db.pending_embeddings(MODEL, 0, 10)
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        db.embeddings_of(MODEL, &[first, second]).await.unwrap(),
        [(first, vec![0.25, -1.0])]
    );
    assert_eq!(
        db.embedding_counts(MODEL).await.unwrap(),
        EmbeddingCounts {
            analysed: 1,
            failed: 1,
            total: 2
        }
    );
    // Another model has analysed nothing yet.
    assert_eq!(
        db.pending_embeddings("other", 0, 10).await.unwrap().len(),
        2
    );
}

#[tokio::test]
async fn pending_tracks_are_paged_by_id() {
    let db = setup_test_db().await;
    let first = add(&db, "one").await;
    let second = add(&db, "two").await;

    let page = db.pending_embeddings(MODEL, first, 10).await.unwrap();
    assert_eq!(page.iter().map(|p| p.id).collect::<Vec<_>>(), [second]);
}

#[tokio::test]
async fn a_changed_file_is_analysed_again() {
    let db = setup_test_db().await;
    let id = add(&db, "one").await;
    let pending = db.pending_embeddings(MODEL, 0, 10).await.unwrap();
    db.save_embedding(&pending[0], MODEL, Some(&[1.0]))
        .await
        .unwrap();

    let mut changed = make_dummy_track("/music/one.flac", "one", "Artist");
    changed.file_size += 1;
    db.upsert_track(&changed).await.unwrap();

    assert_eq!(db.pending_embeddings(MODEL, 0, 10).await.unwrap().len(), 1);
    assert_eq!(db.embedding_counts(MODEL).await.unwrap().analysed, 0);
    // The old embedding still describes the song until the new one is ready.
    assert_eq!(db.embeddings_of(MODEL, &[id]).await.unwrap().len(), 1);
}

#[tokio::test]
async fn removing_a_track_removes_its_embedding() {
    let db = setup_test_db().await;
    let id = add(&db, "one").await;
    let pending = db.pending_embeddings(MODEL, 0, 10).await.unwrap();
    db.save_embedding(&pending[0], MODEL, Some(&[1.0]))
        .await
        .unwrap();

    db.delete_track(id).await.unwrap();

    assert!(
        db.sound_matrix(MODEL)
            .await
            .unwrap()
            .read()
            .unwrap()
            .is_empty()
    );
    // A result arriving for a removed track is dropped, not an error.
    db.save_embedding(&pending[0], MODEL, Some(&[1.0]))
        .await
        .unwrap();
}

#[tokio::test]
async fn the_embeddings_in_memory_follow_the_database() {
    let db = setup_test_db().await;
    let ids = [
        add(&db, "one").await,
        add(&db, "two").await,
        add(&db, "three").await,
    ];
    let pending = db.pending_embeddings(MODEL, 0, 10).await.unwrap();
    let known = |db: Database| async move {
        let matrix = db.sound_matrix(MODEL).await.unwrap();
        let matrix = matrix.read().unwrap();
        let mut found: Vec<(i64, f32)> = matrix.similarities(&[1.0, 0.0], |_| true).collect();
        found.sort_by_key(|(id, _)| *id);
        found
    };
    assert!(known(db.clone()).await.is_empty());

    db.save_embedding(&pending[0], MODEL, Some(&[2.0, 0.0]))
        .await
        .unwrap();
    db.save_embedding(&pending[1], MODEL, Some(&[0.0, 1.0]))
        .await
        .unwrap();
    assert_eq!(known(db.clone()).await, [(ids[0], 1.0), (ids[1], 0.0)]);

    // Replaced, then found to be unreadable.
    db.save_embedding(&pending[1], MODEL, Some(&[-1.0, 0.0]))
        .await
        .unwrap();
    assert_eq!(known(db.clone()).await, [(ids[0], 1.0), (ids[1], -1.0)]);
    db.save_embedding(&pending[1], MODEL, None).await.unwrap();
    assert_eq!(known(db.clone()).await, [(ids[0], 1.0)]);

    // Merging moves the embedding; deleting a track takes its embedding along.
    db.merge_tracks(ids[2], &[ids[0]], &[]).await.unwrap();
    assert_eq!(known(db.clone()).await, [(ids[2], 1.0)]);
    db.delete_tracks_by_ids(&[(ids[2], None)]).await.unwrap();
    assert!(known(db.clone()).await.is_empty());
    assert_eq!(
        db.sound_matrix("other")
            .await
            .unwrap()
            .read()
            .unwrap()
            .len(),
        0
    );
}
