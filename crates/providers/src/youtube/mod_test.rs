use super::*;

#[test]
fn the_remembered_cover_urls_stay_within_their_limit() {
    let provider = YouTubeMusicProvider::new(YouTubeConfig::default());
    for i in 0..3000 {
        provider.remember_cover_url(&format!("video{i}"), "https://example.com/cover.jpg");
    }
    let known = provider.known_cover_urls.read().unwrap();
    assert!(known.len() <= 2048, "{}", known.len());
    assert!(known.contains_key("video2999"), "the newest one stays");
}

const APP_ADDRESSES: [&str; 2] = [
    "auralune-media://localhost/provider-cover/youtube/vid1",
    "https://auralune-media.localhost/provider-cover/youtube/vid1",
];

fn provider_with_sidecar(name: &str, cover_url: &str) -> (YouTubeMusicProvider, PathBuf) {
    let dir = std::env::temp_dir().join(format!(
        "auralune_youtube_cover_{name}_{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let json = json!({ "title": "Song", "artist": "Artist", "cover_url": cover_url });
    std::fs::write(cache::sidecar_meta_path(&dir, "vid1"), json.to_string()).unwrap();
    let provider = YouTubeMusicProvider::new(YouTubeConfig {
        stream_cache_dir: Some(dir.clone()),
        cache_enabled: true,
        ..Default::default()
    });
    (provider, dir)
}

#[tokio::test]
async fn a_sidecar_that_names_the_app_itself_falls_back_to_the_video_thumbnails() {
    for (i, own) in APP_ADDRESSES.iter().enumerate() {
        let (provider, dir) = provider_with_sidecar(&format!("own{i}"), own);
        assert_eq!(
            provider.cover_candidates("vid1").await,
            [
                "https://i.ytimg.com/vi/vid1/maxresdefault.jpg",
                "https://i.ytimg.com/vi/vid1/hqdefault.jpg",
            ]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[tokio::test]
async fn the_known_cover_comes_before_the_video_thumbnails() {
    let real = "https://i.ytimg.com/vi/vid1/hq720.jpg?sqp=x";
    let (provider, dir) = provider_with_sidecar("known", real);
    let candidates = provider.cover_candidates("vid1").await;
    assert_eq!(candidates.len(), 3);
    assert_eq!(candidates[0], real);
    // An address that was asked for itself has no stand-in.
    assert_eq!(provider.cover_candidates(real).await, [real]);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn looking_up_a_song_never_replaces_its_known_cover_with_the_app_address() {
    let real = "https://i.ytimg.com/vi/vid1/hq720.jpg";
    for (i, own) in APP_ADDRESSES.iter().enumerate() {
        let (provider, dir) = provider_with_sidecar(&format!("lookup{i}"), own);
        provider.remember_cover_url("vid1", real);
        provider.remember_cover_url("vid1", own);
        let item = provider
            .get_track_info(CatalogItemKind::Track, "vid1")
            .await
            .unwrap();
        assert_eq!(item.cover_url, None);
        assert_eq!(provider.cover_candidates("vid1").await[0], real);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
