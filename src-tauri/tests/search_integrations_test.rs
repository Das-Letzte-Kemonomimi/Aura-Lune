use auralune_desktop::commands::integrations::search::auth_browser::{
    create_private_netscape_temp_file, filter_youtube_netscape_cookies,
    map_desktop_entry_to_ytdlp_browser_with_home,
};
use auralune_desktop::commands::integrations::search::secrets::{
    delete_provider_secret_sync, hydrate_and_migrate_provider_secrets, private_secrets_file,
    store_provider_secret_sync,
};
use auralune_desktop::commands::integrations::{
    build_provider_registry, pick_effective_active_provider, resolve_enabled_providers,
    youtube_cookies_file, NAVIDROME_PASS_KEY, NAVIDROME_URL_KEY, NAVIDROME_USER_KEY,
    SEARCH_ENABLED_PROVIDERS_KEY,
};
use auralune_desktop::media_protocol::{parse_media_route, MediaRoute};
use providers::ProviderAuthStatus;
use std::collections::HashMap;
use std::path::PathBuf;

#[test]
fn provider_registry_defaults_to_youtube_guest_from_empty_settings() {
    let settings = HashMap::new();
    let dir = PathBuf::from("/tmp/auralune_test_empty_providers");
    let registry = build_provider_registry(&settings, &dir);
    let statuses = registry.list_statuses("youtube");

    assert_eq!(statuses.len(), 3);
    assert_eq!(statuses[0].id, "youtube");
    assert!(statuses[0].is_default);
    assert!(statuses[0].is_active);
    assert!(matches!(
        statuses[0].auth_status,
        ProviderAuthStatus::Guest { .. }
    ));
    assert_eq!(statuses[1].id, "navidrome");
    assert_eq!(statuses[1].auth_status, ProviderAuthStatus::SignedOut);
    assert_eq!(statuses[2].id, "jellyfin");
    assert_eq!(statuses[2].auth_status, ProviderAuthStatus::SignedOut);
    assert_eq!(
        youtube_cookies_file(&dir),
        dir.join("providers").join("youtube").join("cookies.txt")
    );
}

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
    let dir = PathBuf::from("/tmp/auralune_test_enabled_providers");
    let mut settings = HashMap::new();
    let registry_default = build_provider_registry(&settings, &dir);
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
    let registry_nav = build_provider_registry(&settings, &dir);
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

    store_provider_secret_sync(&dir, "test_secret_key", "super-secret").unwrap();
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

    delete_provider_secret_sync(&dir, "test_secret_key").unwrap();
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
    hydrate_and_migrate_provider_secrets(&db, &dir, &mut settings, &secret_keys).await;

    assert_eq!(settings.get(&key).map(String::as_str), Some("legacy-pass"));
    assert_eq!(db.get_app_setting(&key).await.unwrap().as_deref(), Some(""));

    let _ = delete_provider_secret_sync(&dir, &key);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn provider_cache_stats_and_sidecars_include_covers_and_self_hosted_providers() {
    use auralune_desktop::commands::integrations::search::cache_meta::{
        compute_cache_stats_sync, prune_all_provider_caches_sync, read_any_sidecar_meta,
        remote_audio_cache_dir, write_any_sidecar_meta,
    };
    use auralune_desktop::media_protocol::provider_covers_dir;
    use providers::youtube::cache::CachedProviderSidecar;

    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("auralune_cache_stats_covers_test_{nanos}"));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(provider_covers_dir(&dir)).unwrap();
    std::fs::create_dir_all(remote_audio_cache_dir(&dir)).unwrap();

    write_any_sidecar_meta(
        &dir,
        "navidrome",
        "song-42",
        &CachedProviderSidecar {
            title: Some("Starlight".to_string()),
            codec: Some("FLAC".to_string()),
            sample_rate_hz: Some(44100),
            ..Default::default()
        },
    );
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
    use providers::youtube::{write_sidecar_meta, CachedYouTubeSidecar};
    use providers::ResolvedStream;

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
        &CachedYouTubeSidecar {
            track_gain_db: Some(-8.25),
            track_peak: Some(0.97),
            ..Default::default()
        },
    );
    assert_eq!(known_track_gain(&stream), Some((-8.25, Some(0.97))));

    let carried = ResolvedStream {
        replaygain_track_gain_db: Some(-3.0),
        ..stream.clone()
    };
    assert_eq!(known_track_gain(&carried), Some((-3.0, None)));

    let _ = std::fs::remove_dir_all(&dir);
}
