//! The YouTube provider never invents a cache directory under `/tmp`.

use async_trait::async_trait;
use providers::model::{CatalogItemKind, ResolvedStream};
use providers::provider::MusicProvider;
use providers::youtube::{YouTubeConfig, YouTubeMusicProvider, YtDlpRequest, YtDlpRunner};
use providers::ProviderError;
use std::sync::Arc;

struct NeverRunner;

#[async_trait]
impl YtDlpRunner for NeverRunner {
    async fn resolve_audio_stream(
        &self,
        _request: &YtDlpRequest<'_>,
    ) -> Result<ResolvedStream, ProviderError> {
        panic!("without a cache directory nothing may be downloaded");
    }
}

#[tokio::test]
async fn resolving_without_a_configured_cache_dir_fails_instead_of_using_tmp() {
    let tmp_fallback = std::env::temp_dir().join("auralune-ytdlp-streams");
    let _ = std::fs::remove_dir_all(&tmp_fallback);
    let provider = YouTubeMusicProvider::new(YouTubeConfig {
        stream_cache_dir: None,
        ytdlp_runner: Some(Arc::new(NeverRunner)),
        ..Default::default()
    });

    let result = provider
        .resolve_stream(CatalogItemKind::Track, "vid1")
        .await;

    assert!(result.is_err());
    assert!(!tmp_fallback.exists());
}
