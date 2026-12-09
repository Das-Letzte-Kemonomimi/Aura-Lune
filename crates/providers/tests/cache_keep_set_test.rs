//! Pruning never deletes the files that are playing, even with the cache off.

use async_trait::async_trait;
use providers::model::{CatalogItemKind, ResolvedStream};
use providers::provider::MusicProvider;
use providers::youtube::cache::{prune_audio_cache_to_budget, MIN_VALID_AUDIO_BYTES};
use providers::youtube::{YouTubeConfig, YouTubeMusicProvider, YtDlpRequest, YtDlpRunner};
use providers::ProviderError;
use std::path::PathBuf;
use std::sync::Arc;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("auralune-keep-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn write_audio(path: &std::path::Path) {
    std::fs::write(path, vec![3u8; MIN_VALID_AUDIO_BYTES as usize + 10]).unwrap();
}

#[test]
fn prune_keeps_every_file_in_the_keep_set() {
    let dir = temp_dir("set");
    let (playing, resolved, stale) = (
        dir.join("playing.webm"),
        dir.join("resolved.webm"),
        dir.join("stale.webm"),
    );
    for path in [&playing, &resolved, &stale] {
        write_audio(path);
    }

    prune_audio_cache_to_budget(&dir, &[playing.as_path(), resolved.as_path()], 0);

    assert!(playing.exists() && resolved.exists());
    assert!(!stale.exists());
    let _ = std::fs::remove_dir_all(&dir);
}

struct WritingRunner(PathBuf);

#[async_trait]
impl YtDlpRunner for WritingRunner {
    async fn resolve_audio_stream(
        &self,
        request: &YtDlpRequest<'_>,
    ) -> Result<ResolvedStream, ProviderError> {
        let path = self.0.join(format!("{}.webm", request.video_id));
        write_audio(&path);
        Ok(ResolvedStream {
            url: format!("file://{}", path.display()),
            local_path: Some(path.to_string_lossy().into_owned()),
            ..Default::default()
        })
    }
}

#[tokio::test]
async fn resolving_another_track_with_the_cache_off_keeps_the_playing_file() {
    let dir = temp_dir("provider");
    let playing = dir.join("playing1.webm");
    write_audio(&playing);
    let provider = YouTubeMusicProvider::new(YouTubeConfig {
        stream_cache_dir: Some(dir.clone()),
        cache_enabled: false,
        ytdlp_runner: Some(Arc::new(WritingRunner(dir.clone()))),
        playing_ids: Some(Arc::new(|| vec!["playing1".to_string()])),
        ..Default::default()
    });

    let stream = provider
        .resolve_stream(CatalogItemKind::Track, "other2")
        .await
        .expect("resolves");

    assert!(
        playing.exists(),
        "the playing file is not the prune's to delete"
    );
    assert!(PathBuf::from(stream.local_path.unwrap()).exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn without_a_playing_id_the_cache_off_prune_still_clears_other_files() {
    let dir = temp_dir("provider-off");
    let leftover = dir.join("leftover.webm");
    write_audio(&leftover);
    let provider = YouTubeMusicProvider::new(YouTubeConfig {
        stream_cache_dir: Some(dir.clone()),
        cache_enabled: false,
        ytdlp_runner: Some(Arc::new(WritingRunner(dir.clone()))),
        ..Default::default()
    });

    provider
        .resolve_stream(CatalogItemKind::Track, "other2")
        .await
        .expect("resolves");

    assert!(!leftover.exists());
    let _ = std::fs::remove_dir_all(&dir);
}
