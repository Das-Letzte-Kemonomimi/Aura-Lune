//! Another server gets nothing that was cached for the one before it.

use super::*;
use providers::{
    JellyfinConfig, JellyfinProvider, NavidromeConfig, NavidromeProvider, YouTubeConfig,
    YouTubeMusicProvider,
};
use std::sync::Arc;

const HOME: &str = "http://192.0.2.1:4533";
const WORK: &str = "http://192.0.2.2:4533";

/// The providers as they are while Navidrome is at `navidrome_url`; empty means signed out.
fn registry(navidrome_url: &str) -> ProviderRegistry {
    let mut registry = ProviderRegistry::new();
    registry.register(Arc::new(
        YouTubeMusicProvider::new(YouTubeConfig::default()),
    ));
    registry.register(Arc::new(NavidromeProvider::new(NavidromeConfig {
        server_url: navidrome_url.to_string(),
        username: "alice".to_string(),
        password: "secret".to_string(),
    })));
    registry.register(Arc::new(JellyfinProvider::new(JellyfinConfig {
        server_url: HOME.to_string(),
        ..Default::default()
    })));
    registry
}

/// The cache of a listener with all three providers, in a data folder removed after the test.
struct Fixture {
    providers: ProviderRuntime,
}

impl Fixture {
    fn new(label: &str) -> Self {
        let root =
            std::env::temp_dir().join(format!("auralune-scope-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let providers = ProviderRuntime::new(&HashMap::new(), root);
        *providers.registry.write_safe() = Arc::new(registry(HOME));
        providers.mark_ready();
        let fixture = Self { providers };
        for file in fixture.all_files() {
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "x").unwrap();
        }
        for provider_id in ["youtube", "navidrome", "jellyfin"] {
            store(&fixture.providers, provider_id);
        }
        fixture
    }

    fn navidrome_files(&self) -> Vec<PathBuf> {
        let audio = remote_audio_cache_dir(&self.providers.data_dir);
        let covers = crate::media_protocol::provider_covers_dir(&self.providers.data_dir);
        vec![
            audio.join("navidrome_1234.flac"),
            audio.join("navidrome_1234.meta.json"),
            audio.join("navidrome_1234.wave.json"),
            covers.join("navidrome_00ff.jpg"),
        ]
    }

    fn other_files(&self) -> Vec<PathBuf> {
        let data_dir = &self.providers.data_dir;
        let audio = remote_audio_cache_dir(data_dir);
        let covers = crate::media_protocol::provider_covers_dir(data_dir);
        vec![
            audio.join("jellyfin_1234.flac"),
            audio.join("browse_navidrome.json"),
            covers.join("jellyfin_00ff.jpg"),
            covers.join("00ff.jpg"),
            youtube_streams_dir(data_dir).join("navidrome_1234.opus"),
            data_dir.join("downloads").join("navidrome_1234.flac"),
        ]
    }

    fn all_files(&self) -> Vec<PathBuf> {
        [self.navidrome_files(), self.other_files()].concat()
    }

    async fn connect_navidrome(&self, server_url: &str) {
        let now = Arc::new(registry(server_url));
        let before = std::mem::replace(&mut *self.providers.registry.write_safe(), now);
        forget_replaced_servers(&self.providers, &before).await;
    }

    fn remembered(&self) -> Vec<String> {
        let known = self.providers.track_meta.read_safe();
        let covers = self.providers.covers.read_safe();
        assert_eq!(known.len(), covers.len());
        let mut ids: Vec<String> = known.values().map(|m| m.provider_id.clone()).collect();
        ids.sort();
        ids
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.providers.data_dir);
    }
}

fn store(providers: &ProviderRuntime, provider_id: &str) {
    let uri = providers::build_logical_uri(provider_id, CatalogItemKind::Track, "1234");
    let meta = ProviderTrackMeta {
        uri: uri.clone(),
        provider_id: provider_id.to_string(),
        ..Default::default()
    };
    providers.track_meta.write_safe().insert(uri.clone(), meta);
    providers
        .covers
        .write_safe()
        .insert(uri, "cover".to_string());
}

#[tokio::test]
async fn another_server_and_a_sign_out_clear_only_the_cache_of_that_provider() {
    for (label, server_url) in [("moved", WORK), ("signed-out", "")] {
        let fixture = Fixture::new(label);
        fixture.connect_navidrome(server_url).await;

        for file in fixture.navidrome_files() {
            assert!(!file.exists(), "{label}: {}", file.display());
        }
        for file in fixture.other_files() {
            assert!(file.exists(), "{label}: {}", file.display());
        }
        assert_eq!(fixture.remembered(), ["jellyfin", "youtube"], "{label}");
    }
}

#[tokio::test]
async fn signing_in_to_the_same_server_again_keeps_the_cache() {
    let fixture = Fixture::new("same");
    fixture.connect_navidrome(&format!("{HOME}/")).await;

    assert!(fixture.all_files().iter().all(|file| file.exists()));
    assert_eq!(fixture.remembered(), ["jellyfin", "navidrome", "youtube"]);
}

#[tokio::test]
async fn work_for_the_old_server_may_no_longer_write() {
    let fixture = Fixture::new("late");
    let home = ServerScope::current(&fixture.providers, "navidrome").unwrap();
    let youtube = ServerScope::current(&fixture.providers, "youtube").unwrap();
    assert!(home.hold(&fixture.providers).await.is_some());

    fixture.connect_navidrome(WORK).await;

    assert!(home.hold(&fixture.providers).await.is_none());
    assert!(youtube.hold(&fixture.providers).await.is_some());
}

#[tokio::test]
async fn a_list_of_the_old_server_that_comes_late_is_dropped() {
    let fixture = Fixture::new("late-list");
    let asked = registry(HOME);
    let item = |provider_id: &str| CatalogItem {
        id: "1234".to_string(),
        provider_id: provider_id.to_string(),
        kind: CatalogItemKind::Track,
        title: "Song".to_string(),
        subtitle: None,
        album: None,
        duration_ms: None,
        cover_url: None,
        explicit: false,
        browse_params: None,
    };
    fixture.connect_navidrome(WORK).await;

    let listed = vec![item("navidrome"), item("youtube"), item("jellyfin")];
    let (_held, kept) = hold_for_items(&fixture.providers, &asked, listed).await;

    let kept: Vec<&str> = kept.iter().map(|item| item.provider_id.as_str()).collect();
    assert_eq!(kept, ["youtube", "jellyfin"]);
}

#[tokio::test]
async fn clearing_waits_for_a_write_that_has_begun() {
    let fixture = Fixture::new("begun");
    let home = ServerScope::current(&fixture.providers, "navidrome").unwrap();
    let writing = home.hold(&fixture.providers).await.unwrap();
    let late_file = &fixture.navidrome_files()[0];

    let write = async {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        assert!(late_file.exists(), "cleared during the write");
        std::fs::write(late_file, "late").unwrap();
        drop(writing);
    };
    tokio::join!(fixture.connect_navidrome(WORK), write);

    assert!(!late_file.exists());
}
