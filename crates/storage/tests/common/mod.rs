#![allow(dead_code, reason = "each test file uses only some of these helpers")]

use domain::smart_playlist::SmartRules;
use storage::{Database, PlayEventUpsert, ScanWriteCache, ScannedTrack, TrackRecord};

pub async fn setup_test_db() -> Database {
    Database::new_in_memory()
        .await
        .expect("The in-memory test database should initialise")
}

pub fn make_dummy_track(path: &str, title: &str, artist: &str) -> TrackRecord {
    TrackRecord {
        id: 0,
        path: path.to_string(),
        title: title.to_string(),
        artist: artist.to_string(),
        album_artist: None,
        album_id: None,
        disc_no: Some(1),
        track_no: Some(1),
        duration_ms: 180_000,
        format: "FLAC".to_string(),
        sample_rate: 44100,
        channels: 2,
        bit_depth: Some(16),
        file_size: 10_000_000,
        modified_time: 1700000000,
        is_favorite: None,
        play_count: None,
        last_played_at: None,
        total_play_time_ms: None,
        bpm: None,
        initial_key: None,
        replaygain_track_gain: None,
        replaygain_track_peak: None,
        rating: None,
        added_at: None,
        genre: None,
        tag_version: None,
        album_artist_tag: None,
        is_compilation: None,
        audio_md5: None,
        year: None,
        composer: None,
        source: None,
        source_url: None,
        cover_hash: None,
    }
}

/// Saves a track the way a scan does, together with its album.
pub async fn save_scanned_track(
    db: &Database,
    track: &TrackRecord,
    album_title: &str,
    album_artist: &str,
    year: Option<i64>,
    release_mbid: Option<&str>,
) -> i64 {
    let scanned = ScannedTrack {
        record: track.clone(),
        album_title: album_title.to_string(),
        album_artist: album_artist.to_string(),
        year,
        cover_path: None,
        release_mbid: release_mbid.map(str::to_string),
    };
    db.save_scanned_tracks(&[scanned], &mut ScanWriteCache::default())
        .await
        .unwrap()[0]
}

pub async fn add(db: &Database, path: &str, title: &str, artist: &str) -> i64 {
    db.upsert_track(&make_dummy_track(path, title, artist))
        .await
        .unwrap()
}

pub fn play(key: &str, track_id: i64, started_at: i64) -> PlayEventUpsert {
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
pub async fn full_library() -> Database {
    let db = setup_test_db().await;
    fill_library(&db).await;
    db
}

/// Puts something in every part of the empty library `db`.
pub async fn fill_library(db: &Database) {
    let one = add(db, "/music/one.flac", "One", "Ann").await;
    let two = add(db, "/music/two.flac", "Two", "Ben").await;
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
}

/// Adds the album `title` with the cover `/<title>.jpg` and one song per picture hash.
pub async fn add_album_with_pictures(
    db: &Database,
    title: &str,
    hashes: &[Option<&str>],
) -> (i64, Vec<i64>) {
    let cover = format!("/{title}.jpg");
    let album = db.upsert_album(title, "Artist", None, Some(&cover), None);
    let album = album.await.unwrap();
    let mut ids = Vec::new();
    for (number, hash) in hashes.iter().enumerate() {
        let mut track = make_dummy_track(&format!("/m/{title}/{number}.flac"), "Song", "Artist");
        track.album_id = Some(album);
        track.modified_time = 100 + number as i64;
        track.file_size = 7;
        track.tag_version = Some(storage::CURRENT_TAG_VERSION);
        track.cover_hash = hash.map(str::to_string);
        ids.push(db.upsert_track(&track).await.unwrap());
    }
    (album, ids)
}

/// One canonical artist with the tracks it is credited on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArtistIndexEntry {
    pub id: i64,
    pub name: String,
    pub primary_track_ids: Vec<i64>,
    /// Tracks where the artist is featured or a voice actor.
    pub other_track_ids: Vec<i64>,
}

/// The credited artists, by name.
pub async fn artist_index(db: &Database) -> Vec<ArtistIndexEntry> {
    let credits: Vec<(i64, String, i64, bool)> = sqlx::query_as(
        "SELECT ar.id, ar.name, ta.track_id, ta.role = 'primary'
         FROM artists ar JOIN track_artists ta ON ta.artist_id = ar.id
         ORDER BY ar.name COLLATE NOCASE, ar.id, ta.track_id;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    let mut index: Vec<ArtistIndexEntry> = Vec::new();
    for (id, name, track_id, is_primary) in credits {
        if index.last().is_none_or(|artist| artist.id != id) {
            index.push(ArtistIndexEntry {
                id,
                name,
                primary_track_ids: Vec::new(),
                other_track_ids: Vec::new(),
            });
        }
        let artist = index.last_mut().unwrap();
        if is_primary {
            artist.primary_track_ids.push(track_id);
        } else {
            artist.other_track_ids.push(track_id);
        }
    }
    index
}
