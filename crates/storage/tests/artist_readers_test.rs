//! Every screen that lists artists reads the same stored credits.

mod common;

use common::{make_dummy_track, setup_test_db};
use domain::autoplay::AutoplaySeed;
use domain::recap_range::{RecapRange, resolve};
use std::collections::{BTreeMap, BTreeSet};
use storage::{Database, LibraryTrackQuery, PlayEventUpsert, TrackRecord};

/// 2024-03-05T00:00:00Z.
const PLAYED_AT: i64 = 1_709_596_800;

/// Tags that name four artists in seven different ways.
const TAGS: [&str; 7] = [
    "岡部 啓一",
    "岡部啓一",
    "MONACA, Takanori Goto",
    "Takanori Goto",
    "Aiko feat. 岡部啓一",
    "aiko",
    "Aiko",
];

async fn library() -> (Database, Vec<i64>) {
    let db = setup_test_db().await;
    let mut ids = Vec::new();
    for (n, artist) in TAGS.iter().enumerate() {
        let track = make_dummy_track(&format!("/m/{n}.flac"), &format!("Song {n}"), artist);
        ids.push(db.upsert_track(&track).await.unwrap());
    }
    db.reconcile_library().await.unwrap();
    (db, ids)
}

async fn query(db: &Database, change: impl FnOnce(&mut LibraryTrackQuery)) -> Vec<TrackRecord> {
    let mut q = LibraryTrackQuery {
        page: 1,
        page_size: 100,
        ..Default::default()
    };
    change(&mut q);
    db.query_library_tracks(&q).await.unwrap().tracks
}

fn ids_of(tracks: &[TrackRecord]) -> BTreeSet<i64> {
    tracks.iter().map(|track| track.id).collect()
}

/// The primary tracks of each artist, as the Artists tab shows them.
async fn index(db: &Database) -> BTreeMap<String, BTreeSet<i64>> {
    db.artist_index()
        .await
        .unwrap()
        .into_iter()
        .map(|entry| (entry.name, entry.primary_track_ids.into_iter().collect()))
        .collect()
}

#[tokio::test]
async fn the_artist_filter_lists_the_tracks_of_the_artists_tab() {
    let (db, _) = library().await;
    let index = index(&db).await;
    assert_eq!(index.len(), 4, "{index:?}");
    for (name, tracks) in index {
        let found = query(&db, |q| q.facet_artist = Some(name.clone())).await;
        assert_eq!(ids_of(&found), tracks, "{name}");
    }
}

#[tokio::test]
async fn grouping_by_artist_puts_each_track_under_its_first_artist() {
    let (db, ids) = library().await;
    let index = index(&db).await;
    let by_artist = LibraryTrackQuery {
        group_by: Some("artist".to_string()),
        page: 1,
        page_size: 100,
        ..Default::default()
    };
    let page = db.query_library_tracks(&by_artist).await.unwrap();
    assert_eq!(page.tracks.len(), TAGS.len(), "a track appears once");

    let groups: Vec<(&str, u64)> = page
        .groups
        .iter()
        .map(|group| (group.key.as_str(), group.track_count))
        .collect();
    assert_eq!(
        groups,
        [
            ("Aiko", 3),
            ("MONACA", 1),
            ("Takanori Goto", 1),
            ("岡部啓一", 2)
        ]
    );
    for (name, _) in groups {
        let found = db
            .query_library_tracks(&LibraryTrackQuery {
                group_key: Some(name.to_string()),
                ..by_artist.clone()
            })
            .await
            .unwrap();
        assert!(ids_of(&found.tracks).is_subset(&index[name]), "{name}");
    }
    assert!(index["Takanori Goto"].contains(&ids[2]));
}

#[tokio::test]
async fn the_recap_counts_the_same_artists() {
    let (db, ids) = library().await;
    for (n, track_id) in (0..).zip(&ids) {
        db.upsert_play_event(&PlayEventUpsert {
            play_key: format!("play-{n}"),
            track_id: *track_id,
            started_at: PLAYED_AT + n * 600,
            ended_at: None,
            utc_offset_min: 0,
            listened_ms: 180_000,
            track_duration_ms: 180_000,
            end_position_ms: None,
            end_reason: Some("completed".to_string()),
            counted: true,
            seek_count: 0,
            pause_count: 0,
            shuffle: false,
            loop_mode: None,
            dsp_engine: None,
            tempo_ratio: None,
            pitch_semitones: None,
            eq_enabled: false,
            stems_active: false,
        })
        .await
        .unwrap();
    }
    let month = RecapRange::Month {
        year: 2024,
        month: 3,
    };
    let now = PLAYED_AT + 40 * 86_400;
    let range = resolve(month, now, 0).unwrap();
    let recap = db.get_recap(&range, 0, now).await.unwrap();
    assert_eq!(recap.totals.current.distinct_artists, 4);
    let top = recap.tops.artists;
    let plays: BTreeMap<String, i64> = top.into_iter().map(|a| (a.name, a.plays)).collect();
    let expected: BTreeMap<String, i64> = index(&db)
        .await
        .into_iter()
        .map(|(name, tracks)| (name, tracks.len() as i64))
        .collect();
    assert_eq!(plays, expected);
}

#[tokio::test]
async fn a_playlist_previews_canonical_artists_in_credit_order() {
    let (db, ids) = library().await;
    let playlist = db.create_playlist("Mix").await.unwrap();
    db.add_tracks_to_playlist(playlist, &[ids[0], ids[1], ids[2]])
        .await
        .unwrap();
    let shown = db.list_playlists().await.unwrap().remove(0);
    assert_eq!(
        shown.preview_artists,
        ["岡部啓一", "MONACA", "Takanori Goto"]
    );
}

#[tokio::test]
async fn autoplay_finds_other_spellings_and_shared_credits() {
    let (db, ids) = library().await;
    let candidates = async |artist: &str| {
        let seed = AutoplaySeed {
            artists: vec![artist.to_string()],
            ..AutoplaySeed::default()
        };
        let found = db.list_autoplay_candidates(&seed, &[], None, 100).await;
        ids_of(&found.unwrap())
    };
    assert_eq!(
        candidates("岡部啓一").await,
        BTreeSet::from([ids[0], ids[1]])
    );
    assert_eq!(
        candidates("Takanori Goto").await,
        BTreeSet::from([ids[2], ids[3]])
    );
}

#[tokio::test]
async fn a_track_lists_its_artists_in_credit_order() {
    let (db, ids) = library().await;
    let credits = db.list_track_artists(&[ids[2], ids[4]]).await.unwrap();
    let named = |track_id: i64| -> Vec<(&str, &str)> {
        credits[&track_id]
            .iter()
            .map(|artist| (artist.name.as_str(), artist.role.as_str()))
            .collect()
    };
    assert_eq!(
        named(ids[2]),
        [("MONACA", "primary"), ("Takanori Goto", "primary")]
    );
    assert_eq!(
        named(ids[4]),
        [("Aiko", "primary"), ("岡部啓一", "featured")]
    );
}

#[tokio::test]
async fn a_track_without_credits_is_found_by_its_tag() {
    let db = setup_test_db().await;
    let track = make_dummy_track("/m/new.flac", "New", " Just Scanned ");
    let id = db.upsert_track(&track).await.unwrap();
    let found = query(&db, |q| q.facet_artist = Some("Just Scanned".into())).await;
    assert_eq!(ids_of(&found), BTreeSet::from([id]));
    let grouped = query(&db, |q| {
        q.group_by = Some("artist".into());
        q.group_key = Some("Just Scanned".into());
    })
    .await;
    assert_eq!(ids_of(&grouped), BTreeSet::from([id]));
}
