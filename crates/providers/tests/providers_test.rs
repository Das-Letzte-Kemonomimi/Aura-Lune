use providers::model::{
    CatalogItemKind, ProviderAuthStatus, ResolvedStream, build_logical_uri,
    build_provider_cover_url, parse_logical_uri,
};
use providers::shared::{
    ProviderHttp, StreamUrlCache, now_epoch_ms, parse_duration_text_ms, validate_self_hosted_url,
};
use providers::{
    DEFAULT_PROVIDER_ID, JellyfinConfig, JellyfinProvider, MusicProvider, NavidromeConfig,
    NavidromeProvider, ProviderRegistry, YouTubeConfig, YouTubeMusicProvider,
};

#[test]
fn registry_defaults_to_youtube_guest_and_lists_self_hosted_providers() {
    let registry = ProviderRegistry::with_browse_cache(
        YouTubeConfig::default(),
        NavidromeConfig::default(),
        JellyfinConfig::default(),
        None,
        false,
    );
    let all = ["youtube", "navidrome", "jellyfin"].map(str::to_string);
    let statuses = registry.list_statuses_with_enabled(DEFAULT_PROVIDER_ID, &all);
    assert_eq!(statuses.len(), 3);
    assert_eq!(statuses[0].id, "youtube");
    assert!(statuses[0].is_default);
    assert!(statuses[0].is_active);
    assert!(matches!(
        statuses[0].auth_status,
        ProviderAuthStatus::Guest { .. }
    ));
    assert_eq!(statuses[1].id, "navidrome");
    assert!(!statuses[1].is_default);
    assert!(!statuses[1].is_active);
    assert_eq!(statuses[1].auth_status, ProviderAuthStatus::SignedOut);
    assert_eq!(statuses[2].id, "jellyfin");
    assert_eq!(statuses[2].auth_status, ProviderAuthStatus::SignedOut);

    let enabled_only_nav = vec!["navidrome".to_string()];
    let filtered = registry.list_statuses_with_enabled("youtube", &enabled_only_nav);
    assert!(!filtered[0].is_enabled);
    assert!(!filtered[0].is_active);
    assert!(filtered[1].is_enabled);
    assert!(filtered[1].is_active);
    assert!(!filtered[2].is_enabled);

    let none_enabled = registry.list_statuses_with_enabled("youtube", &[]);
    assert!(none_enabled.iter().all(|s| !s.is_enabled && !s.is_active));
}

#[test]
fn logical_uri_round_trips_special_ids() {
    let uri = build_logical_uri("navidrome", CatalogItemKind::Track, "song/123?a=b&c=d");
    assert!(uri.starts_with("auralune-provider://navidrome/track/"));
    let (provider, kind, ext_id) = parse_logical_uri(&uri).expect("should parse logical URI");
    assert_eq!(provider, "navidrome");
    assert_eq!(kind, CatalogItemKind::Track);
    assert_eq!(ext_id, "song/123?a=b&c=d");
}

#[test]
fn provider_cover_url_uses_auralune_media_scheme() {
    let url = build_provider_cover_url("navidrome", "al-42/cover");
    assert_eq!(
        url,
        format!(
            "{}/navidrome/al-42%2Fcover",
            providers::PROVIDER_COVER_URL_PREFIX
        )
    );
}

#[test]
fn self_hosted_url_validation_allows_lan_http_and_rejects_userinfo() {
    assert_eq!(
        validate_self_hosted_url("http://192.168.1.50:4533/").unwrap(),
        "http://192.168.1.50:4533"
    );
    assert_eq!(
        validate_self_hosted_url("https://music.example.com/navidrome/").unwrap(),
        "https://music.example.com/navidrome"
    );
    assert!(validate_self_hosted_url("ftp://nas.local:21").is_err());
    assert!(validate_self_hosted_url("http://user:pass@localhost:4533").is_err());
    assert!(validate_self_hosted_url("").is_err());
}

#[test]
fn stream_url_cache_respects_expiry_buffer() {
    let cache = StreamUrlCache::new();
    let now = now_epoch_ms();

    cache.insert(
        "fresh".to_string(),
        ResolvedStream {
            url: "https://example.com/fresh".to_string(),
            expires_at_epoch_ms: Some(now + 300_000),
            ..Default::default()
        },
    );
    assert!(cache.get("fresh").is_some());

    cache.insert(
        "expiring".to_string(),
        ResolvedStream {
            url: "https://example.com/expiring".to_string(),
            expires_at_epoch_ms: Some(now + 30_000),
            ..Default::default()
        },
    );
    assert!(cache.get("expiring").is_none());
}

#[test]
fn duration_text_parses_mm_ss_and_hh_mm_ss() {
    assert_eq!(parse_duration_text_ms("3:45"), Some(225_000));
    assert_eq!(parse_duration_text_ms("1:02:03"), Some(3_723_000));
    assert_eq!(parse_duration_text_ms("invalid"), None);
}

#[tokio::test]
async fn youtube_invalidate_stream_clears_cache_and_switches_to_fallback_client() {
    use async_trait::async_trait;
    use providers::provider::MusicProvider;
    use providers::youtube::YtDlpRunner;
    use providers::{ProviderError, YouTubeMusicProvider};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};

    struct MockRunner {
        saw_fallback: Arc<AtomicBool>,
    }

    #[async_trait]
    impl YtDlpRunner for MockRunner {
        async fn resolve_audio_stream(
            &self,
            request: &providers::youtube::YtDlpRequest<'_>,
        ) -> Result<ResolvedStream, ProviderError> {
            let use_fallback_client = request.use_fallback_client;
            self.saw_fallback
                .store(use_fallback_client, Ordering::SeqCst);
            Ok(ResolvedStream {
                url: if use_fallback_client {
                    "https://example.com/fallback".to_string()
                } else {
                    "https://example.com/primary".to_string()
                },
                headers: vec![("User-Agent".to_string(), "MockUA/1.0".to_string())],
                ..Default::default()
            })
        }
    }

    let saw_fallback = Arc::new(AtomicBool::new(false));
    let provider = YouTubeMusicProvider::new(YouTubeConfig {
        stream_cache_dir: Some(std::env::temp_dir().join("auralune-test-ytdlp-cache")),
        ytdlp_runner: Some(Arc::new(MockRunner {
            saw_fallback: Arc::clone(&saw_fallback),
        })),
        ..Default::default()
    });

    let first = provider
        .resolve_stream(CatalogItemKind::Track, "vid42")
        .await
        .unwrap();
    assert_eq!(first.url, "https://example.com/primary");
    assert!(!saw_fallback.load(Ordering::SeqCst));

    provider
        .invalidate_stream(CatalogItemKind::Track, "vid42")
        .await;
    let second = provider
        .resolve_stream(CatalogItemKind::Track, "vid42")
        .await
        .unwrap();
    assert_eq!(second.url, "https://example.com/fallback");
    assert!(saw_fallback.load(Ordering::SeqCst));
}

#[test]
fn detect_ytdlp_tool_limitation_reports_missing_tools() {
    use providers::youtube::detect_ytdlp_tool_limitation;

    let missing_all = detect_ytdlp_tool_limitation(false, false);
    assert!(
        missing_all
            .as_ref()
            .is_some_and(|l| l.summary.contains("yt-dlp") && l.summary.contains("External tools"))
    );

    let missing_js = detect_ytdlp_tool_limitation(true, false);
    assert!(missing_js
        .as_ref()
        .is_some_and(|l| l.summary.contains("JavaScript runtime") && l.summary.contains("Deno")));

    assert!(detect_ytdlp_tool_limitation(true, true).is_none());
}

#[tokio::test]
async fn youtube_clear_stream_cache_removes_cached_files_and_returns_bytes() {
    use providers::provider::MusicProvider;
    use providers::youtube::{YouTubeConfig, YouTubeMusicProvider};

    let cache_dir = std::env::temp_dir().join(format!(
        "auralune_clear_cache_test_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let _ = std::fs::remove_dir_all(&cache_dir);
    std::fs::create_dir_all(&cache_dir).unwrap();
    let sample_file = cache_dir.join("vid1.webm");
    std::fs::write(&sample_file, vec![0_u8; 8192]).unwrap();

    let provider = YouTubeMusicProvider::new(YouTubeConfig {
        stream_cache_dir: Some(cache_dir.clone()),
        ..Default::default()
    });
    let freed = provider.clear_stream_cache().await.unwrap();
    assert_eq!(freed, 8192);
    assert!(!sample_file.exists());
    let _ = std::fs::remove_dir_all(&cache_dir);
}

#[test]
fn format_provider_quality_label_builds_compact_pills() {
    use providers::format_provider_quality_label;

    assert_eq!(
        format_provider_quality_label("youtube", Some("OPUS"), Some(160), Some(48000)),
        "YT - OPUS 160kbps 48kHz"
    );
    assert_eq!(
        format_provider_quality_label("youtube", Some("OPUS"), Some(256), Some(48000)),
        "YT - OPUS 256kbps 48kHz · Premium"
    );
    assert_eq!(
        format_provider_quality_label("youtube", Some("AAC"), Some(129), Some(44100)),
        "YT - AAC 129kbps 44.1kHz"
    );
    assert_eq!(
        format_provider_quality_label("navidrome", Some("FLAC"), Some(900), Some(44100)),
        "ND - FLAC 900kbps 44.1kHz"
    );
    assert_eq!(
        format_provider_quality_label("navidrome", Some("FLAC"), None, Some(44100)),
        "ND - FLAC 44.1kHz"
    );
    assert_eq!(
        format_provider_quality_label("jellyfin", None, None, None),
        "JF - STREAM"
    );
}

#[test]
fn lru_cache_budget_prunes_oldest_audio_files_and_sidecars() {
    use providers::youtube::cache::{
        CachedProviderSidecar, cached_dir_stats, prune_audio_cache_to_budget, write_sidecar_meta,
    };

    let dir = std::env::temp_dir().join(format!(
        "auralune_lru_budget_test_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let old_file = dir.join("old1.webm");
    std::fs::write(&old_file, vec![1_u8; 6000]).unwrap();
    write_sidecar_meta(
        &dir,
        "old1",
        &CachedProviderSidecar {
            title: Some("Old Track".into()),
            ..Default::default()
        },
    );
    std::thread::sleep(std::time::Duration::from_millis(20));

    let new_file = dir.join("new1.webm");
    std::fs::write(&new_file, vec![2_u8; 6000]).unwrap();
    write_sidecar_meta(
        &dir,
        "new1",
        &CachedProviderSidecar {
            title: Some("New Track".into()),
            ..Default::default()
        },
    );

    let (count_before, bytes_before) = cached_dir_stats(&dir);
    assert_eq!(count_before, 2);
    assert!(bytes_before >= 12000);

    let freed = prune_audio_cache_to_budget(&dir, &[], 7000);
    assert_eq!(freed, 6000);
    assert!(!old_file.exists());
    assert!(!dir.join("old1.meta.json").exists());
    assert!(new_file.exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn sanitize_cache_id_preserves_short_ids_and_avoids_collisions() {
    use providers::youtube::cache::sanitize_cache_id;

    assert_eq!(sanitize_cache_id("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert_ne!(sanitize_cache_id("a/b"), sanitize_cache_id("a?b"));
    assert_ne!(sanitize_cache_id("ab"), sanitize_cache_id("a/b"));

    let long_a = format!("{}_alpha", "x".repeat(70));
    let long_b = format!("{}_beta", "x".repeat(70));
    assert_ne!(sanitize_cache_id(&long_a), sanitize_cache_id(&long_b));
}

#[test]
fn lru_cache_budget_zero_prunes_orphaned_sidecars_and_waveforms() {
    use providers::youtube::cache::{
        CachedProviderSidecar, prune_audio_cache_to_budget, write_sidecar_meta,
    };

    let dir = std::env::temp_dir().join(format!(
        "auralune_lru_orphan_test_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    write_sidecar_meta(
        &dir,
        "orphan1",
        &CachedProviderSidecar {
            title: Some("Orphan".into()),
            ..Default::default()
        },
    );
    let orphan_wave = dir.join("orphan1.wave.json");
    std::fs::write(&orphan_wave, b"{}").unwrap();

    prune_audio_cache_to_budget(&dir, &[], 0);
    assert!(!dir.join("orphan1.meta.json").exists());
    assert!(!orphan_wave.exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn browse_disk_cache_persists_categories_covers_and_isolates_scopes() {
    use providers::BrowseCategory;
    use providers::browse_cache::{ProviderBrowseCache, browse_cache_file, compute_scope_hash};
    use providers::youtube::cache::is_audio_cache_filename;
    use std::collections::HashMap;

    let dir = std::env::temp_dir().join(format!(
        "auralune_browse_cache_test_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    assert!(!is_audio_cache_filename("browse_youtube.json"));

    let scope_a = compute_scope_hash(&["youtube", "guest"]);
    let scope_b = compute_scope_hash(&["youtube", "user@example.com"]);
    let cache_a = ProviderBrowseCache::new(Some(&dir), "youtube", scope_a.clone(), true);

    let cats = vec![BrowseCategory {
        id: "jpop".to_string(),
        provider_id: "youtube".to_string(),
        title: "J-Pop".to_string(),
        params: Some("p-jpop".to_string()),
        cover_url: None,
        section: Some("Genres".to_string()),
        accent_color: None,
    }];
    cache_a.save_categories(&cats);
    let cover_url = format!(
        "{}/youtube/https%3A%2F%2Fimg.example%2Fjpop.jpg",
        providers::PROVIDER_COVER_URL_PREFIX
    );
    cache_a.save_category_covers(&HashMap::from([("jpop".to_string(), cover_url.clone())]));

    let reopened = ProviderBrowseCache::new(Some(&dir), "youtube", scope_a, true);
    let loaded = reopened.load_fresh_categories().expect("fresh categories");
    assert_eq!(loaded.len(), 1);
    assert_eq!(loaded[0].cover_url.as_deref(), Some(cover_url.as_str()));

    let different_scope = ProviderBrowseCache::new(Some(&dir), "youtube", scope_b, true);
    assert!(different_scope.load_fresh_categories().is_none());

    reopened.clear();
    assert!(!browse_cache_file(&dir, "youtube").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn proxy_cover_url_if_remote_routes_external_urls_through_auralune_media() {
    use providers::shared::proxy_cover_url_if_remote;

    let proxied =
        proxy_cover_url_if_remote("youtube", Some("https://img.example/cat.jpg".to_string()))
            .expect("proxied URL");
    assert!(proxied.starts_with(&format!(
        "{}/youtube/",
        providers::PROVIDER_COVER_URL_PREFIX
    )));
    assert_eq!(
        proxy_cover_url_if_remote("youtube", Some(proxied.clone())).as_deref(),
        Some(proxied.as_str())
    );
    assert_eq!(proxy_cover_url_if_remote("youtube", None), None);
}

#[test]
fn dir_file_stats_and_prune_files_to_budget_evicts_oldest_covers() {
    use providers::youtube::cache::{dir_file_stats, prune_files_to_budget};

    let dir = std::env::temp_dir().join(format!(
        "auralune_cover_prune_test_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let old_cov = dir.join("old.jpg");
    std::fs::write(&old_cov, vec![1_u8; 4000]).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(20));
    let new_cov = dir.join("new.jpg");
    std::fs::write(&new_cov, vec![2_u8; 4000]).unwrap();
    std::fs::write(dir.join("in_flight.jpg.tmp.1"), vec![3_u8; 4000]).unwrap();

    let (count, bytes) = dir_file_stats(&dir);
    assert_eq!(count, 2);
    assert_eq!(bytes, 8000);

    let freed = prune_files_to_budget(&dir, None, 5000);
    assert_eq!(freed, 4000);
    assert!(!old_cov.exists());
    assert!(new_cov.exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn classify_ytdlp_error_distinguishes_auth_and_extraction_errors() {
    use providers::ProviderError;
    use providers::youtube::classify_ytdlp_error;

    let bot = classify_ytdlp_error("ERROR: Sign in to confirm you're not a bot.");
    assert!(matches!(bot, ProviderError::Auth(_)));

    let sig = classify_ytdlp_error("ERROR: nsig extraction failed: some players may fail");
    assert!(matches!(sig, ProviderError::Network(_)));
    assert!(sig.to_string().contains("External tools"));

    let no_js = classify_ytdlp_error(
        "WARNING: [youtube] No supported JavaScript runtime could be found.\nERROR: Requested format is not available",
    );
    assert!(no_js.to_string().contains("install Deno"));
}

#[tokio::test]
async fn youtube_resolve_stream_serves_disk_cache_without_invoking_runner() {
    use providers::youtube::{YouTubeConfig, YouTubeMusicProvider, YtDlpRunner};
    use providers::{MusicProvider, ProviderError};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct CountingRunner(Arc<AtomicUsize>);
    #[async_trait::async_trait]
    impl YtDlpRunner for CountingRunner {
        async fn resolve_audio_stream(
            &self,
            _request: &providers::youtube::YtDlpRequest<'_>,
        ) -> Result<ResolvedStream, ProviderError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Err(ProviderError::Internal("should not be called".into()))
        }
    }

    let dir = std::env::temp_dir().join(format!(
        "auralune_disk_cache_hit_test_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let cached_file = dir.join("diskhit11.webm");
    std::fs::write(&cached_file, vec![0x55_u8; 8192]).unwrap();

    let calls = Arc::new(AtomicUsize::new(0));
    let provider = YouTubeMusicProvider::new(YouTubeConfig {
        stream_cache_dir: Some(dir.clone()),
        ytdlp_runner: Some(Arc::new(CountingRunner(Arc::clone(&calls)))),
        ..Default::default()
    });

    let stream = provider
        .resolve_stream(CatalogItemKind::Track, "diskhit11")
        .await
        .expect("cached disk file should resolve");
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    assert_eq!(stream.local_path.as_deref(), cached_file.to_str());
    assert_eq!(stream.mime_type.as_deref(), Some("audio/webm"));

    let _ = std::fs::remove_dir_all(&dir);
}

/// Runner that fails every primary-client run with `primary_error` and records each run's
/// `use_fallback_client` flag.
struct ScriptedRunner {
    calls: std::sync::Mutex<Vec<bool>>,
    primary_error: fn() -> providers::ProviderError,
}

#[async_trait::async_trait]
impl providers::youtube::YtDlpRunner for ScriptedRunner {
    async fn resolve_audio_stream(
        &self,
        request: &providers::youtube::YtDlpRequest<'_>,
    ) -> Result<ResolvedStream, providers::ProviderError> {
        let use_fallback_client = request.use_fallback_client;
        self.calls.lock().unwrap().push(use_fallback_client);
        if !use_fallback_client {
            return Err((self.primary_error)());
        }
        Ok(ResolvedStream {
            url: "https://example.com/default-clients".to_string(),
            ..Default::default()
        })
    }
}

fn scripted_provider(
    name: &str,
    primary_error: fn() -> providers::ProviderError,
) -> (YouTubeMusicProvider, std::sync::Arc<ScriptedRunner>) {
    let runner = std::sync::Arc::new(ScriptedRunner {
        calls: std::sync::Mutex::new(Vec::new()),
        primary_error,
    });
    let provider = YouTubeMusicProvider::new(YouTubeConfig {
        stream_cache_dir: Some(std::env::temp_dir().join(format!("auralune-test-retry-{name}"))),
        ytdlp_runner: Some(runner.clone()),
        ..Default::default()
    });
    (provider, runner)
}

#[test]
fn only_client_specific_failures_are_retried_with_default_clients() {
    use providers::ProviderError;
    use providers::youtube::{classify_ytdlp_error, should_retry_with_default_client};

    let format = classify_ytdlp_error("ERROR: [youtube] abc: Requested format is not available");
    assert!(should_retry_with_default_client(&format));
    let forbidden = classify_ytdlp_error("ERROR: unable to download video data: HTTP Error 403");
    assert!(should_retry_with_default_client(&forbidden));
    assert!(should_retry_with_default_client(&ProviderError::NotFound(
        "no file".into()
    )));

    let bot_check = classify_ytdlp_error("ERROR: Sign in to confirm you're not a bot");
    assert!(!should_retry_with_default_client(&bot_check));
    assert!(!should_retry_with_default_client(
        &ProviderError::ToolMissing("yt-dlp is not installed".into())
    ));
    assert!(!should_retry_with_default_client(&ProviderError::Network(
        "yt-dlp audio download timed out.".into()
    )));
    assert!(!should_retry_with_default_client(&ProviderError::Internal(
        "Failed to start yt-dlp".into()
    )));
}

#[tokio::test]
async fn youtube_retries_a_failed_primary_client_with_default_clients() {
    use providers::MusicProvider;

    let (provider, runner) = scripted_provider("format", || {
        providers::ProviderError::Network("yt-dlp download failed: format".into())
    });
    let stream = provider
        .resolve_stream(CatalogItemKind::Track, "retry-format")
        .await
        .expect("default clients should succeed");
    assert_eq!(stream.url, "https://example.com/default-clients");
    assert_eq!(*runner.calls.lock().unwrap(), vec![false, true]);
}

#[tokio::test]
async fn youtube_does_not_retry_sign_in_failures() {
    use providers::{MusicProvider, ProviderError};

    let (provider, runner) =
        scripted_provider("auth", || ProviderError::Auth("Sign in to confirm".into()));
    let err = provider
        .resolve_stream(CatalogItemKind::Track, "retry-auth")
        .await
        .expect_err("a sign-in failure is final");
    assert!(matches!(err, ProviderError::Auth(_)));
    assert_eq!(*runner.calls.lock().unwrap(), vec![false]);
}

#[tokio::test]
async fn youtube_skips_the_primary_client_after_repeated_failures() {
    use providers::MusicProvider;

    let (provider, runner) = scripted_provider("repeat", || {
        providers::ProviderError::NotFound("no file".into())
    });
    for id in ["repeat-a", "repeat-b", "repeat-c"] {
        provider
            .resolve_stream(CatalogItemKind::Track, id)
            .await
            .unwrap();
    }
    runner.calls.lock().unwrap().clear();

    provider
        .resolve_stream(CatalogItemKind::Track, "repeat-d")
        .await
        .unwrap();
    assert_eq!(*runner.calls.lock().unwrap(), vec![true]);

    provider.clear_stream_cache().await.unwrap();
    runner.calls.lock().unwrap().clear();
    provider
        .resolve_stream(CatalogItemKind::Track, "repeat-e")
        .await
        .unwrap();
    assert_eq!(*runner.calls.lock().unwrap(), vec![false, true]);
}

#[test]
fn stream_quality_parses_settings_and_builds_format_sort() {
    use providers::youtube::StreamQuality;

    assert_eq!(
        StreamQuality::from_setting("balanced"),
        StreamQuality::Balanced
    );
    assert_eq!(
        StreamQuality::from_setting("data_saver"),
        StreamQuality::DataSaver
    );
    assert_eq!(StreamQuality::from_setting("best"), StreamQuality::Best);
    assert_eq!(StreamQuality::from_setting("garbage"), StreamQuality::Best);
    for quality in [
        StreamQuality::Best,
        StreamQuality::Balanced,
        StreamQuality::DataSaver,
    ] {
        assert_eq!(StreamQuality::from_setting(quality.as_str()), quality);
    }

    assert_eq!(StreamQuality::Best.format_sort(), "acodec:opus,abr");
    assert_eq!(StreamQuality::Balanced.format_sort(), "acodec:opus,abr:160");
    assert_eq!(StreamQuality::DataSaver.format_sort(), "acodec:opus,abr:70");
    assert!(providers::youtube::YTDLP_AUDIO_FORMAT.contains("[format_id!*=drc]"));

    assert!(StreamQuality::Best.satisfies(StreamQuality::DataSaver));
    assert!(StreamQuality::Balanced.satisfies(StreamQuality::Balanced));
    assert!(!StreamQuality::DataSaver.satisfies(StreamQuality::Balanced));
    assert!(!StreamQuality::Balanced.satisfies(StreamQuality::Best));
}

#[test]
fn cached_stream_is_reused_only_at_the_requested_quality_or_better() {
    use providers::youtube::{
        CachedProviderSidecar, StreamQuality, resolve_cached_local_stream, write_sidecar_meta,
    };

    let dir =
        std::env::temp_dir().join(format!("auralune_quality_tier_test_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("tiered1.webm"), vec![0x55_u8; 4096]).unwrap();

    // No sidecar tier (a file from before tiers): counts as Best.
    assert!(resolve_cached_local_stream(&dir, "tiered1", StreamQuality::Best).is_some());

    write_sidecar_meta(
        &dir,
        "tiered1",
        &CachedProviderSidecar {
            quality: Some(StreamQuality::Balanced),
            track_gain_db: Some(-6.5),
            track_peak: Some(0.98),
            ..Default::default()
        },
    );
    let balanced = resolve_cached_local_stream(&dir, "tiered1", StreamQuality::Balanced)
        .expect("same tier is reused");
    assert_eq!(balanced.replaygain_track_gain_db, Some(-6.5));
    assert_eq!(balanced.replaygain_track_peak, Some(0.98));
    assert!(resolve_cached_local_stream(&dir, "tiered1", StreamQuality::DataSaver).is_some());
    assert!(resolve_cached_local_stream(&dir, "tiered1", StreamQuality::Best).is_none());

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_file_downloaded_by_the_fallback_client_is_not_downloaded_again() {
    use async_trait::async_trait;
    use providers::provider::MusicProvider;
    use providers::youtube::{YtDlpRequest, YtDlpRunner};
    use providers::{ProviderError, YouTubeMusicProvider};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct Downloads(Arc<AtomicUsize>);

    #[async_trait]
    impl YtDlpRunner for Downloads {
        async fn resolve_audio_stream(
            &self,
            request: &YtDlpRequest<'_>,
        ) -> Result<ResolvedStream, ProviderError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            let path = request.cache_dir.join(format!("{}.webm", request.video_id));
            std::fs::write(&path, vec![1u8; 8192]).unwrap();
            Ok(ResolvedStream {
                url: reqwest::Url::from_file_path(&path).unwrap().to_string(),
                local_path: Some(path.to_string_lossy().into_owned()),
                ..Default::default()
            })
        }
    }

    let dir = std::env::temp_dir().join(format!("auralune_yt_fallback_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let downloads = Arc::new(AtomicUsize::new(0));
    let provider = YouTubeMusicProvider::new(YouTubeConfig {
        stream_cache_dir: Some(dir.clone()),
        // Without the memory cache, as after its entries expire.
        cache_enabled: false,
        ytdlp_runner: Some(Arc::new(Downloads(Arc::clone(&downloads)))),
        ..Default::default()
    });

    // A stream that failed to play: its file is gone and the video needs the fallback client.
    provider
        .invalidate_stream(CatalogItemKind::Track, "vid43")
        .await;
    for _ in 0..2 {
        provider
            .resolve_stream(CatalogItemKind::Track, "vid43")
            .await
            .unwrap();
    }

    assert_eq!(downloads.load(Ordering::SeqCst), 1);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Navidrome and Jellyfin often run on this computer or in the home network.
#[tokio::test]
async fn self_hosted_client_reaches_localhost_by_name() {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let _ = stream.read(&mut [0u8; 2048]);
        let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
    });
    let http = ProviderHttp::new_direct(std::time::Duration::from_secs(5));
    let request = http
        .client()
        .unwrap()
        .get(format!("http://localhost:{port}/rest/ping"));
    assert!(http.send(request).await.unwrap().status().is_success());
}

#[test]
fn an_origin_scope_names_the_server_and_not_the_account() {
    let navidrome = |server_url: &str, username: &str| {
        NavidromeProvider::new(NavidromeConfig {
            server_url: server_url.to_string(),
            username: username.to_string(),
            password: "secret".to_string(),
        })
        .origin_scope()
    };
    let scope = navidrome("http://nas.local:4533/music", "anna");
    assert_eq!(scope.len(), 16);
    // Another spelling of the address, and another account.
    for (url, user) in [
        (" HTTP://NAS.local:4533/music/ ", "anna"),
        ("http://nas.local:4533/music", "ben"),
    ] {
        assert_eq!(navidrome(url, user), scope, "{url} {user}");
    }
    for other in [
        "http://nas.local:4534/music",
        "http://nas.local:4533/Music",
        "http://other.local:4533/music",
    ] {
        assert_ne!(navidrome(other, "anna"), scope, "{other}");
    }

    let jellyfin = |user_id: &str, access_token: &str| {
        JellyfinProvider::new(JellyfinConfig {
            server_url: "http://nas.local:4533/music".to_string(),
            username: "anna".to_string(),
            user_id: user_id.to_string(),
            access_token: access_token.to_string(),
            ..Default::default()
        })
        .origin_scope()
    };
    assert_eq!(jellyfin("u1", "t1"), jellyfin("u2", "t2"));
    assert_ne!(jellyfin("u1", "t1"), scope);
    // Stored with downloads, so a later version has to make the same one.
    assert_eq!(scope, "0eda457cca5c9660");

    let youtube = YouTubeMusicProvider::new(YouTubeConfig::default());
    assert_eq!(youtube.origin_scope(), "");
}

#[test]
fn original_cover_url_unwraps_app_addresses_of_every_system() {
    use providers::shared::original_cover_url;

    let real = "https://i.ytimg.com/vi/abc/hq720.jpg?sqp=x&rs=y";
    assert_eq!(original_cover_url(real).as_deref(), Some(real));
    assert_eq!(original_cover_url("  "), None);
    for origin in [
        "auralune-media://localhost",
        "https://auralune-media.localhost",
    ] {
        let wrapped = format!(
            "{origin}/provider-cover/youtube/{}",
            providers::encode_uri_segment(real)
        );
        assert_eq!(original_cover_url(&wrapped).as_deref(), Some(real));
        // Only an id: it names the app's own copy, so there is no original in it.
        let own = format!("{origin}/provider-cover/youtube/abc");
        assert_eq!(original_cover_url(&own), None);
        // An app address inside an app address is no original either.
        let nested = format!(
            "{origin}/provider-cover/youtube/{}",
            providers::encode_uri_segment(&own)
        );
        assert_eq!(original_cover_url(&nested), None);
    }
}
