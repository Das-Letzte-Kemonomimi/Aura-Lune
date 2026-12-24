//! Backup files end to end: what is written, what is read back, and which files are refused.

use auralune_desktop::commands::backup::{
    InterfacePreferences, create_backup_file, inspect_backup_file, restore_backup_file,
};
use auralune_desktop::media_protocol::{background_url, radio_cover_url};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use storage::{BackupPart, Database, RestoreMode, setting_class};
use zip::write::SimpleFileOptions;

/// A folder of its own per test, removed afterwards.
struct TestDir(PathBuf);

impl TestDir {
    fn new() -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("auralune-backup-{}-{seq}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Stores `bytes` the way the app does and returns the file name.
fn store_media(data_dir: &Path, folder: &str, bytes: &[u8]) -> String {
    let name = format!("{}.png", hex::encode(Sha256::digest(bytes)));
    std::fs::create_dir_all(data_dir.join(folder)).unwrap();
    std::fs::write(data_dir.join(folder).join(&name), bytes).unwrap();
    name
}

fn all_parts() -> BTreeSet<BackupPart> {
    BackupPart::ALL.into_iter().collect()
}

fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
    let mut zip = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
    for (name, bytes) in entries {
        zip.start_file(*name, SimpleFileOptions::default()).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap();
}

fn read_zip(path: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut archive = zip::ZipArchive::new(std::fs::File::open(path).unwrap()).unwrap();
    (0..archive.len())
        .map(|i| {
            let mut entry = archive.by_index(i).unwrap();
            let name = entry.name().unwrap().into_owned();
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).unwrap();
            (name, bytes)
        })
        .collect()
}

fn manifest(format: u32, parts: &str) -> String {
    format!(r#"{{"format":{format},"app_version":"9.9.9","created_at":5,"parts":[{parts}]}}"#)
}

#[tokio::test]
async fn themes_and_playlists_come_back_with_their_pictures() {
    let dir = TestDir::new();
    let (old_data, new_data) = (dir.path("old"), dir.path("new"));
    let old = Database::new_in_memory().await.unwrap();
    let wallpaper = store_media(&old_data, "backgrounds", b"wallpaper");
    let cover = store_media(&old_data, "playlist-covers", b"cover");
    let mut theme = old.list_themes().await.unwrap().remove(0);
    theme.id = "mine".to_string();
    // As Windows writes it: the other system must understand it too.
    theme.background_ref = Some(format!("https://auralune-media.localhost/bg/{wallpaper}"));
    old.save_theme(&theme).await.unwrap();
    let playlist = old.create_playlist("Evening").await.unwrap();
    old.set_playlist_cover_path(playlist, Some(&cover))
        .await
        .unwrap();

    let file = dir.path("all.auralune-backup");
    let created = create_backup_file(
        &old,
        old_data,
        file.clone(),
        all_parts(),
        InterfacePreferences::default(),
    )
    .await
    .unwrap();
    assert_eq!(created.size_bytes, std::fs::metadata(&file).unwrap().len());

    let new = Database::new_in_memory().await.unwrap();
    let summary = restore_backup_file(
        &new,
        &new_data,
        file,
        BTreeSet::from([BackupPart::Themes, BackupPart::Playlists]),
        RestoreMode::Add,
    )
    .await
    .unwrap();

    assert_eq!(summary.skipped, 0);
    let restored = new.get_theme("mine").await.unwrap().unwrap();
    assert_eq!(restored.background_ref, Some(background_url(&wallpaper)));
    assert_eq!(
        std::fs::read(new_data.join("backgrounds").join(&wallpaper)).unwrap(),
        b"wallpaper"
    );
    assert_eq!(new.list_playlists().await.unwrap()[0].name, "Evening");
    assert_eq!(
        std::fs::read(new_data.join("playlist-covers").join(&cover)).unwrap(),
        b"cover"
    );
}

#[tokio::test]
async fn a_backup_never_holds_sign_ins_or_unknown_settings() {
    let dir = TestDir::new();
    let db = Database::new_in_memory().await.unwrap();
    for key in [
        "lastfm_session_key",
        "listenbrainz_token",
        "navidrome_password",
        "youtube_session_cookie",
        "a_key_nobody_classified",
    ] {
        db.set_app_setting(key, "TOP-SECRET").await.unwrap();
    }
    db.set_app_setting("autoplay_enabled", "true")
        .await
        .unwrap();
    let file = dir.path("all.auralune-backup");
    let interface = InterfacePreferences {
        settings: BTreeMap::from([
            ("auralune_ui_scale".to_string(), "1.2".to_string()),
            ("someone_elses_key".to_string(), "TOP-SECRET".to_string()),
        ]),
        ..InterfacePreferences::default()
    };
    create_backup_file(&db, dir.path("data"), file.clone(), all_parts(), interface)
        .await
        .unwrap();

    let entries = read_zip(&file);
    for (name, bytes) in &entries {
        let text = String::from_utf8_lossy(bytes);
        assert!(!text.contains("TOP-SECRET"), "{name}");
        assert!(!text.contains("nobody_classified"), "{name}");
    }
    let settings = String::from_utf8_lossy(&entries["settings.json"]);
    assert!(settings.contains("autoplay_enabled"));
    assert!(settings.contains("auralune_ui_scale"));
}

#[tokio::test]
async fn station_covers_travel_with_the_settings() {
    let dir = TestDir::new();
    let data = dir.path("data");
    let db = Database::new_in_memory().await.unwrap();
    let cover = store_media(&data, "radio-covers", b"station");
    let stations = format!(
        r#"[{{"name":"One","cover":"{}"}}]"#,
        radio_cover_url(&cover)
    );
    let interface = InterfacePreferences {
        settings: BTreeMap::from([("auralune_custom_radio_stations".to_string(), stations)]),
        ..InterfacePreferences::default()
    };
    let file = dir.path("settings.auralune-backup");
    let parts = BTreeSet::from([BackupPart::Settings]);
    create_backup_file(&db, data, file.clone(), parts, interface)
        .await
        .unwrap();

    assert_eq!(
        read_zip(&file)[&format!("media/radio-covers/{cover}")],
        b"station"
    );
}

#[tokio::test]
async fn a_damaged_picture_is_left_out_and_the_rest_is_restored() {
    let dir = TestDir::new();
    let data = dir.path("data");
    let db = Database::new_in_memory().await.unwrap();
    let name = format!("{}.png", hex::encode(Sha256::digest(b"original")));
    let mut theme = db.list_themes().await.unwrap().remove(0);
    theme.id = "mine".to_string();
    theme.background_ref = Some(background_url(&name));
    let themes = serde_json::json!({ "active": "mine", "themes": [theme] }).to_string();
    let file = dir.path("bad-picture.auralune-backup");
    write_zip(
        &file,
        &[
            (
                "manifest.json",
                manifest(1, r#"{"part":"themes","count":1}"#).as_bytes(),
            ),
            ("tracks.json", b"[]"),
            ("themes.json", themes.as_bytes()),
            (&format!("media/backgrounds/{name}"), b"swapped"),
            ("../../escape.txt", b"outside"),
        ],
    );

    let summary = restore_backup_file(
        &db,
        &data,
        file,
        BTreeSet::from([BackupPart::Themes]),
        RestoreMode::Add,
    )
    .await
    .unwrap();

    assert_eq!(summary.skipped, 1);
    let restored = db.get_theme("mine").await.unwrap().unwrap();
    assert_eq!(restored.background_ref, None);
    let stored: Vec<_> = std::fs::read_dir(data.join("backgrounds"))
        .unwrap()
        .collect();
    assert!(stored.is_empty(), "{stored:?}");
    assert!(!dir.path("escape.txt").exists());
}

#[tokio::test]
async fn files_that_are_not_a_usable_backup_are_refused() {
    let dir = TestDir::new();
    let db = Database::new_in_memory().await.unwrap();
    let plays = r#"{"part":"plays","count":1}"#;
    let refuse = |name: &'static str, entries: &[(&str, &[u8])]| {
        let file = dir.path(&format!("{name}.auralune-backup"));
        write_zip(&file, entries);
        file
    };
    let files = [
        refuse("no-manifest", &[("tracks.json", b"[]")]),
        refuse("newer", &[("manifest.json", br#"{"format":2,"new":[]}"#)]),
        refuse(
            "part-missing",
            &[
                ("manifest.json", manifest(1, plays).as_bytes()),
                ("tracks.json", b"[]"),
            ],
        ),
        refuse(
            "unknown-song",
            &[
                ("manifest.json", manifest(1, plays).as_bytes()),
                ("tracks.json", b"[]"),
                ("plays.json", br#"{"tracks":[{"track":3,"play_count":1}]}"#),
            ],
        ),
    ];
    for file in files {
        assert!(
            inspect_backup_file(&db, file.clone()).await.is_err(),
            "{file:?}"
        );
    }

    let not_a_zip = dir.path("text.auralune-backup");
    std::fs::write(&not_a_zip, "hello").unwrap();
    assert!(inspect_backup_file(&db, not_a_zip).await.is_err());
    let other_json = dir.path("package.json");
    std::fs::write(&other_json, r#"{"name":"something"}"#).unwrap();
    assert!(inspect_backup_file(&db, other_json).await.is_err());
    let database = dir.path("library.db");
    std::fs::write(&database, "x").unwrap();
    assert!(inspect_backup_file(&db, database).await.is_err());
}

#[tokio::test]
async fn a_backup_needs_a_part_and_gets_its_own_file_ending() {
    let dir = TestDir::new();
    let db = Database::new_in_memory().await.unwrap();
    let create = |file: PathBuf, parts| {
        create_backup_file(
            &db,
            dir.path("data"),
            file,
            parts,
            InterfacePreferences::default(),
        )
    };
    let nothing_chosen = dir.path("a.auralune-backup");
    assert!(
        create(nothing_chosen.clone(), BTreeSet::new())
            .await
            .is_err()
    );
    assert!(!nothing_chosen.exists());
    let created = create(dir.path("a.sh"), all_parts()).await.unwrap();
    assert!(created.path.ends_with("a.sh.auralune-backup"));
    assert!(!dir.path("a.sh").exists());
}

#[tokio::test]
async fn settings_and_sound_are_not_restored_into_a_running_app() {
    let dir = TestDir::new();
    let db = Database::new_in_memory().await.unwrap();
    let file = dir.path("all.auralune-backup");
    create_backup_file(
        &db,
        dir.path("data"),
        file.clone(),
        all_parts(),
        InterfacePreferences::default(),
    )
    .await
    .unwrap();
    for part in [BackupPart::Settings, BackupPart::Sound] {
        let result = restore_backup_file(
            &db,
            &dir.path("data"),
            file.clone(),
            BTreeSet::from([part]),
            RestoreMode::Add,
        )
        .await;
        assert!(result.is_err(), "{part:?}");
    }
}

#[tokio::test]
async fn a_profile_that_an_older_version_exported_still_restores() {
    let dir = TestDir::new();
    let data = dir.path("data");
    let db = Database::new_in_memory().await.unwrap();
    let mut theme = serde_json::to_value(db.list_themes().await.unwrap().remove(0)).unwrap();
    theme["id"] = "mine".into();
    theme["background_ref"] = "data:image/png;base64,aGVsbG8=".into();
    // `smart_playlists` came later, so the oldest files lack it.
    let profile = serde_json::json!({
        "version": "2.5.0",
        "exported_at_timestamp": 1_700_000_000,
        "dsp_presets": [{ "id": 1, "name": "Slow", "engine": "rubberband",
            "pitch_semitones": 0.0, "tempo_ratio": 0.8, "rate_ratio": 1.0 }],
        "themes": [theme.clone(), { "id": "broken" }],
        "playlists": [{ "name": "Old", "description": "", "pinned": true,
            "track_paths": ["/music/a.flac", "/music/b.flac", "/music/a.flac"] }],
    });
    let file = dir.path("profile.json");
    std::fs::write(&file, profile.to_string()).unwrap();

    let preview = inspect_backup_file(&db, file.clone()).await.unwrap();
    assert_eq!(preview.app_version, "2.5.0");
    assert_eq!((preview.songs_total, preview.songs_matched), (2, 0));

    let summary = restore_backup_file(
        &db,
        &data,
        file,
        BTreeSet::from([BackupPart::Themes, BackupPart::Playlists]),
        RestoreMode::Add,
    )
    .await
    .unwrap();
    assert_eq!(summary.songs_waiting, 2);
    let restored = db.get_theme("mine").await.unwrap().unwrap();
    assert!(restored.background_ref.unwrap().contains("/bg/"));
    assert!(db.list_playlists().await.unwrap()[0].pinned);

    let single = dir.path("theme.json");
    std::fs::write(&single, theme.to_string()).unwrap();
    let preview = inspect_backup_file(&db, single).await.unwrap();
    assert_eq!(preview.parts.len(), 1);
    assert_eq!(preview.parts[0].part, BackupPart::Themes);
}

/// A new setting must be sorted into `setting_class.rs`, or backups silently lack it.
#[test]
fn every_setting_the_interface_uses_is_classified() {
    let source = include_str!("../../src/api/settings.ts");
    let list = source
        .split_once("export const SETTING_KEYS = [")
        .and_then(|(_, rest)| rest.split_once(']'))
        .map(|(list, _)| list)
        .unwrap();
    let keys: Vec<&str> = list.split('\'').skip(1).step_by(2).collect();
    assert!(keys.len() > 40);
    for key in keys {
        assert!(setting_class(key).is_some(), "{key} has no class");
    }
}
