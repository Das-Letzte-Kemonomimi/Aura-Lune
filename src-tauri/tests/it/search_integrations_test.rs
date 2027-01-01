use auralune_desktop::commands::integrations::search::auth_browser::{
    create_private_netscape_temp_file, filter_youtube_netscape_cookies,
    map_desktop_entry_to_ytdlp_browser_with_home,
};
use auralune_desktop::commands::integrations::search::resolution::PlayingUri;
use auralune_desktop::commands::integrations::search::secrets::{
    delete_provider_secret_with_store, hydrate_and_migrate_provider_secrets, private_secrets_file,
    store_provider_secret_with_store,
};
use auralune_desktop::commands::integrations::{
    NAVIDROME_PASS_KEY, NAVIDROME_URL_KEY, NAVIDROME_USER_KEY, SEARCH_ENABLED_PROVIDERS_KEY,
    build_provider_registry, pick_effective_active_provider, resolve_enabled_providers,
    youtube_cookies_file,
};
use auralune_desktop::media_protocol::{MediaRoute, parse_media_route};
use auralune_desktop::platform::secrets::NoopSecretStore;
use std::collections::HashMap;

#[test]
fn media_protocol_parses_provider_cover_routes_and_rejects_traversal() {
    assert_eq!(
        parse_media_route("auralune-media://localhost/provider-cover/navidrome/al-1%2Fcover"),
        Some(MediaRoute::ProviderCover {
            provider_id: "navidrome".to_string(),
            cover_id: "al-1/cover".to_string(),
        })
    );
    assert_eq!(
        parse_media_route("auralune-media://localhost/provider-cover/navidrome/..%2Fsecret"),
        None
    );
    assert_eq!(
        parse_media_route("auralune-media://localhost/provider-cover/BAD_ID/123"),
        None
    );
}

#[test]
fn desktop_entry_mapping_supports_common_linux_browsers() {
    assert_eq!(
        map_desktop_entry_to_ytdlp_browser_with_home("chromium.desktop", None).as_deref(),
        Some("chromium")
    );
    assert_eq!(
        map_desktop_entry_to_ytdlp_browser_with_home("org.mozilla.firefox.desktop", None)
            .as_deref(),
        Some("firefox")
    );
    assert_eq!(
        map_desktop_entry_to_ytdlp_browser_with_home("google-chrome.desktop", None).as_deref(),
        Some("chrome")
    );
    assert_eq!(
        map_desktop_entry_to_ytdlp_browser_with_home("/usr/bin/brave-browser", None).as_deref(),
        Some("brave")
    );
    assert_eq!(
        map_desktop_entry_to_ytdlp_browser_with_home("unknown-browser.desktop", None),
        None
    );
}

#[test]
fn youtube_cookie_filter_strips_unrelated_domains_and_requires_session_keys() {
    let dump = "\
# Netscape HTTP Cookie File
.github.com\tTRUE\t/\tTRUE\t2147483647\tuser_session\tsecret-gh
.evil-youtube.com\tTRUE\t/\tTRUE\t2147483647\tSAPISID\tevil-sapisid
.youtube.com\tTRUE\t/\tTRUE\t2147483647\tSAPISID\tyt-sapisid
.google.com\tTRUE\t/\tTRUE\t2147483647\t__Secure-3PSID\tyt-sid
";
    let filtered = filter_youtube_netscape_cookies(dump).expect("valid YouTube cookies");
    assert!(!filtered.contains("github.com"));
    assert!(!filtered.contains("evil-youtube.com"));
    assert!(filtered.contains(".youtube.com\tTRUE\t/\tTRUE\t2147483647\tSAPISID\tyt-sapisid"));
    assert!(filtered.contains(".google.com\tTRUE\t/\tTRUE\t2147483647\t__Secure-3PSID\tyt-sid"));

    let missing_sid = ".youtube.com\tTRUE\t/\tTRUE\t2147483647\tSAPISID\tonly-sapisid\n";
    assert!(filter_youtube_netscape_cookies(missing_sid).is_none());

    let google_only = ".google.com\tTRUE\t/\tTRUE\t2147483647\tSAPISID\tgoogle-only\n.google.com\tTRUE\t/\tTRUE\t2147483647\tSID\tgoogle-sid\n";
    assert!(filter_youtube_netscape_cookies(google_only).is_none());
}

#[test]
fn enabled_providers_resolution_defaults_and_respects_saved_list() {
    let dir = std::env::temp_dir().join("auralune_test_enabled_providers");
    assert_eq!(
        youtube_cookies_file(&dir),
        dir.join("providers").join("youtube").join("cookies.txt")
    );
    let mut settings = HashMap::new();
    let registry_default = build_provider_registry(&settings, &dir, None, PlayingUri::default());
    assert_eq!(
        resolve_enabled_providers(&settings, &registry_default),
        vec!["youtube"]
    );

    settings.insert(
        NAVIDROME_URL_KEY.to_string(),
        "https://music.example.com".to_string(),
    );
    settings.insert(NAVIDROME_USER_KEY.to_string(), "alice".to_string());
    settings.insert(NAVIDROME_PASS_KEY.to_string(), "secret".to_string());
    let registry_nav = build_provider_registry(&settings, &dir, None, PlayingUri::default());
    assert_eq!(
        resolve_enabled_providers(&settings, &registry_nav),
        vec!["youtube", "navidrome"]
    );

    settings.insert(
        SEARCH_ENABLED_PROVIDERS_KEY.to_string(),
        r#"["jellyfin"]"#.to_string(),
    );
    assert_eq!(
        resolve_enabled_providers(&settings, &registry_nav),
        vec!["jellyfin"]
    );
    assert_eq!(
        pick_effective_active_provider("youtube", &[String::from("jellyfin")]),
        "jellyfin"
    );
    assert_eq!(pick_effective_active_provider("youtube", &[]), "");
}

#[test]
fn provider_secret_store_writes_private_file_fallback_and_cleans_up() {
    let dir = std::env::temp_dir().join(format!(
        "auralune_secret_test_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    store_provider_secret_with_store(&NoopSecretStore, &dir, "test_secret_key", "super-secret")
        .unwrap();
    let secrets_path = private_secrets_file(&dir);
    if secrets_path.exists() {
        let content = std::fs::read_to_string(&secrets_path).unwrap();
        assert!(content.contains("super-secret"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&secrets_path)
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }
    }

    delete_provider_secret_with_store(&NoopSecretStore, &dir, "test_secret_key").unwrap();
    assert!(!secrets_path.exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn private_temp_cookie_file_starts_with_netscape_header_and_is_owner_only() {
    let dir = std::env::temp_dir().join(format!(
        "auralune_netscape_temp_test_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let _ = std::fs::remove_dir_all(&dir);

    let first = create_private_netscape_temp_file(&dir).unwrap();
    let second = create_private_netscape_temp_file(&dir).unwrap();
    assert_ne!(first, second);

    let content = std::fs::read_to_string(&first).unwrap();
    assert_eq!(content, "# Netscape HTTP Cookie File\n");

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&first).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn hydrate_and_migrate_provider_secrets_migrates_legacy_sqlite_value_and_scrubs_db() {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("auralune_hydrate_secrets_test_{nanos}"));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let key = format!("test_legacy_migrate_{nanos}");
    let db = storage::Database::new_in_memory().await.unwrap();
    db.set_app_setting(&key, "legacy-pass").await.unwrap();

    let mut settings = HashMap::from([(key.clone(), "legacy-pass".to_string())]);
    let secret_keys = [key.as_str()];
    hydrate_and_migrate_provider_secrets(&NoopSecretStore, &db, &dir, &mut settings, &secret_keys)
        .await;

    assert_eq!(settings.get(&key).map(String::as_str), Some("legacy-pass"));
    assert_eq!(db.get_app_setting(&key).await.unwrap().as_deref(), Some(""));

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn provider_cache_stats_and_sidecars_include_covers_and_self_hosted_providers() {
    use auralune_desktop::commands::integrations::search::cache_meta::{
        compute_cache_stats_sync, prune_all_provider_caches_sync, read_any_sidecar_meta,
        remote_audio_cache_dir, update_any_sidecar_meta,
    };
    use auralune_desktop::media_protocol::provider_covers_dir;

    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("auralune_cache_stats_covers_test_{nanos}"));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(provider_covers_dir(&dir)).unwrap();
    std::fs::create_dir_all(remote_audio_cache_dir(&dir)).unwrap();

    update_any_sidecar_meta(&dir, "navidrome", "song-42", |sidecar| {
        sidecar.codec = Some("FLAC".to_string());
    });
    let loaded = read_any_sidecar_meta(&dir, "navidrome", "song-42").expect("navidrome sidecar");
    assert_eq!(loaded.codec.as_deref(), Some("FLAC"));

    std::fs::write(provider_covers_dir(&dir).join("cov1.jpg"), vec![7_u8; 4096]).unwrap();
    let stats = compute_cache_stats_sync(&dir, true, 2048);
    assert_eq!(stats.cached_covers, 1);
    assert_eq!(stats.cover_bytes, 4096);
    assert!(stats.used_bytes >= 4096);

    prune_all_provider_caches_sync(&dir, 0);
    let after = compute_cache_stats_sync(&dir, false, 2048);
    assert_eq!(after.cached_covers, 0);
    assert_eq!(after.cover_bytes, 0);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_youtube_sidecar_never_keeps_the_address_of_the_app_itself() {
    use auralune_desktop::commands::integrations::search::cache_meta::{
        read_any_sidecar_meta, update_any_sidecar_meta,
    };

    let dir = std::env::temp_dir().join(format!(
        "auralune_sidecar_own_address_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    let cover_after = |provider_id: &str, cover_url: &str| {
        update_any_sidecar_meta(&dir, provider_id, "song1", |sidecar| {
            if sidecar.cover_url.is_none() {
                sidecar.cover_url = Some(cover_url.to_string());
            }
        });
        read_any_sidecar_meta(&dir, provider_id, "song1").and_then(|s| s.cover_url)
    };

    let own = providers::build_provider_cover_url("youtube", "song1");
    assert_eq!(cover_after("youtube", &own), None);
    // A search result carries the real address inside an app address.
    let real = "https://i.ytimg.com/vi/song1/hq720.jpg?sqp=x";
    let wrapped = providers::build_provider_cover_url("youtube", real);
    assert_eq!(cover_after("youtube", &wrapped).as_deref(), Some(real));

    // The cover of a server is only reachable through the app.
    let server = providers::build_provider_cover_url("navidrome", "song1");
    assert_eq!(cover_after("navidrome", &server), Some(server.clone()));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn windows_browser_progid_mapping_and_abe_hint() {
    use auralune_desktop::commands::integrations::search::auth_browser::{
        format_cookie_import_error, is_browser_cookie_encryption_error,
        map_windows_progid_to_ytdlp_browser,
    };

    assert_eq!(
        map_windows_progid_to_ytdlp_browser("ChromeHTML", None).as_deref(),
        Some("chrome")
    );
    assert_eq!(
        map_windows_progid_to_ytdlp_browser("MSEdgeHTM", None).as_deref(),
        Some("edge")
    );
    assert_eq!(
        map_windows_progid_to_ytdlp_browser("FirefoxURL-308046B0AF4A39CB", None).as_deref(),
        Some("firefox")
    );
    assert_eq!(
        map_windows_progid_to_ytdlp_browser("BraveHTML", None).as_deref(),
        Some("brave")
    );
    assert_eq!(
        map_windows_progid_to_ytdlp_browser("UnknownProgId", None),
        None
    );

    assert!(is_browser_cookie_encryption_error(
        "ERROR: Failed to decrypt with DPAPI"
    ));
    assert!(is_browser_cookie_encryption_error(
        "ERROR: Could not copy Chrome cookie database"
    ));
    assert!(!is_browser_cookie_encryption_error(
        "ERROR: no cookies found"
    ));

    let abe_msg = format_cookie_import_error("chrome", "ERROR: Failed to decrypt with DPAPI");
    assert!(abe_msg.contains("App-Bound Encryption"));
    assert!(abe_msg.contains("Firefox"));
}

#[tokio::test]
async fn hydrate_and_migrate_uses_secret_store_trait_and_scrubs_sqlite() {
    use auralune_desktop::platform::secrets::SecretStore;
    use std::sync::{Mutex, OnceLock};

    struct MockSecretStore(Mutex<HashMap<String, String>>);
    impl SecretStore for MockSecretStore {
        fn get(&self, key: &str) -> Option<String> {
            self.0.lock().unwrap().get(key).cloned()
        }
        fn set(&self, key: &str, value: &str) -> bool {
            self.0
                .lock()
                .unwrap()
                .insert(key.to_string(), value.to_string());
            true
        }
        fn delete(&self, key: &str) -> bool {
            self.0.lock().unwrap().remove(key);
            true
        }
    }

    static STORE: OnceLock<MockSecretStore> = OnceLock::new();
    let store = STORE.get_or_init(|| MockSecretStore(Mutex::new(HashMap::new())));

    let dir =
        std::env::temp_dir().join(format!("auralune_mock_secret_store_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let db = storage::Database::new_in_memory().await.unwrap();
    db.set_app_setting("navidrome_pass", "legacy-pw")
        .await
        .unwrap();
    let mut settings = HashMap::from([("navidrome_pass".to_string(), "legacy-pw".to_string())]);
    hydrate_and_migrate_provider_secrets(store, &db, &dir, &mut settings, &["navidrome_pass"])
        .await;

    assert_eq!(store.get("navidrome_pass").as_deref(), Some("legacy-pw"));
    assert_eq!(
        settings.get("navidrome_pass").map(String::as_str),
        Some("legacy-pw")
    );
    assert_eq!(
        db.get_app_setting("navidrome_pass")
            .await
            .unwrap()
            .as_deref(),
        Some("")
    );
    assert!(
        !private_secrets_file(&dir).exists(),
        "fallback file must not be created when OS store succeeds"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn provider_waveform_waits_only_for_the_playing_track_start() {
    use auralune_desktop::commands::waveform::provider_waveform_wait_ms;

    let uri = "auralune-provider://youtube/track/abc";
    assert_eq!(provider_waveform_wait_ms(Some(uri), 0, uri), Some(3_000));
    assert_eq!(
        provider_waveform_wait_ms(Some(uri), 1_200, uri),
        Some(1_800)
    );
    assert_eq!(provider_waveform_wait_ms(Some(uri), 3_000, uri), None);
    assert_eq!(
        provider_waveform_wait_ms(Some("auralune-provider://youtube/track/other"), 0, uri),
        None
    );
    assert_eq!(provider_waveform_wait_ms(None, 0, uri), None);
}

#[test]
fn provider_track_gain_comes_from_the_stream_or_the_cached_file_sidecar() {
    use auralune_desktop::commands::integrations::search::loudness::{
        known_track_gain, sidecar_location,
    };
    use providers::ResolvedStream;
    use providers::youtube::{CachedProviderSidecar, write_sidecar_meta};

    let dir = std::env::temp_dir().join(format!(
        "auralune_loudness_sidecar_test_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let audio = dir.join("loud42.webm");
    std::fs::write(&audio, [0u8; 16]).unwrap();

    assert_eq!(
        sidecar_location(&audio),
        Some((dir.clone(), "loud42".to_string()))
    );

    let stream = ResolvedStream {
        local_path: Some(audio.to_string_lossy().into_owned()),
        ..Default::default()
    };
    assert_eq!(known_track_gain(&stream), None);

    write_sidecar_meta(
        &dir,
        "loud42",
        &CachedProviderSidecar {
            track_gain_db: Some(-8.25),
            track_peak: Some(0.97),
            ..Default::default()
        },
    );
    assert_eq!(known_track_gain(&stream), Some((-8.25, Some(0.97))));

    let carried = ResolvedStream {
        replaygain_track_gain_db: Some(-3.0),
        ..stream
    };
    assert_eq!(known_track_gain(&carried), Some((-3.0, None)));

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_gain_and_the_names_of_a_track_saved_at_once_are_both_kept() {
    use auralune_desktop::commands::integrations::search::cache_meta::{
        read_any_sidecar_meta, update_any_sidecar_meta, update_sidecar, youtube_streams_dir,
    };
    use providers::youtube::cache::sidecar_meta_path;

    let dir = std::env::temp_dir().join(format!("auralune_sidecar_race_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(youtube_streams_dir(&dir)).unwrap();
    for round in 0..50 {
        let id = format!("song{round}");
        std::thread::scope(|threads| {
            threads.spawn(|| {
                update_any_sidecar_meta(&dir, "youtube", &id, |s| s.title = Some(id.clone()));
            });
            threads.spawn(|| {
                let path = sidecar_meta_path(&youtube_streams_dir(&dir), &id);
                update_sidecar(&path, |sidecar| sidecar.track_gain_db = Some(-3.0));
            });
        });
        let saved = read_any_sidecar_meta(&dir, "youtube", &id).unwrap();
        assert_eq!(saved.title, Some(id));
        assert_eq!(saved.track_gain_db, Some(-3.0));
    }
    let _ = std::fs::remove_dir_all(&dir);
}
