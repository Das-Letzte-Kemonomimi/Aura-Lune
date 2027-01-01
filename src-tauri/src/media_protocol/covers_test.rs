use super::*;
use std::fs;
use tauri::http::{StatusCode, header};

const COVER: &[u8] = b"a cover image";

/// A cover in a folder of its own, removed after the test.
struct CachedCover(PathBuf);

impl CachedCover {
    fn new(label: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("auralune-covers-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("cover.png"), COVER).unwrap();
        Self(dir)
    }

    fn get(&self, if_none_match: Option<&str>, head_only: bool) -> Response<Vec<u8>> {
        serve_cover_file(
            &self.0.join("cover.png"),
            CACHE_CONTROL_IMMUTABLE,
            &MediaRequest {
                range: None,
                if_none_match: if_none_match.map(str::to_string),
                head_only,
            },
        )
        .expect("the cover exists")
    }
}

impl Drop for CachedCover {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn header_of(response: &Response<Vec<u8>>, name: header::HeaderName) -> &str {
    response.headers()[name].to_str().unwrap()
}

#[test]
fn only_covers_of_a_server_are_asked_for_again() {
    let route = |provider_id: &str| MediaRoute::ProviderCover {
        provider_id: provider_id.to_string(),
        cover_id: "1234".to_string(),
    };
    assert_eq!(cover_cache_control(&route("navidrome")), "no-cache");
    assert_eq!(cover_cache_control(&route("jellyfin")), "no-cache");
    assert_eq!(
        cover_cache_control(&route("youtube")),
        CACHE_CONTROL_IMMUTABLE
    );
}

#[test]
fn a_cached_cover_is_sent_whole_with_its_etag() {
    let cover = CachedCover::new("whole");
    let response = cover.get(None, false);

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.body(), COVER);
    assert_eq!(header_of(&response, header::CONTENT_TYPE), "image/png");
    assert_eq!(
        header_of(&response, header::CONTENT_LENGTH),
        COVER.len().to_string()
    );
    assert_eq!(
        header_of(&response, header::CACHE_CONTROL),
        CACHE_CONTROL_IMMUTABLE
    );
    assert_eq!(
        header_of(&response, header::ACCESS_CONTROL_ALLOW_ORIGIN),
        "*"
    );
    let etag = header_of(&response, header::ETAG);
    assert!(etag.len() > 2 && etag.starts_with('"') && etag.ends_with('"'));
}

#[test]
fn a_matching_etag_gives_304_without_a_body() {
    let cover = CachedCover::new("unchanged");
    let first = cover.get(None, false);
    let etag = header_of(&first, header::ETAG);

    let unchanged = cover.get(Some(etag), false);
    assert_eq!(unchanged.status(), StatusCode::NOT_MODIFIED);
    assert!(unchanged.body().is_empty());
    assert_eq!(header_of(&unchanged, header::ETAG), etag);

    let changed = cover.get(Some("\"another\""), false);
    assert_eq!(changed.status(), StatusCode::OK);
    assert_eq!(changed.body(), COVER);
}

#[test]
fn head_reports_the_length_without_a_body() {
    let response = CachedCover::new("head").get(None, true);

    assert_eq!(response.status(), StatusCode::OK);
    assert!(response.body().is_empty());
    assert_eq!(
        header_of(&response, header::CONTENT_LENGTH),
        COVER.len().to_string()
    );
}

/// Adds an album with this cover and one track, and returns their IDs.
async fn add_album(db: &Database, title: &str, cover_path: Option<&str>) -> (i64, i64) {
    let album_id = db
        .upsert_album(title, "Artist", None, cover_path, None)
        .await
        .unwrap();
    let track = serde_json::json!({
        "id": 0,
        "path": format!("/music/{title}/song.flac"),
        "title": "Song",
        "artist": "Artist",
        "album_id": album_id,
        "duration_ms": 1_000,
        "format": "FLAC",
        "sample_rate": 44_100,
        "channels": 2,
        "file_size": 1,
        "modified_time": 1,
    });
    let track = serde_json::from_value(track).unwrap();
    (album_id, db.upsert_track(&track).await.unwrap())
}

/// The sources as text, because [`CoverSource`] cannot be compared.
fn listed(sources: Option<Vec<CoverSource>>) -> Option<Vec<String>> {
    let describe = |source| match source {
        CoverSource::Image(path) => format!("image {}", path.display()),
        CoverSource::Audio(path) => format!("audio {}", path.display()),
    };
    Some(sources?.into_iter().map(describe).collect())
}

#[tokio::test]
async fn remote_and_empty_album_covers_have_no_local_source() {
    let db = Database::new_in_memory().await.expect("database");
    for (title, cover) in [
        ("https", Some("https://covers.example/1.jpg")),
        ("http", Some("http://192.168.1.50/1.jpg")),
        ("empty", Some("  ")),
        ("none", None),
    ] {
        let (album_id, track_id) = add_album(&db, title, cover).await;
        assert_eq!(listed(album_cover_sources(&db, album_id).await), None);
        // The track still has its own file.
        assert_eq!(
            listed(track_cover_sources(&db, track_id).await),
            Some(vec![format!("audio /music/{title}/song.flac")])
        );
    }
}

#[tokio::test]
async fn a_track_falls_back_from_the_album_cover_to_its_own_audio_file() {
    let db = Database::new_in_memory().await.expect("database");
    let (album_id, track_id) = add_album(&db, "Album", Some("/covers/1.jpg")).await;

    assert_eq!(
        listed(album_cover_sources(&db, album_id).await),
        Some(vec!["image /covers/1.jpg".to_string()])
    );
    assert_eq!(
        listed(track_cover_sources(&db, track_id).await),
        Some(vec![
            "image /covers/1.jpg".to_string(),
            "audio /music/Album/song.flac".to_string(),
        ])
    );
}

#[tokio::test]
async fn a_track_without_an_album_never_shows_the_cover_of_another_song() {
    let db = Database::new_in_memory().await.expect("database");
    let (_, track_id) = add_album(&db, "Unknown Album", Some("/covers/other.jpg")).await;

    assert_eq!(
        listed(track_cover_sources(&db, track_id).await),
        Some(vec!["audio /music/Unknown Album/song.flac".to_string()])
    );
}

#[tokio::test]
async fn a_track_whose_picture_differs_from_the_others_shows_its_own_file() {
    let db = Database::new_in_memory().await.expect("database");
    let (album_id, track_id) = add_album(&db, "Album", Some("/covers/1.jpg")).await;
    let mut other = db.get_track_by_id(track_id).await.unwrap().unwrap();
    other.path = "/music/Album/other.flac".to_string();
    other.album_id = Some(album_id);
    let other_id = db.upsert_track(&other).await.unwrap();
    for (id, hash) in [(track_id, "a"), (other_id, "b")] {
        sqlx::query("UPDATE tracks SET cover_hash = ?1 WHERE id = ?2;")
            .bind(hash)
            .bind(id)
            .execute(db.pool())
            .await
            .unwrap();
    }

    assert_eq!(
        listed(track_cover_sources(&db, other_id).await),
        Some(vec!["audio /music/Album/other.flac".to_string()])
    );
}
