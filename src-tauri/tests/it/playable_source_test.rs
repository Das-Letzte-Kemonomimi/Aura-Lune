//! What may be loaded as a single file, and the address it is loaded from.

use auralune_desktop::commands::error::ErrorCode;
use auralune_desktop::commands::playback::{playable_or_library_source, playable_source};
use std::path::{Path, PathBuf};
use storage::{Database, TrackRecord};

/// A folder of its own for one test, removed afterwards.
struct TestDir(PathBuf);

impl TestDir {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("auralune_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn canonical(path: &Path) -> String {
    domain::paths::strip_verbatim_prefix(path.canonicalize().unwrap())
        .to_string_lossy()
        .into_owned()
}

fn file_in(dir: &Path, name: &str) -> PathBuf {
    let path = dir.join(name);
    std::fs::write(&path, b"x").unwrap();
    path
}

fn refusal(path: &Path) -> ErrorCode {
    playable_source(&path.to_string_lossy()).unwrap_err().code
}

#[test]
fn network_and_provider_addresses_pass_through() {
    for address in [
        "http://192.168.1.10:4533/rest/stream?id=1",
        "https://radio.example.com/live",
        "auralune-provider://navidrome/42",
    ] {
        assert_eq!(playable_source(address).unwrap(), address);
    }
}

#[test]
fn a_file_uri_with_spaces_and_non_ascii_resolves_to_its_path() {
    let dir = TestDir::new("source_uri");
    let song = file_in(dir.path(), "Skrzydła Białe 100%.flac");
    let uri = url::Url::from_file_path(&song).unwrap();

    assert_eq!(playable_source(uri.as_str()).unwrap(), canonical(&song));
}

#[test]
fn a_relative_path_resolves() {
    // Tests run in the folder of their crate.
    let relative = "../tests/fixtures/test_sine_440hz.wav";

    assert_eq!(
        playable_source(relative).unwrap(),
        canonical(Path::new(relative))
    );
}

#[test]
fn wma_and_webm_are_playable() {
    let dir = TestDir::new("source_extensions");
    for name in [
        "song.wma",
        "song.webm",
        "song.mka",
        "song.mkv",
        "song.mp4",
        "song.oga",
        "song.mp2",
        "song.mpc",
        "song.tta",
        "SONG.FLAC",
    ] {
        let song = file_in(dir.path(), name);
        assert_eq!(
            playable_source(&song.to_string_lossy()).unwrap(),
            canonical(&song)
        );
    }
}

#[test]
fn a_playlist_a_text_file_and_a_folder_are_refused() {
    let dir = TestDir::new("source_refused");
    let folder = dir.path().join("album.flac");
    std::fs::create_dir(&folder).unwrap();

    for path in [
        file_in(dir.path(), "list.m3u"),
        file_in(dir.path(), "notes.txt"),
        folder,
    ] {
        assert_eq!(refusal(&path), ErrorCode::Validation, "{}", path.display());
    }
}

#[test]
fn a_missing_file_is_not_found() {
    let dir = TestDir::new("source_missing");

    assert_eq!(refusal(&dir.path().join("gone.flac")), ErrorCode::NotFound);
}

#[cfg(unix)]
#[test]
fn a_song_link_to_a_private_file_is_refused() {
    let dir = TestDir::new("source_link");
    let private = file_in(dir.path(), "notes.txt");
    let link = dir.path().join("song.flac");
    std::os::unix::fs::symlink(private, &link).unwrap();

    assert_eq!(refusal(&link), ErrorCode::Validation);
}

#[cfg(unix)]
#[test]
fn a_file_name_that_is_not_utf8_still_leads_to_the_file() {
    use std::os::unix::ffi::OsStrExt;
    let dir = TestDir::new("source_not_utf8");
    let song = dir.path().join(std::ffi::OsStr::from_bytes(b"caf\xe9.mp3"));
    std::fs::write(&song, b"x").unwrap();
    let uri = url::Url::from_file_path(&song).unwrap();

    let source = playable_source(uri.as_str()).unwrap();

    assert_eq!(
        audio_engine::uri::local_path(&source),
        song.canonicalize().unwrap()
    );
}

/// The library stores where a link leads, and that file may have no audio ending.
#[tokio::test]
async fn a_library_song_with_another_ending_is_playable() {
    let dir = TestDir::new("source_library");
    let song = file_in(dir.path(), "a1b2c3");
    let stranger = file_in(dir.path(), "notes.txt");
    let db = Database::new_in_memory().await.unwrap();
    db.upsert_track(&library_track(&canonical(&song)))
        .await
        .unwrap();

    let source = playable_or_library_source(&db, &canonical(&song)).await;
    assert_eq!(source.unwrap(), canonical(&song));

    let refused = playable_or_library_source(&db, &canonical(&stranger)).await;
    assert_eq!(refused.unwrap_err().code, ErrorCode::Validation);
}

/// Media named by content hash: the library lists the file, and the user opens it by its link.
#[cfg(unix)]
#[tokio::test]
async fn a_link_to_a_library_song_with_another_ending_is_playable() {
    let dir = TestDir::new("source_library_link");
    let song = file_in(dir.path(), "a1b2c3");
    let link = dir.path().join("song.flac");
    std::os::unix::fs::symlink(&song, &link).unwrap();
    let private = file_in(dir.path(), "notes.txt");
    let private_link = dir.path().join("other.flac");
    std::os::unix::fs::symlink(private, &private_link).unwrap();
    let db = Database::new_in_memory().await.unwrap();
    db.upsert_track(&library_track(&canonical(&song)))
        .await
        .unwrap();

    let by_path = playable_or_library_source(&db, link.to_str().unwrap()).await;
    assert_eq!(by_path.unwrap(), canonical(&song));

    let uri = url::Url::from_file_path(&link).unwrap();
    let by_uri = playable_or_library_source(&db, uri.as_str()).await;
    assert_eq!(by_uri.unwrap(), canonical(&song));

    let refused = playable_or_library_source(&db, private_link.to_str().unwrap()).await;
    assert_eq!(refused.unwrap_err().code, ErrorCode::Validation);
}

fn library_track(path: &str) -> TrackRecord {
    TrackRecord {
        id: 0,
        path: path.to_string(),
        title: "Song".to_string(),
        artist: "Artist".to_string(),
        album_artist: None,
        album_id: None,
        disc_no: Some(1),
        track_no: Some(1),
        duration_ms: 56_820,
        format: "FLAC".to_string(),
        sample_rate: 44_100,
        channels: 2,
        bit_depth: Some(16),
        file_size: 1_000_000,
        modified_time: 1_700_000_000,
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
